/**
 * Mz80Machine — the Sharp MZ-80K.
 *
 * A Z80 at 2 MHz with a 4K monitor in ROM and no BASIC: every language loads
 * from cassette. The keyboard, the clock, the speaker and the video timing all
 * hang off an 8255, an 8253 and a couple of latches in the memory map
 * (board.ts); there are no I/O ports. The picture is 40 × 25 characters from a
 * fixed character generator (video.ts).
 *
 * The only interrupt is the 8253's third counter, which the monitor sets to
 * twelve hours of seconds for its clock. Its output drives INT directly, with
 * no mask: IM 1, through 0038 to a jump the monitor plants at 1038.
 *
 * The cassette deck is built in (cassette.ts), and what it is given to load
 * can be started for the user (autostart.ts).
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { Z80 } from '@/cores/z80.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, Machine, MachineHost, MachineKind, MachineDescriptor, BorderMode, SettingsView,
} from '@/machines/machine.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { crc32, type StateReader, type StateWriter } from '@/machines/shared/state-io.ts';
import type { BeamInfo, BeamPos } from '@/debug/beam-log.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { Z80Trace } from '@/debug/z80/trace.ts';
import type { OcrGridName, OcrResult } from '@/ocr/ocr.ts';
import { parseMzfFiles } from '@/media/tape/sharp-mzf.ts';
import { mzOcrResult, mzScreenText } from '@/ocr/sharp-mz.ts';
import { mz80Descriptor } from './descriptor.ts';
import { mz80Chips } from './chip-dump.ts';
import { createMz80Services, type Mz80Services } from './services/index.ts';
import type { Mz80Model } from './models.ts';
import { mz80Variant, type Mz80Variant } from './variants.ts';
import { Mz80Autostart } from './autostart.ts';
import { Mz80Board } from './board.ts';
import { Mz80Cassette } from './cassette.ts';
import { Mz80Memory } from './memory.ts';
import { Mz80Keyboard } from './keyboard.ts';
import { installMz80MemoryHooks, wireMz80PortIO } from './io.ts';
import { MZ80_INK, MZ80_PAPER, Mz80Font, renderMz80Line } from './video.ts';
import {
  MZ80_ACTIVE_HEIGHT, MZ80_BORDER_LEFT, MZ80_BORDER_TOP, MZ80_CELL, MZ80_COLS, MZ80_CPU_CLOCK,
  MZ80_LINES_PER_FRAME, MZ80_RAM_BASE, MZ80_ROM_SIZE, MZ80_ROWS, MZ80_SCREEN_HEIGHT,
  MZ80_SCREEN_WIDTH, MZ80_T_PER_FRAME, MZ80_T_PER_LINE, MZ80_VRAM_BASE,
} from './constants.ts';

export class Mz80Machine extends Z80MachineBase implements Machine {
  /** The MZ-80K has no PSG; this dormant AY only satisfies the shared
   *  `audioChip` requirement and is never wired to anything. */
  protected get audioChip(): AY3891x { return this.ay; }
  readonly kind: MachineKind = 'mz80';
  readonly model: Mz80Model;
  readonly variant: Mz80Variant;
  /** Operator's panel (shell / MCP) — null when running headless. */
  host: MachineHost | null = null;
  readonly services: Mz80Services;

  readonly cpu: Z80;
  readonly keyboard = new Mz80Keyboard();
  readonly cassette = new Mz80Cassette(MZ80_CPU_CLOCK);
  readonly board = new Mz80Board(this.keyboard, this.cassette);
  /** "Turbo while loading": run flat out while a program uses the tape. */
  tapeTurboEnabled = true;
  readonly autostart = new Mz80Autostart(this);
  readonly memory: Mz80Memory;
  readonly font = new Mz80Font();
  readonly ay: AY3891x;
  readonly mixer: AudioMixer;
  readonly audio: Audio;
  display: IScreenRenderer | null;

  /** Per-frame activity for the status-bar LEDs. */
  readonly activity = { keyboardReads: 0, soundToggled: false };

  /** Where the speaker's level goes: the mixer, or nowhere in turbo. */
  private soundSink: AudioMixer | null = null;

  private readonly _pixels = new Uint8Array(MZ80_SCREEN_WIDTH * MZ80_SCREEN_HEIGHT * 4);
  private readonly _pixels32 = new Uint32Array(this._pixels.buffer);
  get pixels(): Uint8Array { return this._pixels; }

  get tStatesPerFrame(): number { return MZ80_T_PER_FRAME; }
  protected override get frameHz(): number { return MZ80_CPU_CLOCK / MZ80_T_PER_FRAME; }

  constructor(model: Mz80Model, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    this.variant = mz80Variant(model);
    this.cpu = new Z80();
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.memory = new Mz80Memory(this.board, this.variant.vramSize);
    this.ay = new AY3891x(MZ80_CPU_CLOCK, 48000, 'ABC');
    this.audio = new Audio();
    this.mixer = new AudioMixer(MZ80_CPU_CLOCK);
    this.mixer.beeperGain = 1; // the speaker is the only sound
    this.mixer.ayGain = 0;
    this.display = display ?? null;
    this._pixels32.fill(MZ80_PAPER);

    installMz80MemoryHooks(this);
    wireMz80PortIO(this);

    this.services = createMz80Services(this);
  }

  attachHost(host: MachineHost): void { this.host = host; }

  get descriptor(): MachineDescriptor { return mz80Descriptor(this.model); }
  get frameWidth(): number { return MZ80_SCREEN_WIDTH; }
  get frameHeight(): number { return MZ80_SCREEN_HEIGHT; }
  get cpuClockHz(): number { return MZ80_CPU_CLOCK; }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ramSnapshot(), filename: `${this.model}-ram.bin` };
  }

  applySettings(view: SettingsView): void {
    this.tapeTurboEnabled = view.get('tape-turbo-load', true);
    this.audio.setVolume(view.get('volume', 70) / 100);
  }

  /** Sharp's BASIC, for "Start in BASIC" and for BASIC programs dropped on the
   *  machine. Without it only those two are missing. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.applySettings(view);
    this.autostart.startInBasic = view.get('mz80-basic', false);
    const { basicTape } = this.variant;
    return [{
      cacheKey: `aux-${basicTape.replace('/', '-')}`,
      source: basicTape,
      fetchingMsg: 'Fetching Sharp BASIC…',
      loadedMsg: () => 'Sharp BASIC ready',
      failMsg: 'Sharp BASIC could not be fetched; load one from tape instead',
      failId: 'mz80-basic',
      apply: data => { this.autostart.basic = parseMzfFiles(data)[0]; },
      awaitLoad: this.autostart.startInBasic,
      optional: true,
    }];
  }

  // ── Machine: lifecycle ───────────────────────────────────────────────

  /** The 4K monitor ROM, optionally followed by the 2K character generator as
   *  the ROM host serves them. A bare monitor keeps the stand-in glyphs. */
  loadROM(data: Uint8Array): void {
    this.memory.loadROM(data.subarray(0, MZ80_ROM_SIZE));
    if (!this.font.useRom(data.subarray(MZ80_ROM_SIZE))) this.font.useStandIn();
    this.setStatus('ROM loaded');
  }

  resolveMemoryRegion(value: string): { data: Uint8Array; baseAddr: number } | null {
    switch (value) {
      case 'rom0': return { data: this.memory.getRom(), baseAddr: 0x0000 };
      case 'ram': return { data: this.memory.getRam(), baseAddr: MZ80_RAM_BASE };
      case 'vram': return { data: this.memory.getVram(), baseAddr: MZ80_VRAM_BASE };
      default: return null;
    }
  }

  setBorderSize(mode: BorderMode): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(MZ80_BORDER_LEFT * (1 - frac));
    const cropY = Math.round(MZ80_BORDER_TOP * (1 - frac));
    this.display?.setViewport(
      cropX, cropY, MZ80_SCREEN_WIDTH - cropX * 2, MZ80_SCREEN_HEIGHT - cropY * 2,
    );
  }

  reset(): void {
    this.stop();
    this.cpu.powerOn();
    this.memory.reset();
    this.keyboard.reset();
    this.board.reset(this.cpu.tStates);
    this.cassette.reset(this.cpu.tStates);
    this.audio.reset();
    this.mixer.reset();
    this.autostart.reset();
    this.resetFrameCount();
    this.needsDisplay = true;
    this.setStatus('Reset');
  }

  get hardwareColors(): HardwareColors | undefined { return [MZ80_PAPER, MZ80_INK]; }
  protected framePixels(): Uint8Array { return this._pixels; }
  /** The tape is in use, or being started for the user, and hurried along. */
  get tapeTurboActive(): boolean {
    return this.tapeTurboEnabled && (this.cassette.busy || this.autostart.active);
  }
  protected inTurbo(): boolean { return this.turbo || this.tapeTurboActive; }

  // ── Beam ───────────────────────────────────────────────────────────────

  /** The next line of the frame in progress (carries over a stop). */
  private fLine = 0;

  beam(): BeamPos { return this.gridBeam(); }
  beamInfo(): BeamInfo {
    return {
      cyclesPerLine: MZ80_T_PER_LINE,
      linesPerFrame: MZ80_LINES_PER_FRAME,
      displayStart: 0,
      note: 'line 0 is the first of the 200 visible lines; each is drawn as it ends, and vertical blanking (E002 bit 7 low) is lines 200 to 259',
    };
  }

  /** Bring the timers up to the CPU: before an access to the I/O page (io.ts)
   *  and after every instruction. */
  syncBoard(): void { this.board.advance(this.cpu.tStates, this.soundSink); }

  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    const { cpu, board } = this;
    const resumed = this.openFrame(MZ80_T_PER_FRAME);
    if (!resumed) {
      this.fLine = 0;
      this.activity.keyboardReads = 0;
      this.activity.soundToggled = false;
      board.frameStartT = this.frameStartT;
    }
    this.portWatchHit = null;
    this.memWatchHit = null;
    const sink = this.soundSink = this.speedMultiplier !== 1 || this.tapeTurboActive ? null : this.mixer;

    for (; this.fLine < MZ80_LINES_PER_FRAME; this.fLine++) {
      const lineEnd = this.frameStartT + (this.fLine + 1) * MZ80_T_PER_LINE;
      while (cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(cpu.pc)) {
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }
        if (debugStep) this.beforeInsn(cpu.pc);
        const speaker = board.speaker;
        cpu.step();
        const stopped = debugStep && this.afterInsn();
        this.syncBoard();
        // The clock counter's output is a level, so it is offered again after
        // every instruction until the handler sets the counter off once more.
        if (!stopped && board.intLine) {
          cpu.interrupt();
          this.syncBoard();
        }
        if (board.speaker !== speaker) this.activity.soundToggled = true;
        if (sink) sink.generateSamples(this.audio, null, false);
        if (stopped) {
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }
      }
      if (this.fLine < MZ80_ACTIVE_HEIGHT) {
        renderMz80Line(this._pixels32, this.memory.getVram(), this.font, this.fLine, board.pictureOn);
      }
    }
    this.cassette.frameTick(cpu.tStates);
    this.autostart.tick();
    if (!sink) this.mixer.discardPending();
    this.needsDisplay = true;
  }

  // ── Snapshot state (.mz80state) ──────────────────────────────────────

  stateRomCrcs(): number[] { return [crc32(this.memory.getRom())]; }

  /** Write the sections described in snapshots/mz80-state.ts. */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
    });
    w.section('MEM ', () => { w.raw(this.memory.getRam()); w.raw(this.memory.getVram()); });
    w.section('BORD', () => this.board.saveState(w));
    w.section('TAPE', () => this.cassette.saveState(w, withMedia));
  }

  /** Restore a state written by {@link saveState}. The frame loop must be stopped. */
  loadState(r: StateReader): void {
    this.cpu.loadState(r.section('CPU '));
    const mach = r.section('MACH');
    this.frameStartT = mach.f64(); this.frameEndT = mach.f64(); this.frameNumber = mach.f64();
    const mem = r.section('MEM ');
    mem.rawInto(this.memory.getRam());
    mem.rawInto(this.memory.getVram());
    this.board.loadState(r.section('BORD'));
    this.cassette.loadState(r.section('TAPE'));
    this.midFrame = false;
    this.autostart.cancel();
    this.clearInterrupts();
    this.keyboard.reset();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  // ── Machine: debug helpers ───────────────────────────────────────────

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return mz80Chips(this); }

  protected override tracer = new Z80Trace(this);

  // ── Screen OCR ─────────────────────────────────────────────────────────
  //
  // Video RAM holds character codes, so the text reads straight out of it.

  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    return `[${MZ80_COLS}x${MZ80_ROWS}]\n${mzScreenText(this.memory.getVram())}`;
  }

  ocrScreenStyled(): OcrResult { return mzOcrResult(this.memory.getVram(), '#ffffff'); }

  /** Blank the cells the TEXT overlay has taken over. */
  blankTextCells(result: OcrResult): void {
    for (let i = 0; i < result.mask.length; i++) {
      if (!result.mask[i]) continue;
      const top = MZ80_BORDER_TOP + Math.floor(i / MZ80_COLS) * MZ80_CELL;
      const left = MZ80_BORDER_LEFT + (i % MZ80_COLS) * MZ80_CELL;
      for (let line = 0; line < MZ80_CELL; line++) {
        const start = (top + line) * MZ80_SCREEN_WIDTH + left;
        this._pixels32.fill(MZ80_PAPER, start, start + MZ80_CELL);
      }
    }
    this.display?.updateTexture(this._pixels);
  }
}
