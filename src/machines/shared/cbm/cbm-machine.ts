/**
 * CbmMachineBase: what the 8-bit Commodores have in common around their own
 * boards. The C64 and C128 (through `vic-ii-machine.ts`), the VIC-20, the
 * Plus/4 and C16, and the PET extend it.
 *
 * They were one company's machines and share their outsides: the Datasette, the
 * bus and its drives (serial, but for the PET's IEEE-488), a cartridge port, two or so control ports, and a
 * BASIC that programs are put in front of the same way. All of that is here
 * once: the tape transport and its turbo, the drives and their ROMs, the
 * cartridge swap, starting a dropped program, the power-on and the settling
 * after a snapshot, and the end of a frame.
 *
 * A board keeps what is its own: its chips, its frame loop, its port decode and
 * its CPU bus hooks (which run on every access and stay that class's closures).
 * What it tells this class is small: where the cassette lines come from
 * (`motorOn`, `cassetteWrite`, `tapeLevel`, `tapeSenseChanged`), what it pulls
 * on the serial bus (`serialOut`), where its BASIC keeps things (`basicLayout`)
 * and how long it takes to start (`bootFrames`).
 *
 * The constructor runs before the board's own fields exist, so nothing in it
 * calls a hook.
 */

import { Audio } from '@/audio.ts';
import { M6502 } from '@/cores/m6502.ts';
import type { BeamPos } from '@/debug/beam-log.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, BorderMode, IMachineMemory, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { M6502MachineBase } from '@/machines/shared/m6502-machine-base.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { PulseRecorder } from '@/media/tape/pulse-recorder.ts';
import type { C64Program } from '@/media/tape/t64.ts';
import type { TapeDeck } from '@/media/tape/tap.ts';
import { CbmDatasette } from './datasette.ts';
import type { CbmDriveModel, CbmDriveUnit } from './drive/drive-unit.ts';
import type { CbmKeyboard } from './keyboard.ts';
import { startBasicProgram, type CbmBasicLayout } from './program-start.ts';
import type { CbmDriveBus } from './drive-bus.ts';
import type { CbmSerialBus } from './serial-bus.ts';

/** What of a machine's timing the shared parts go by. */
export interface CbmTiming {
  readonly ntsc: boolean;
  /** The master clock in Hz: the CPU's, but for the C128's and the TED's fast modes. */
  readonly clockHz: number;
  readonly cyclesPerLine: number;
  readonly linesPerFrame: number;
  readonly cyclesPerFrame: number;
}

export interface CbmMemory extends IMachineMemory {
  readonly ram: Uint8Array;
}

/** A chip whose queued samples can be dropped, when turbo lets go. */
interface CbmSoundChip {
  setSampleRate(sampleRate: number): void;
  flush(): void;
}

/** The frame as it is drawn, and the display window inside it. */
interface CbmFrameArea {
  readonly width: number;
  readonly height: number;
  readonly borderLeft: number;
  readonly borderTop: number;
}

/** Serial bus writes in a frame that mean a file is moving (a byte is dozens). */
const IEC_BUSY_WRITES = 8;
/** Frames after a reset before the screen is looked at for READY. */
const READY_CHECK_FRAMES = 10;

export abstract class CbmMachineBase<
  T extends CbmTiming, C extends { readonly name: string }, B extends CbmDriveBus = CbmSerialBus,
> extends M6502MachineBase {
  abstract readonly kind: MachineKind;
  abstract readonly model: MachineModel;
  abstract readonly keyboard: CbmKeyboard;
  abstract override memory: CbmMemory;
  abstract readonly pixels: Uint8Array;
  protected abstract override get audioChip(): CbmSoundChip;

  /** Where this machine's BASIC keeps its pointers and its keyboard queue. */
  protected abstract get basicLayout(): CbmBasicLayout;
  /** Frames after a reset by which BASIC is ready whatever the ROMs. */
  protected abstract get bootFrames(): number;
  /** The lines this machine pulls low on its drives' bus, as that bus numbers
   *  them (`IEC_*` bits on the serial one). */
  abstract get serialOut(): number;
  /** The cassette motor line, as the CPU last wrote it. */
  abstract get motorOn(): boolean;
  /** The cassette write line, as the CPU last wrote it. */
  abstract get cassetteWrite(): boolean;
  /** Power on: every chip of the board, then `resetShared`. */
  protected abstract resetHardware(): void;
  /** Fit a cartridge, or take it off (null), without starting over. */
  abstract setCartridge(cart: C | null): void;
  /** What is on the expansion port, or null. */
  abstract get cartridge(): C | null;
  abstract ocrScreenForMcp(mode?: string): string;

  host: MachineHost | null = null;
  readonly cpu = new M6502();
  readonly mixer: AudioMixer;
  readonly audio = new Audio();

  /** This frame's activity, for the status bar's lights. */
  readonly activity = { kbdReads: 0, joyReads: 0, soundWrites: 0, tapeEdges: 0 };

  /** The Datasette: the deck and the whole transport state machine. */
  readonly datasette: CbmDatasette;
  /** This frame's reads of the PLAY sense line, and of the interrupt flags a
   *  loader watches: what auto-play and turbo go by. */
  protected senseReads = 0;
  protected flagReads = 0;

  /** The drives' bus and the disk drives on it. */
  readonly iec: B;
  /** Writes to the bus this frame: a drive sending or taking a file. */
  protected iecWrites = 0;

  /** The file the cartridge came from, for the ROM pane ('' when it came
   *  with a snapshot). */
  cartridgeFile = '';

  /** The instruction in progress, for timing its register accesses: the cycle
   *  it started on, and its opcode (-1 for an interrupt). */
  protected insnStart = 0;
  protected insnOp = -1;

  /** A program waiting for BASIC to be ready before it is put in memory. */
  private pendingProgram: { prog: C64Program; run: boolean } | null = null;
  protected framesSinceReset = 0;

  /** A state without its disks (the browser-refresh copy) was restored: the
   *  shell then puts the persisted disk back, which must not look like a disk
   *  change to the drive. Cleared by any reset. */
  refreshResumed = false;

  /** `makeBus` makes the drives' bus, given a reading of `serialOut`. */
  protected constructor(
    public display: IScreenRenderer | null,
    readonly timing: T,
    makeBus: (hostLines: () => number) => B,
  ) {
    super();
    this.iec = makeBus(() => this.serialOut);
    this.mixer = new AudioMixer(timing.clockHz);
    this.mixer.beeperGain = 1;
    this.mixer.psgGain = 1;
    this.datasette = new CbmDatasette({
      motor: () => this.motorOn,
      cassetteWrite: () => this.cassetteWrite,
      read: (level) => {
        this.tapeLevel(level);
        if (level === 0) this.activity.tapeEdges++;
      },
      takePolls: () => this.takeSenseReads(),
      takeFlagReads: () => {
        const reads = this.flagReads;
        this.flagReads = 0;
        return reads;
      },
      transportChanged: () => this.tapeSenseChanged(),
      releaseTurbo: () => { this.audioChip.flush(); this.mixer.reset(); },
      pressedPlay: () => this.setStatus('PLAY pressed on the Datasette'),
    }, timing.clockHz);
  }

  // ── Machine SPI ──────────────────────────────────────────────────────────

  get tStatesPerFrame(): number { return this.timing.cyclesPerFrame; }
  get cpuClockHz(): number { return this.timing.clockHz; }
  protected override get frameHz(): number { return this.timing.clockHz / this.timing.cyclesPerFrame; }
  protected framePixels(): Uint8Array { return this.pixels; }
  protected inTurbo(): boolean { return this.turbo || this.datasette.turboActive; }
  beam(): BeamPos { return this.gridBeam(); }

  attachHost(host: MachineHost): void { this.host = host; }

  /** The settings every Commodore has; a board adds its own. */
  applySettings(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    this.datasette.tapeTurbo = view.get('tape-turbo-load', true);
    this.datasette.tapeSoundEnabled = view.get('tape-sound', true);
    this.drives.forEach((d, i) => { d.writeProtected = view.get('write-protect-' + 'abcd'[i], false); });
  }

  /** Fit or remove the drives the Hardware pane and the Drives pane ask for,
   *  and list the DOS ROMs they need (fetched before the machine starts; the
   *  same files, and the same cache, whichever machine they are for). */
  prepare(view: SettingsView): AuxRomRequest[] {
    const models = this.iec.normalizeModels(view.get<unknown>(`drive-models:${this.kind}`, null) ?? this.defaultDrives);
    this.iec.driveModels = models;
    // The Hardware pane's drive switch, by the name the descriptor gives it.
    const plugged = this.descriptor.ui.requires?.builtinDisk;
    if (typeof plugged === 'string' && !view.get(plugged, true)) {
      this.iec.unplug();
      return [];
    }
    this.iec.fitDrives(models);
    return this.iec.romRequests('c64-dos');
  }

  /** The drives of a machine nobody has set up. */
  protected get defaultDrives(): readonly CbmDriveModel[] { return [this.iec.defaultModel]; }

  ramExportBytes(): { data: Uint8Array; filename: string } {
    const ram = this.memory.ram;
    return { data: ram.slice(), filename: `${this.model}-ram-${ram.length >> 10}k.bin` };
  }

  /** The border is fully rendered; the setting crops it: Normal shows it
   *  all, Small half, None just the display window. */
  protected cropBorder(mode: BorderMode, area: CbmFrameArea): void {
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(area.borderLeft * (1 - frac));
    const cropY = Math.round(area.borderTop * (1 - frac));
    this.display?.setViewport(cropX, cropY, area.width - cropX * 2, area.height - cropY * 2);
  }

  // ── Reset ────────────────────────────────────────────────────────────────

  reset(): void {
    this.stop();
    this.resetHardware();
    this.resetFrameCount();
    this.setStatus('Reset');
  }

  /** The end of a power-on, with the CPU reset (its clock back at 0): the
   *  drives, the deck, and nothing waiting to be loaded. */
  protected resetShared(): void {
    this.iec.reset();
    this.datasette.reset(this.cpu.tStates);
    this.tapeSenseChanged();
    this.senseReads = this.flagReads = 0;
    this.framesSinceReset = 0;
    this.pendingProgram = null;
    this.refreshResumed = false;
    this.midFrame = false;
    this.clearInterrupts();
    this.mixer.reset();
    this.audio.reset();
    this.needsDisplay = true;
  }

  // ── Cartridge ────────────────────────────────────────────────────────────

  /** Change what is on the expansion port the way a person must: with the
   *  power off, so the machine starts over with it. */
  swapCartridge(change: () => void): void {
    const wasActive = this.running || this.starting;
    this.stop();
    change();
    this.reset();
    if (wasActive) void this.start();
  }

  /** Plug a cartridge in and start over with it. */
  mountCartridge(cart: C, file: string): void {
    this.swapCartridge(() => { this.setCartridge(cart); this.cartridgeFile = file; });
    this.setStatus(`Cartridge: ${file || cart.name}`);
  }

  /** Take the cartridge out and start over without it. */
  ejectCartridge(): void {
    this.swapCartridge(() => this.setCartridge(null));
    this.setStatus('Cartridge ejected');
  }

  // ── Disk drives ──────────────────────────────────────────────────────────

  /** The disk drives, device 8 first; none while unplugged. */
  get drives(): readonly CbmDriveUnit[] { return this.iec.drives; }
  /** The first drive (device 8), or null when none is fitted. */
  get drive(): CbmDriveUnit | null { return this.iec.drive; }
  /** The drives the Drives pane has set up, one model each: what the next build fits. */
  get driveModels(): readonly CbmDriveModel[] { return this.iec.driveModels; }
  /** The model of the first drive in that setup. */
  get driveModel(): CbmDriveModel { return this.iec.driveModel; }

  /** Fit these drives, device 8 first (see `CbmDriveBus.fitDrives`). */
  fitDrives(models: readonly CbmDriveModel[]): void { this.iec.fitDrives(models); }

  /** Put the DOS ROM in every drive of that model. */
  installDriveRom(model: CbmDriveModel, rom: Uint8Array): void { this.iec.installDriveRom(model, rom); }

  /** Fit a drive running the DOS in `rom`, or take every drive off the bus
   *  (null); see `CbmDriveBus.installDrive`. */
  installDrive(rom: Uint8Array | null, model: CbmDriveModel = this.driveModel): void {
    this.iec.installDrive(rom, model);
  }

  /** Bring the drives up to the machine's cycle `t`. */
  protected syncDrives(t: number): void {
    if (this.iec.fitted) this.iec.syncTo(t, this.timing.clockHz);
  }

  // ── Datasette ────────────────────────────────────────────────────────────

  /** The Datasette's tape, played through the shared pulse deck. */
  get tape(): TapeDeck { return this.datasette.tape; }
  /** Edges of the cassette write line since the last reset (what SAVE wrote). */
  get tapeRecorder(): PulseRecorder { return this.datasette.recorder; }
  get tapeTurboActive(): boolean { return this.datasette.turboActive; }
  /** A button is down on the deck, as the PLAY sense line has it. */
  get tapeSense(): boolean { return this.datasette.sense; }

  /** The deck's read line changed: put it where this board carries it. */
  protected tapeLevel(_level: 0 | 1): void {}
  /** PLAY went down or came up: a board that latches the line takes it here. */
  protected tapeSenseChanged(): void {}
  /** Take this frame's count of reads of the PLAY sense line. */
  protected takeSenseReads(): number {
    const reads = this.senseReads;
    this.senseReads = 0;
    return reads;
  }

  /** The tape was mounted, ejected, played or stopped: PLAY follows it, and
   *  the deck runs only while the motor is on. */
  tapeTransportChanged(): void { this.datasette.transportChanged(this.cpu.tStates); }

  /** Mounting a tape leaves PLAY up (with it down the KERNAL would run the
   *  motor at the READY prompt and wind the tape on); PLAY goes down by
   *  itself the first time software sits waiting for it. */
  armAutoPlay(): void { this.datasette.armAutoPlay(); }

  /** Turbo while the KERNAL (or a loader) is reading the tape — the motor is
   *  on and the deck is moving — or saving to the empty deck, or a disk is
   *  busy. */
  private updateTurbo(): void {
    // A disk is busy while a motor runs and either the controller moves bytes
    // or the bus is carrying them (a 1581 reads a sector in a blink and then
    // spends the best part of a second sending it).
    let diskBusy = false;
    const busy = this.iecWrites >= IEC_BUSY_WRITES;
    this.iecWrites = 0;
    for (const d of this.drives) if ((d.takeActivity() > 0 || busy) && d.motorOn) diskBusy = true;
    this.datasette.updateTurbo(diskBusy);
  }

  // ── Programs (.prg / .t64) ───────────────────────────────────────────────

  /**
   * Start a program the way LOAD and RUN would on a freshly switched-on
   * machine: it is reset (so whatever was running cannot be overwritten under
   * it) and the program goes into memory once BASIC is at READY. A program at
   * the start of BASIC gets BASIC's pointers set and, with `run`, RUN typed for
   * it. Safe while running: it only touches the hardware between frames.
   */
  injectProgram(prog: C64Program, run: boolean): void {
    this.resetHardware();
    this.pendingProgram = { prog, run };
  }

  /** BASIC has started: READY is on the screen, or it has had long enough. */
  protected basicReady(): boolean {
    if (this.framesSinceReset >= this.bootFrames) return true;
    return this.framesSinceReset >= READY_CHECK_FRAMES && /(^|\n)READY\./i.test(this.ocrScreenForMcp());
  }

  /** Put a program in RAM from its start up to `end`. */
  protected storeProgram(prog: C64Program, end: number): void {
    this.memory.ram.set(prog.data.subarray(0, end - prog.start), prog.start);
  }

  /** What the status line says of the mode a program was started in. */
  protected get programMode(): string { return ''; }

  private applyPendingProgram(): void {
    const pending = this.pendingProgram;
    if (!pending) return;
    this.pendingProgram = null;
    const { prog, run } = pending;
    const end = Math.min(0x10000, prog.start + prog.data.length);
    this.storeProgram(prog, end);
    const mode = this.programMode;
    if (startBasicProgram(this.memory.ram, this.basicLayout, prog.start, end, run)) {
      this.setStatus(`Loaded "${prog.name}"${mode}${run ? ' — RUN' : ''}`);
    } else {
      this.setStatus(`Loaded "${prog.name}" at $${prog.start.toString(16).toUpperCase()}${mode} — start it with SYS`);
    }
  }

  // ── Frame ────────────────────────────────────────────────────────────────

  /** No sound is made while the machine runs faster than it should. */
  protected get audioSkipped(): boolean {
    return this.speedMultiplier !== 1 || this.datasette.turboActive;
  }

  /** A new frame: count its activity from nothing. */
  protected clearActivity(): void {
    const { activity } = this;
    activity.kbdReads = 0;
    activity.joyReads = 0;
    activity.soundWrites = 0;
    activity.tapeEdges = 0;
    this.keyboard.reads = 0;
  }

  /** The end of every frame, once the board has brought its chips and its
   *  drives up to it. */
  protected finishFrame(): void {
    this.framesSinceReset++;
    if (this.pendingProgram && this.basicReady()) this.applyPendingProgram();
    this.datasette.checkAutoPlay(this.cpu.tStates);
    this.updateTurbo();
    this.needsDisplay = true;
  }

  // ── Snapshots ────────────────────────────────────────────────────────────

  protected saveFrameClock(w: StateWriter): void {
    w.f64(this.frameStartT); w.f64(this.frameEndT); w.f64(this.frameNumber);
  }

  protected loadFrameClock(s: StateReader): void {
    this.frameStartT = s.f64(); this.frameEndT = s.f64(); this.frameNumber = s.f64();
  }

  /** Refuse a state saved on the other TV standard. */
  protected checkTv(ntsc: boolean, machine: string): void {
    if (ntsc === this.timing.ntsc) return;
    const tv = ntsc ? 'NTSC' : 'PAL';
    throw new Error(`This is a ${tv} snapshot: choose the ${tv} ${machine} first`);
  }

  /** The end of a load, with the chips and the drives as the state has them:
   *  the machine stands between frames with nothing held down. */
  protected settleLoaded(withMedia: boolean): void {
    this.midFrame = false;
    this.pendingProgram = null;
    this.framesSinceReset = this.bootFrames;
    this.refreshResumed = !withMedia;
    this.clearInterrupts();
    this.keyboard.reset();
    this.datasette.resync(this.cpu.tStates);
    this.tapeSenseChanged();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }
}
