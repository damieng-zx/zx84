/**
 * Trs80Machine — the Tandy TRS-80 Model I with Level II BASIC, and the
 * Model III (variants.ts says what differs).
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
 *
 * The Model III puts its 14K ROM, 8-bit video RAM and 48K under the same map,
 * and moves the rest onto ports: the interrupt and NMI masks, a 30 Hz clock
 * and the FD1793 (model3-board.ts). Its clock interrupts in IM 1, and the
 * controller's INTRQ arrives as an NMI.
 */

import type { HardwareColors } from '@/display/recolor.ts';
import { Z80 } from '@/cores/z80.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Audio } from '@/audio.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { restoreWriteProtect } from '@/machines/shared/drive-count.ts';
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
import type { ChipSection } from '@/debug/chip-state.ts';
import { trs80Chips } from './chip-dump.ts';
import { createTrs80Services, type Trs80Services } from './services/index.ts';
import type { Trs80Model } from './models.ts';
import { Trs80Memory } from './memory.ts';
import { Trs80Keyboard } from './keyboard.ts';
import { Trs80Cassette } from './cassette.ts';
import { Trs80Expansion } from './expansion.ts';
import { Trs80M3Board } from './model3-board.ts';
import { installTrs80MemoryHooks, wireTrs80PortIO } from './io.ts';
import { renderTextRow, Trs80Font, Trs80VideoHash, TRS80_PAPER, type Trs80RowLayout, TRS80_INK } from './video.ts';
import { relinkBasic, type Trs80CmdModule } from './programs.ts';
import { trs80Variant, type Trs80Variant } from './variants.ts';
import { trs80RamChoice, trs80RamNeedsExpansion } from './options.ts';
import {
  TRS80_ACTIVE_HEIGHT, TRS80_BORDER_LEFT, TRS80_BORDER_TOP, TRS80_CELL_HEIGHT,
  TRS80_COLS, TRS80_ROWS, TRS80_SCREEN_HEIGHT, TRS80_VIDEO_BASE,
} from './constants.ts';

/** Level II BASIC's pointers: where the program starts (TXTTAB) and the three
 *  that sit just past its end marker until variables are made (VARTAB,
 *  ARYTAB, STREND). Read off the ROM's own bookkeeping after typing a line.
 *  Model III BASIC keeps them at the same addresses. */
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
  /** What this model is made of (variants.ts). */
  readonly variant: Trs80Variant;
  /** Operator's panel (shell / MCP) — null when running headless. */
  host: MachineHost | null = null;
  readonly services: Trs80Services;

  readonly cpu: Z80;
  readonly keyboard: Trs80Keyboard;
  readonly memory: Trs80Memory;
  readonly cassette: Trs80Cassette;
  /** The Model I's Expansion Interface: RAM, the FD1771, the interrupt latch. */
  readonly expansion: Trs80Expansion;
  /** The Model III's ports, interrupts and FD1793 (idle on a Model I). */
  readonly board = new Trs80M3Board();
  readonly font = new Trs80Font();
  readonly ay: AY3891x;
  readonly mixer: AudioMixer;
  readonly audio: Audio;
  display: IScreenRenderer | null;

  /** "Turbo while loading": run flat out while the tape moves. */
  tapeTurboEnabled = true;
  /** The LDOS system disk goes in drive :0 when no disk of the user's is
   *  there (services/disks.ts declares it; the shell fetches and mounts it). */
  bootDiskEnabled = false;
  /** The last power-up found the drives fitted, :0 empty and BREAK not held:
   *  the ROM is waiting for a system disk (services/disks.ts). */
  awaitingBootDisk = false;

  /** Per-frame activity for the status-bar LEDs. */
  readonly activity = { keyboardReads: 0, tapeReads: 0, soundToggled: false, fdcAccesses: 0 };

  /** How the screen's cells are drawn. */
  private readonly layout: Trs80RowLayout;
  /** The Model I's video RAM streaks (video.ts), drawn at High accuracy. */
  readonly videoHash: Trs80VideoHash;
  /** Whether a Z80 access to video RAM blanks the beam's cell: the Model I
   *  at High accuracy. Read by the memory hooks (io.ts). */
  hashOn = false;

  /** The Z80 is reading or writing video RAM now (io.ts, only while
   *  `hashOn`): note where the beam is. */
  noteVideoAccess(): void { this.videoHash.note(this.cpu.tStates - this.frameStartT); }

  /** Frames BREAK stays held after a reset (see resetHardware). */
  private breakHeldFrames = 0;
  /** The longest a power-up BREAK is held if the ROM never reads it (it
   *  is let go on the read, see Trs80Keyboard.holdPowerUpBreak). Level II
   *  reads it about five frames in; the Model III ROM about one. */
  private static readonly BREAK_HOLD_FRAMES = 30;

  private pending: PendingProgram | null = null;
  private pendingFrames = 0;
  private pendingEnterHeld = 0;

  private readonly _pixels: Uint8Array;
  private readonly _pixels32: Uint32Array;
  get pixels(): Uint8Array { return this._pixels; }

  get tStatesPerFrame(): number { return this.variant.tPerFrame; }

  /** The field rate the wall clock paces frames at: the CPU clock over a
   *  frame's T-states, 60 Hz on both models (264 lines of 15.84 kHz). */
  protected override get frameHz(): number { return this.variant.cpuClock / this.variant.tPerFrame; }

  constructor(model: Trs80Model, display?: IScreenRenderer | null) {
    super();
    this.model = model;
    const v = this.variant = trs80Variant(model);
    this.layout = { cellWidth: v.cellWidth, screenWidth: v.screenWidth, model3: v.model3 };
    this.videoHash = new Trs80VideoHash(v.tPerLine);
    this._pixels = new Uint8Array(v.screenWidth * TRS80_SCREEN_HEIGHT * 4);
    this._pixels32 = new Uint32Array(this._pixels.buffer);
    this.cpu = new Z80();
    this.cpu.onInterrupt = (handler, nmi) => this.noteInterrupt(handler, nmi);
    this.keyboard = new Trs80Keyboard();
    this.expansion = new Trs80Expansion(v.cpuClock);
    this.memory = new Trs80Memory(this.keyboard, this.expansion, v.model3, v.romSize);
    this.cassette = new Trs80Cassette(v.cpuClock, v.model3);
    if (v.model3) this.cassette.onEdge = rising => this.board.cassetteEdge(rising);
    this.ay = new AY3891x(v.cpuClock, 48000, 'ABC');
    this.audio = new Audio();
    this.mixer = new AudioMixer(v.cpuClock);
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
  get frameWidth(): number { return this.variant.screenWidth; }
  get frameHeight(): number { return TRS80_SCREEN_HEIGHT; }
  get cpuClockHz(): number { return this.variant.cpuClock; }

  /** MODESEL: 32 double-width characters a line (port 0xFF on the Model I,
   *  0xEC on the Model III). */
  get wideMode(): boolean { return this.variant.model3 ? this.board.wide : this.cassette.wide; }

  /** The tape is being read: the relay is closed and the deck is moving. */
  get tapeTurboActive(): boolean { return this.tapeTurboEnabled && this.cassette.running; }

  /** The disk controller: the Expansion Interface's FD1771 on a Model I,
   *  the motherboard's FD1793 on a Model III (the drives pane, floppy sound). */
  get fdc() { return this.variant.model3 ? this.board.fdc : this.expansion.fdc; }

  /** The disk drives are there: the Expansion Interface is plugged in (Model
   *  I), or the drive option is fitted (Model III). */
  get disksFitted(): boolean { return this.variant.model3 ? this.board.disksFitted : this.expansion.fitted; }

  /** Fit the disk drives (or take them out): the Expansion Interface on a
   *  Model I. Takes effect at once; the caller resets the machine if the ROM
   *  should see them at power-up. */
  setDisksFitted(on: boolean): void {
    if (this.variant.model3) this.board.disksFitted = on;
    else this.expansion.fitted = on;
  }

  /** The Model III's RESET button, down or up (the on-screen keyboard).
   *  It raises NMI and the ROM restarts, keeping memory, as on the machine.
   *  The Model I's is under a hatch at the back and is not offered. */
  setResetButton(down: boolean): void {
    if (this.variant.model3) this.board.resetButton = down;
  }

  /** Plug the Model I's Expansion Interface in (or pull it out); see
   *  setDisksFitted. */
  setExpansionFitted(on: boolean): void { this.expansion.fitted = on; }

  /** RAM export: video RAM then the RAM fitted. */
  ramExportBytes(): { data: Uint8Array; filename: string } {
    return { data: this.memory.ramSnapshot(), filename: 'trs80-ram.bin' };
  }

  applySettings(view: SettingsView): void {
    this.tapeTurboEnabled = view.get('tape-turbo-load', true);
    this.bootDiskEnabled = view.get('trs80-ldos', false);
    this.hashOn = !this.variant.model3 && view.get('scanline-accuracy', 'high') === 'high';
    this.audio.setVolume(view.get('volume', 70) / 100);
  }

  /** The build-time fit (options.ts): RAM, the disk hardware and the
   *  lowercase modification. Changing any of them rebuilds the machine. */
  prepare(view: SettingsView): AuxRomRequest[] {
    this.applySettings(view);
    const model = this.variant.model;
    const ram = trs80RamChoice(model, view.get('trs80-ram', 'auto'));
    this.memory.ramFitted = ram.kb === null ? null : ram.kb * 1024;
    this.setDisksFitted(view.get('trs80-expansion', false) || trs80RamNeedsExpansion(model, ram.kb));
    this.memory.lowercase = !this.variant.model3 && view.get('trs80-lowercase', false);
    restoreWriteProtect(this.services.disks, view, 4);
    return [];
  }

  // ── Machine: lifecycle ───────────────────────────────────────────────

  /** The system ROM (Level II 12K, Model III 14K), optionally followed by
   *  the character generator (1K, 2K) as the ROM host serves them. A bare
   *  system ROM keeps the stand-in glyphs. */
  loadROM(data: Uint8Array): void {
    const size = this.variant.romSize;
    this.memory.loadROM(data.subarray(0, size));
    const chargen = data.subarray(size);
    if (!this.font.useRom(chargen, this.variant.chargenSize)) this.font.useStandIn();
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
      cropX, cropY, this.variant.screenWidth - cropX * 2, TRS80_SCREEN_HEIGHT - cropY * 2,
    );
  }

  reset(): void {
    this.stop();
    this.powerCycle();
    this.setStatus('Reset');
  }

  /** Power off and on again, leaving the frame loop running. With the disk
   *  drives fitted and drive 0 empty, BREAK is held so the ROM comes up in
   *  BASIC; with a disk there, it boots it. With the LDOS option on, :0 is
   *  empty only until the shell has fetched the system disk, so BREAK is not
   *  held and the ROM waits for it. */
  powerCycle(): void {
    const noDisk = this.disksFitted && this.fdc.getDiskImage(0) === null;
    this.resetHardware(noDisk && !this.bootDiskEnabled);
    this.awaitingBootDisk = noDisk && this.bootDiskEnabled;
  }

  /**
   * Power-on state, without stopping the frame loop. `holdBreak` holds BREAK
   * through the ROM's power-up disk check, as an owner does to reach BASIC
   * with the drives fitted: without it a Model I waits for a boot sector from
   * drive 0 for ever (see expansion.ts), and a Model III asks for a diskette.
   */
  private resetHardware(holdBreak = false): void {
    this.cpu.powerOn();
    this.memory.reset();
    this.keyboard.reset();
    this.expansion.reset(this.cpu.tStates);
    this.board.reset();
    this.breakHeldFrames = 0;
    this.awaitingBootDisk = false;
    if (holdBreak) {
      this.keyboard.holdPowerUpBreak();
      this.breakHeldFrames = Trs80Machine.BREAK_HOLD_FRAMES;
    }
    this.cassette.reset();
    this.audio.reset();
    this.mixer.reset();
    this.resetFrameCount();
    this.pending = null;
    this.needsDisplay = true;
  }

  get hardwareColors(): HardwareColors | undefined { return [TRS80_PAPER, TRS80_INK]; }
  protected framePixels(): Uint8Array { return this._pixels; }

  protected inTurbo(): boolean { return this.turbo || this.tapeTurboActive; }

  // ── Programs (/CMD, tokenised BASIC) ─────────────────────────────────

  /** Reset, answer MEMORY SIZE? with ENTER, and load the program once BASIC
   *  says READY — what a user would do before SYSTEM or CLOAD. */
  injectCmd(module: Trs80CmdModule, name: string): void {
    this.resetHardware(this.disksFitted);
    this.pending = { kind: 'cmd', module, name };
    this.pendingFrames = 0;
  }

  injectBasic(file: Uint8Array, name: string): void {
    // Relink now so a file that cannot be laid out fails the mount, not later.
    relinkBasic(file, 0x42E9);
    this.resetHardware(this.disksFitted);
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
    // The cursor (an underscore) sits after the prompt. The Model III asks
    // "Cass?" (ENTER takes its default) and then "Memory Size?".
    if (/MEMORY SIZE\?|Cass\?/i.test(last)) {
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
      cyclesPerLine: this.variant.tPerLine,
      linesPerFrame: this.variant.linesPerFrame,
      displayStart: 0,
      note: 'line 0 is the first of the 192 visible lines; each 12-line character row is drawn whole when the CPU reaches its last line, so a video RAM write shows from the character row it is made in',
    };
  }

  /**
   * Run one 60 Hz field, line by line. Nothing interrupts the Z80 on a Model I
   * without the Expansion Interface, so the loop steps the CPU, keeps the tape
   * and the sound up with it, and draws each character row once the beam has
   * passed its last line. The Expansion Interface's latch, or the Model III's
   * INT and NMI gates, are looked at after every instruction.
   */
  protected runFrame(): void {
    const debugStep = this.needsInstructionChecks();
    const v = this.variant;
    const resumed = this.openFrame(v.tPerFrame);
    if (!resumed) {
      if (v.model3) this.board.vsync();
      this.activity.keyboardReads = 0;
      this.activity.tapeReads = 0;
      this.activity.soundToggled = false;
      this.fLine = 0;
      this.videoHash.clear();
      this.activity.fdcAccesses = 0;
      if (this.breakHeldFrames > 0 && --this.breakHeldFrames === 0) this.keyboard.releasePowerUpBreak();
      this.stepPending();
    }
    this.portWatchHit = null;
    this.memWatchHit = null;

    const cpu = this.cpu;
    const cassette = this.cassette;
    const expansion = this.expansion;
    const board = this.board;
    const model3 = v.model3;
    const tPerLine = v.tPerLine;
    const skipAudio = this.speedMultiplier !== 1 || this.tapeTurboActive;

    for (; this.fLine < v.linesPerFrame; this.fLine++) {
      const line = this.fLine;
      const lineEnd = this.frameStartT + (line + 1) * tPerLine;
      while (cpu.tStates < lineEnd) {
        if (debugStep && this.checkStops(cpu.pc)) {
          this.midFrame = true;
          this.needsDisplay = true;
          return;
        }
        if (debugStep) this.beforeInsn(cpu.pc);
        const before = cpu.tStates;
        const level = cassette.audioLevel;
        cpu.step();
        const stopped = debugStep && this.afterInsn();
        // INT is level-triggered from the Expansion Interface's latch or the
        // Model III's mask; NMI is the Model III's edge. The acknowledge
        // counts with the instruction for the audio below.
        if (!stopped) {
          if (model3) {
            if (board.takeNmi()) cpu.nmi();
            else if (board.intLine) cpu.interrupt();
          } else if (expansion.fitted) {
            expansion.advanceTo(cpu.tStates);
            if (expansion.intLine) cpu.interrupt();
          }
        }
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
        const textRow = Math.floor(line / TRS80_CELL_HEIGHT);
        renderTextRow(this._pixels32, this.memory.getVram(), this.font,
          textRow, this.wideMode, this.layout, board.kana);
        if (this.hashOn) this.videoHash.apply(this._pixels32, textRow, this.wideMode, v.screenWidth);
      }
    }
    if (skipAudio) this.mixer.discardPending();
    this.needsDisplay = true;
  }

  // ── Snapshot state (.trs80state) ─────────────────────────────────────

  stateRomCrcs(): number[] { return [crc32(this.memory.getRom())]; }

  /** Write the sections described in snapshots/trs80-state.ts. */
  saveState(w: StateWriter, withMedia: boolean): void {
    this.completeFrame();
    w.section('CPU ', () => this.cpu.saveState(w));
    w.section('MACH', () => {
      w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
    });
    w.section('MEM ', () => { w.raw(this.memory.getVram()); w.raw(this.memory.getRamBuffer()); });
    w.section('PORT', () => { w.u8(this.cassette.portOut); w.u8(this.cassette.latch ? 1 : 0); });
    w.section('EXPN', () => this.expansion.saveState(w));
    w.section('BORD', () => this.board.saveState(w));
    w.section('MEDA', () => {
      w.bool(withMedia);
      if (withMedia) this.services.disks.saveState(w);
    });
    w.section('FDC ', () => this.fdc.saveState(w));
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
      s.rawInto(this.memory.getRamBuffer());
    }
    {
      const s = r.section('PORT');
      // The relay is set without moving the tape: the cassette is not state.
      this.cassette.portOut = s.u8();
      this.cassette.latch = s.u8() !== 0;
    }
    this.expansion.loadState(r.section('EXPN'));
    this.board.loadState(r.section('BORD'));
    if (this.variant.model3) this.cassette.restoreMotor(this.board.cassetteMotor);
    {
      // The disks first: a transfer in flight finds its track and sector in them.
      const s = r.section('MEDA');
      if (s.bool()) this.services.disks.loadState(s);
    }
    this.fdc.loadState(r.section('FDC '));
    this.midFrame = false;
    this.pending = null;
    this.clearInterrupts();
    this.keyboard.reset();
    this.breakHeldFrames = 0;
    this.cassette.rebase(this.cpu.tStates);
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  // ── Machine: debug helpers ───────────────────────────────────────────

  /** The chips, for the debugger's `chip_state`. */
  chips(): readonly ChipSection[] { return trs80Chips(this); }

  protected override tracer = new Z80Trace(this);

  // ── Screen OCR ─────────────────────────────────────────────────────────
  //
  // Video RAM holds character codes, so the text reads straight out of it.

  ocrScreenForMcp(_mode: OcrGridName | 'auto' = 'auto'): string {
    const cols = this.wideMode ? TRS80_COLS / 2 : TRS80_COLS;
    return `[${cols}x${TRS80_ROWS}]\n${trs80ScreenText(this.memory.getVram(), this.wideMode)}`;
  }

  ocrScreenStyled(): OcrResult {
    return trs80OcrResult(trs80ScreenCells(this.memory.getVram(), this.wideMode), this.variant.cellWidth);
  }

  /** Blank the cells the TEXT overlay has taken over. */
  blankTextCells(result: OcrResult): void {
    const cellW = this.variant.cellWidth * (this.wideMode ? 2 : 1);
    const screenWidth = this.variant.screenWidth;
    for (let row = 0; row < result.rows; row++) {
      for (let col = 0; col < result.cols; col++) {
        if (!result.mask[row * result.cols + col]) continue;
        for (let line = 0; line < TRS80_CELL_HEIGHT; line++) {
          const start = (TRS80_BORDER_TOP + row * TRS80_CELL_HEIGHT + line) * screenWidth
            + TRS80_BORDER_LEFT + col * cellW;
          this._pixels32.fill(TRS80_PAPER, start, start + cellW);
        }
      }
    }
    this.display?.updateTexture(this._pixels);
  }
}
