/**
 * Trs80Machine — the Tandy TRS-80 Model I with Level II BASIC.
 *
 * A Z80 at 1.774 MHz, 12K of ROM, a memory-mapped keyboard and 1K of
 * memory-mapped video RAM (64 × 16 characters), 16K of RAM and one I/O port
 * for the cassette and the 32-column mode. Without the Expansion Interface
 * nothing drives /INT, so the machine runs with no interrupts at all, and the
 * reset button's NMI is the only other line (not modelled yet).
 *
 * The cassette (cassette.ts) is the real interface: the ROM's own CLOAD and
 * SYSTEM read the flip-flop the tape sets, and CSAVE's pulses are recorded so
 * they can be saved as a `.cas`. The cassette output is also the machine's
 * only sound. `/CMD` and tokenised BASIC files go straight into memory once
 * BASIC is at READY (programs.ts).
 */

import { Z80 } from '@/cores/z80.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  Machine, MachineHost, MachineKind, MachineDescriptor, BorderMode, SettingsView, AuxRomRequest,
} from '@/machines/machine.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { trs80OcrResult, trs80ScreenCells, trs80ScreenText } from '@/ocr/trs80.ts';
import { trs80Descriptor } from './descriptor.ts';
import { createTrs80Services, type Trs80Services } from './services/index.ts';
import type { Trs80Model } from './models.ts';
import { Trs80Memory } from './memory.ts';
import { Trs80Keyboard } from './keyboard.ts';
import { Trs80Cassette } from './cassette.ts';
import { installTrs80MemoryHooks, wireTrs80PortIO } from './io.ts';
import { renderTextRow, Trs80Font, TRS80_PAPER } from './video.ts';
import { relinkBasic, type Trs80CmdModule } from './programs.ts';
import {
  TRS80_ACTIVE_HEIGHT, TRS80_BORDER_LEFT, TRS80_BORDER_TOP, TRS80_CELL_HEIGHT,
  TRS80_CELL_WIDTH, TRS80_COLS, TRS80_M1_CPU_CLOCK, TRS80_M1_LINES_PER_FRAME,
  TRS80_M1_T_PER_FRAME, TRS80_M1_T_PER_LINE, TRS80_ROWS, TRS80_SCREEN_HEIGHT,
  TRS80_SCREEN_WIDTH, TRS80_VIDEO_BASE,
} from './constants.ts';

/** Level II BASIC's pointers: where the program starts (TXTTAB) and the three
 *  that sit just past its end marker until variables are made (VARTAB,
 *  ARYTAB, STREND). Read off the ROM's own bookkeeping after typing a line. */
const TXTTAB = 0x40A4;
const END_POINTERS = [0x40F9, 0x40FB, 0x40FD] as const;

/** A program waiting for BASIC to reach READY after a reset. */
type PendingProgram =
  | { kind: 'cmd'; module: Trs80CmdModule; name: string }
  | { kind: 'bas'; file: Uint8Array; name: string };

/** How long a pending program waits for READY before giving up (frames). */
const PENDING_TIMEOUT = 60 * 20;

export class Trs80Machine extends Z80MachineBase implements Machine {
  /** The TRS-80 has no PSG; this dormant AY only satisfies the shared
   *  `audioChip` requirement and is never wired to anything. */
  protected get audioChip(): AY3891x { return this.ay; }
  readonly kind: MachineKind = 'trs80';
  readonly model: Trs80Model;
  /** Operator's panel (shell / MCP) — null when running headless. */
  host: MachineHost | null = null;
  readonly services: Trs80Services;

  readonly cpu: Z80;
  readonly keyboard: Trs80Keyboard;
  readonly memory: Trs80Memory;
  readonly cassette: Trs80Cassette;
  readonly font = new Trs80Font();
  readonly ay: AY3891x;
  readonly mixer: AudioMixer;
  readonly audio: Audio;
  display: IScreenRenderer | null;

  /** "Turbo while loading": run flat out while the tape moves. */
  tapeTurboEnabled = true;

  /** Per-frame activity for the status-bar LEDs. */
  readonly activity = { keyboardReads: 0, tapeReads: 0, soundToggled: false };

  private pending: PendingProgram | null = null;
  private pendingFrames = 0;
  private pendingEnterHeld = 0;

  private readonly _pixels = new Uint8Array(TRS80_SCREEN_WIDTH * TRS80_SCREEN_HEIGHT * 4);
  private readonly _pixels32 = new Uint32Array(this._pixels.buffer);
  get pixels(): Uint8Array { return this._pixels; }

  get tStatesPerFrame(): number { return TRS80_M1_T_PER_FRAME; }

  constructor(model: Trs80Model, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.cpu = new Z80();
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.keyboard = new Trs80Keyboard();
    this.memory = new Trs80Memory(this.keyboard);
    this.cassette = new Trs80Cassette(TRS80_M1_CPU_CLOCK);
    this.ay = new AY3891x(TRS80_M1_CPU_CLOCK, 48000, 'ABC');
    this.audio = new Audio();
    this.mixer = new AudioMixer(TRS80_M1_CPU_CLOCK);
    this.mixer.beeperGain = 1;  // the cassette output is the only sound
    this.mixer.ayGain = 0;
    this.display = display ?? null;
    this._pixels32.fill(TRS80_PAPER);

    installTrs80MemoryHooks(this);
    wireTrs80PortIO(this);

    this.services = createTrs80Services(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return trs80Descriptor(this.model); }
  get frameWidth(): number { return TRS80_SCREEN_WIDTH; }
  get frameHeight(): number { return TRS80_SCREEN_HEIGHT; }
  get cpuClockHz(): number { return TRS80_M1_CPU_CLOCK; }

  /** MODESEL: 32 double-width characters a line. */
  get wideMode(): boolean { return this.cassette.wide; }

  /** The tape is being read: the relay is closed and the deck is moving. */
  get tapeTurboActive(): boolean { return this.tapeTurboEnabled && this.cassette.running; }

  /** RAM export: video RAM then the 16K of RAM. */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ramSnapshot(), filename: 'trs80-ram.bin' };
  }

  applySettings(view: SettingsView): void {
    this.tapeTurboEnabled = view.get('tape-turbo-load', true);
    this.audio.setVolume(view.get('volume', 70) / 100);
  }

  prepare(view: SettingsView): AuxRomRequest[] {
    this.applySettings(view);
    return [];
  }

  // ── Machine: lifecycle ───────────────────────────────────────────────

  loadROM(data: Uint8Array): void {
    this.memory.loadROM(data);
    this.setStatus('ROM loaded');
  }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom0': return { data: this.memory.getRom(), baseAddr: 0x0000 };
      case 'vram': return { data: this.memory.getVram(), baseAddr: TRS80_VIDEO_BASE };
      case 'ram': return { data: this.memory.getRam(), baseAddr: 0x4000 };
      default: return null;
    }
  }

  setBorderSize(mode: BorderMode): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(TRS80_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(TRS80_BORDER_TOP * (1 - frac));
    this.display?.setViewport(
      cropX, cropY, TRS80_SCREEN_WIDTH - cropX * 2, TRS80_SCREEN_HEIGHT - cropY * 2,
    );
  }

  reset(): void {
    this.stop();
    this.resetHardware();
    this.setStatus('Reset');
  }

  /** Power-on state, without stopping the frame loop. */
  private resetHardware(): void {
    this.cpu.reset();
    this.memory.reset();
    this.keyboard.reset();
    this.cassette.reset();
    this.audio.reset();
    this.mixer.reset();
    this.resetFrameCount();
    this.pending = null;
    this.needsDisplay = true;
  }

  protected framePixels(): Uint8Array { return this._pixels; }

  protected inTurbo(): boolean { return this.turbo || this.tapeTurboActive; }

  // ── Programs (/CMD, tokenised BASIC) ─────────────────────────────────

  /** Reset, answer MEMORY SIZE? with ENTER, and load the program once BASIC
   *  says READY — what a user would do before SYSTEM or CLOAD. */
  injectCmd(module: Trs80CmdModule, name: string): void {
    this.resetHardware();
    this.pending = { kind: 'cmd', module, name };
    this.pendingFrames = 0;
  }

  injectBasic(file: Uint8Array, name: string): void {
    // Relink now so a file that cannot be laid out fails the mount, not later.
    relinkBasic(file, 0x42E9);
    this.resetHardware();
    this.pending = { kind: 'bas', file, name };
    this.pendingFrames = 0;
  }

  /** Once a frame: walk a pending program through the boot prompts. */
  private stepPending(): void {
    const pending = this.pending;
    if (!pending) return;
    if (this.pendingEnterHeld > 0) {
      if (--this.pendingEnterHeld === 0) this.keyboard.charUp('\n');
      return;
    }
    if (++this.pendingFrames > PENDING_TIMEOUT) {
      this.pending = null;
      this.setStatus(`${pending.name}: BASIC never reached READY, so nothing was loaded`);
      return;
    }
    const text = trs80ScreenText(this.memory.getVram(), this.wideMode);
    const last = text.split('\n').filter(l => l.trim() !== '').pop() ?? '';
    // The cursor (an underscore) sits after the prompt.
    if (/MEMORY SIZE\?/.test(last)) {
      this.keyboard.charDown('\n');
      this.pendingEnterHeld = 3;
      return;
    }
    if (!/(^|\n)READY\s*\n>/.test(text)) return;
    this.pending = null;
    if (pending.kind === 'cmd') this.applyCmd(pending.module, pending.name);
    else this.applyBasic(pending.file, pending.name);
  }

  private applyCmd(module: Trs80CmdModule, name: string): void {
    for (const b of module.blocks) {
      for (let i = 0; i < b.data.length; i++) this.memory.writeByte((b.addr + i) & 0xFFFF, b.data[i]);
    }
    if (module.entry === null) {
      this.setStatus(`Loaded ${name}; it has no entry address to start`);
      return;
    }
    this.cpu.pc = module.entry;
    this.setStatus(`Loaded ${name}, started at ${module.entry.toString(16).toUpperCase().padStart(4, '0')}H`);
  }

  private applyBasic(file: Uint8Array, name: string): void {
    const base = this.memory.readByte(TXTTAB) | (this.memory.readByte(TXTTAB + 1) << 8);
    const prog = relinkBasic(file, base);
    for (let i = 0; i < prog.length; i++) this.memory.writeByte(base + i, prog[i]);
    const end = base + prog.length;
    for (const p of END_POINTERS) {
      this.memory.writeByte(p, end & 0xFF);
      this.memory.writeByte(p + 1, end >> 8);
    }
    this.setStatus(`Loaded ${name}; type RUN`);
  }

  // ── Beam ───────────────────────────────────────────────────────────────

  /** The next line of the field in progress (carries over a stop). */
  private fLine = 0;

  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: TRS80_M1_T_PER_LINE,
      linesPerFrame: TRS80_M1_LINES_PER_FRAME,
      displayStart: 0,
      note: 'line 0 is the first of the 192 visible lines; each 12-line character row is drawn whole when the CPU reaches its last line, so a video RAM write shows from the character row it is made in',
    };
  }

  /**
   * Run one 60 Hz field, line by line. Nothing interrupts the Z80 on a Model I
   * without the Expansion Interface, so the loop steps the CPU, keeps the tape
   * and the sound up with it, and draws each character row once the beam has
   * passed its last line.
   */
  protected runFrame(): void {
    const resumed = this.openFrame(TRS80_M1_T_PER_FRAME);
    if (!resumed) {
      this.activity.keyboardReads = 0;
      this.activity.tapeReads = 0;
      this.activity.soundToggled = false;
      this.fLine = 0;
      this.stepPending();
    }
    this.portWatchHit = null;
    this.memWatchHit = null;

    const cpu = this.cpu;
    const cassette = this.cassette;
    const skipAudio = this.speedMultiplier !== 1 || this.tapeTurboActive;

    for (; this.fLine < TRS80_M1_LINES_PER_FRAME; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * TRS80_M1_T_PER_LINE;
      while (cpu.tStates < lineEnd) {
        if (this.checkStops(cpu.pc)) {
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }
        this.beforeInsn(cpu.pc);
        const before = cpu.tStates;
        const level = cassette.audioLevel;
        cpu.step();
        const stopped = this.afterInsn();
        cassette.advanceTo(cpu.tStates);
        if (!skipAudio) {
          // The level the instruction started with held until its OUT, which
          // lands at its end: near enough at one instruction's resolution.
          this.mixer.accumulateLevel(level, cpu.tStates - before);
          this.mixer.generateSamples(this.audio, null, false);
        }
        if (stopped) {
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }
      }
      if (line < TRS80_ACTIVE_HEIGHT && (line + 1) % TRS80_CELL_HEIGHT === 0) {
        renderTextRow(this._pixels32, this.memory.getVram(), this.font,
          Math.floor(line / TRS80_CELL_HEIGHT), this.wideMode);
      }
    }
    if (skipAudio) this.mixer.discardPending();
    this.needsDisplay = true;
  }

  // ── Snapshot state (.trs80state) ─────────────────────────────────────

  stateRomCrcs(): number[] { return [crc32(this.memory.getRom())]; }

  /** Write the sections described in snapshots/trs80-state.ts. */
  saveState(w: StateWriter, _withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
    });
    w.section('MEM ', () => { w.raw(this.memory.getVram()); w.raw(this.memory.getRam()); });
    w.section('PORT', () => { w.u8(this.cassette.portOut); w.u8(this.cassette.latch ? 1 : 0); });
  }

  /** Restore a state written by {@link saveState}. The frame loop must be stopped. */
  loadState(r: StateReader): void {
    this.cpu.loadState(r.section('CPU '));
    {
      const s = r.section('MACH');
      this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
    }
    {
      const s = r.section('MEM ');
      s.rawInto(this.memory.getVram());
      s.rawInto(this.memory.getRam());
    }
    {
      const s = r.section('PORT');
      // The relay is set without moving the tape: the cassette is not state.
      this.cassette.portOut = s.u8();
      this.cassette.latch = s.u8() !== 0;
    }
    this.midFrame = false;
    this.pending = null;
    this.clearInterrupts();
    this.keyboard.reset();
    this.cassette.rebase(this.cpu.tStates);
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  // ── Machine: debug helpers ───────────────────────────────────────────

  protected override tracer = new Z80Trace(this);

  // ── Screen OCR ─────────────────────────────────────────────────────────
  //
  // Video RAM holds character codes, so the text reads straight out of it.

  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    const cols = this.wideMode ? TRS80_COLS / 2 : TRS80_COLS;
    return `[${cols}x${TRS80_ROWS}]\n${trs80ScreenText(this.memory.getVram(), this.wideMode)}`;
  }

  ocrScreenStyled(): OcrResult {
    return trs80OcrResult(trs80ScreenCells(this.memory.getVram(), this.wideMode));
  }

  /** Blank the cells the TEXT overlay has taken over. */
  blankTextCells(result: OcrResult): void {
    const cellW = TRS80_CELL_WIDTH * (this.wideMode ? 2 : 1);
    for (let row = 0; row < result.rows; row++) {
      for (let col = 0; col < result.cols; col++) {
        if (!result.mask[row * result.cols + col]) continue;
        for (let line = 0; line < TRS80_CELL_HEIGHT; line++) {
          const start = (TRS80_BORDER_TOP + row * TRS80_CELL_HEIGHT + line) * TRS80_SCREEN_WIDTH
            + TRS80_BORDER_LEFT + col * cellW;
          this._pixels32.fill(TRS80_PAPER, start, start + cellW);
        }
      }
    }
    this.display?.updateTexture(this._pixels);
  }
}
