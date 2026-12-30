/**
 * AcornMachineBase: what the BBC Micro and the Electron have in common around
 * their own boards.
 *
 * The Electron was made as a cut-down BBC Micro: the same 2 MHz 6502, the same
 * OS and BASIC, the same cassette format, the same analogue joysticks and disc
 * interface (on expansions), the same 640-pixel picture in a black border. All
 * of that is here once: the cassette deck and its turbo, the joysticks, the
 * drive count, SHIFT+BREAK, the accuracy choice, the border, blanking read text
 * out of the picture, and the common parts of a reset, the end of a frame and a
 * snapshot.
 *
 * A board keeps what is its own: its chips, its frame loop, its port decode and
 * its CPU bus hooks (which run on every access and stay that class's closures).
 * What it tells this class is small: where SHIFT is in its keyboard matrix
 * (`shiftCell`), where a joystick goes (`stickInputs`, `setFire`), which disc
 * interface is fitted (`disc`), and how one instruction is run and its cycles
 * handed to the chips (`execCpu`, `tickChips`).
 *
 * The constructor runs before the board's own fields exist, so nothing in it
 * calls a hook.
 */

import { Audio } from '@/audio.ts';
import { M6502 } from '@/cores/m6502.ts';
import type { BeamPos } from '@/debug/beam-log.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  AuxRomRequest, BorderMode, IMachineMemory, MachineDescriptor, MachineHost, MachineKind, SettingsView,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { AnalogSticks, axisToRange } from '@/machines/shared/analog-stick.ts';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { CassetteDrive } from '@/machines/shared/cassette-drive.ts';
import { resolveDriveCount, restoreWriteProtect } from '@/machines/shared/drive-count.ts';
import { M6502MachineBase } from '@/machines/shared/m6502-machine-base.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { AcornDiscController } from './disc-controller.ts';
import type { AcornServices } from './services.ts';
import type { AcornTextLayout } from './text-layout.ts';

/** 6502 clock; each board slows it down for its own slow accesses. */
export const ACORN_CPU_CLOCK = 2_000_000;

/** How the frame in progress is drawn (see `videoAccuracy`). */
export const VIDEO_LOW = 0;
export const VIDEO_MID = 1;
export const VIDEO_HIGH = 2;

/** How long a SHIFT+BREAK holds SHIFT: the OS samples it early in its reset
 *  sequence; half a second covers it with margin, like a real key press. */
const BOOT_SHIFT_FRAMES = 25;

/** The keyboard matrix, as far as this class goes. */
interface AcornKeyboard {
  /** Reads of the matrix this frame, for the KEY light. */
  reads: number;
  setCell(column: number, row: number, down: boolean): void;
  reset(): void;
}

interface AcornMemory extends IMachineMemory {
  readonly ram: Uint8Array;
}

/** The analogue port's converter: its four channels (joystick 1 X and Y, then
 *  joystick 2's), and what it reads at full scale. */
interface AcornStickInputs {
  readonly channels: { [channel: number]: number };
  readonly max: number;
}

/** An expansion's ROM, fetched as the machine is built. `loadedName` is for a
 *  ROM whose contents say more than its name does. */
export function acornRomRequest(rom: {
  cacheKey: string; source: string; name: string; loadedName?: string; failId: string;
  apply(data: Uint8Array): void;
}): AuxRomRequest {
  return {
    cacheKey: rom.cacheKey,
    source: rom.source,
    fetchingMsg: `Fetching ${rom.name} ROM…`,
    loadedMsg: (bytes) => `${rom.loadedName ?? rom.name} ROM loaded (${bytes} bytes)`,
    failMsg: `Failed to load the ${rom.name} ROM`,
    failId: rom.failId,
    apply: rom.apply,
    awaitLoad: true,
  };
}

export abstract class AcornMachineBase extends M6502MachineBase {
  abstract readonly kind: MachineKind;
  abstract readonly model: MachineModel;
  abstract readonly descriptor: MachineDescriptor;
  abstract readonly services: AcornServices;
  abstract override memory: AcornMemory;
  abstract readonly keyboard: AcornKeyboard;
  abstract readonly pixels: Uint8Array;
  abstract readonly frameWidth: number;
  abstract readonly frameHeight: number;
  /** The fitted disc interface, or null when there is none. */
  abstract readonly disc: AcornDiscController | null;

  /** SHIFT's cell in the keyboard matrix. */
  protected abstract readonly shiftCell: readonly [column: number, row: number];
  protected abstract get stickInputs(): AcornStickInputs;
  protected abstract setFire(player: number, pressed: boolean): void;
  /** Fit the first `count` drives. */
  abstract setDriveCount(count: number): void;
  /** Reset the hardware, calling `resetShared` first: a power-on, or the BREAK
   *  key where the board tells the two apart. */
  protected abstract resetHardware(power: boolean): void;
  /** Run the CPU for one instruction (or interrupt entry). */
  protected abstract execCpu(): void;
  /** Give the chips the `elapsed` CPU cycles just run, and the CPU their
   *  interrupt line. */
  protected abstract tickChips(elapsed: number): void;
  /** Where the current mode's character grid sits in the frame buffer. */
  abstract textLayout(): AcornTextLayout;
  /** The eight physical colours as drawn, packed ABGR. */
  protected abstract get physicalColours(): Uint32Array;

  host: MachineHost | null = null;
  /** The 6502 (the Master 128's is a 65C12). */
  readonly cpu: M6502;
  /** Cassette deck, tone decoder and recorder. */
  readonly cassette = new CassetteDrive(ACORN_CPU_CLOCK);
  /** The two joysticks on the analogue port, as the host drives them. */
  readonly sticks = new AnalogSticks(2);
  readonly mixer = new AudioMixer(ACORN_CPU_CLOCK);
  readonly audio = new Audio();
  display: IScreenRenderer | null;

  /** How many of the two disc drives are fitted (1 or 2), from the Drives pane. */
  driveCount = 2;

  /** Frames left holding SHIFT for a SHIFT+BREAK boot of a disc or cartridge. */
  protected bootShiftFrames = 0;
  /** Another key that boot holds, where the machine has a use for one. */
  private bootCell: readonly [column: number, row: number] | null = null;
  /** Run flat out while the tape is being read ('tape-turbo-load'). */
  private tapeTurboEnabled = true;
  private borderMode: BorderMode = 2;

  /** The next line of the frame in progress to run (it carries over a stop). */
  protected fLine = 0;

  /** The Display pane's accuracy: 'high' draws as the beam goes, 'mid' a
   *  scanline at a time as the beam reaches its end, 'low' the whole frame at
   *  its end (the fastest, but a mode or palette change mid-frame shows
   *  everywhere). */
  videoAccuracy: 'high' | 'mid' | 'low' = 'high';
  /** The accuracy the frame in progress is drawn at (VIDEO_*), fixed when it
   *  starts; turbo draws at Low. */
  protected frameVideo = VIDEO_LOW;

  /** Set when a state without its media (the browser-refresh copy) has been
   *  restored: the shell then remounts the persisted discs, and that must not
   *  SHIFT+BREAK or move the heads (see the media service). Cleared by any
   *  reset. */
  refreshResumed = false;

  protected constructor(display: IScreenRenderer | null | undefined, cpu: M6502 = new M6502()) {
    super();
    this.cpu = cpu;
    this.display = display ?? null;
    this.cpu.onInterrupt = (vector) => this.noteInterrupt(this.cpu.pc, vector === 0xFFFA);
  }

  get cpuClockHz(): number { return ACORN_CPU_CLOCK; }
  attachHost(host: MachineHost): void { this.host = host; }
  protected framePixels(): Uint8Array { return this.pixels; }
  protected inTurbo(): boolean { return this.turbo || this.cassette.turboActive; }
  beam(): BeamPos { return this.gridBeam(); }

  // ── Settings ─────────────────────────────────────────────────────────────

  /** The settings both machines have. */
  protected applyShared(view: SettingsView): void {
    this.audio.setVolume(view.get('volume', 70) / 100);
    this.videoAccuracy = view.get<'high' | 'mid' | 'low'>('scanline-accuracy', 'high');
    this.tapeTurboEnabled = view.get('tape-turbo-load', true);
  }

  /** Fit the drives the user chose, with their write-protect tabs. Call it
   *  once the disc interface is fitted. */
  protected prepareDrives(view: SettingsView): void {
    this.setDriveCount(resolveDriveCount(view, this.kind, 2));
    restoreWriteProtect(this.services.disks, view, 2);
  }

  /** The border is always black and fully rendered; the setting crops it:
   *  Normal shows it all, Small half, None just the 640×256 picture. */
  setBorderSize(mode: BorderMode): void {
    this.borderMode = mode;
    const { borderLeft, borderTop } = this.descriptor.screen;
    const frac = mode === 2 ? 1 : mode === 1 ? 0.5 : 0;
    const cropX = Math.round(borderLeft * (1 - frac));
    const cropY = Math.round(borderTop * (1 - frac));
    this.display?.setViewport(cropX, cropY, this.frameWidth - cropX * 2, this.frameHeight - cropY * 2);
  }

  /** The frame buffer changed size: crop the border again. */
  protected recropBorder(): void { this.setBorderSize(this.borderMode); }

  // ── Joysticks ────────────────────────────────────────────────────────────

  /** A joystick direction or fire button from the host. Directions are full
   *  deflection. */
  joystickPress(dir: string, pressed: boolean, player: number): void {
    if (player !== 0 && player !== 1) return;
    if (dir === 'fire') { this.setFire(player, pressed); return; }
    if (this.sticks.press(dir, pressed, player)) this.updateStickInputs(player);
  }

  /** A gamepad's proportional axis (-1 left/up … +1 right/down). */
  joystickAnalog(axis: 'x' | 'y', value: number, player: number): void {
    if (player !== 0 && player !== 1) return;
    this.sticks.analog(axis, value, player);
    this.updateStickInputs(player);
  }

  /** Release both sticks and fire buttons (window blur). */
  releaseJoysticks(): void {
    this.sticks.reset();
    for (const player of [0, 1]) {
      this.setFire(player, false);
      this.updateStickInputs(player);
    }
  }

  /** Joystick `player`'s position onto ADC channels 2p (X) and 2p+1 (Y). An
   *  Acorn stick reads highest at full left and full up. */
  private updateStickInputs(player: number): void {
    const { channels, max } = this.stickInputs;
    channels[player * 2] = axisToRange(this.sticks.x(player), max, true);
    channels[player * 2 + 1] = axisToRange(this.sticks.y(player), max, true);
  }

  // ── Reset ────────────────────────────────────────────────────────────────

  reset(): void {
    this.stop();
    this.resetHardware(true);
    this.resetFrameCount();
    this.setStatus('Reset');
  }

  /** SHIFT+BREAK: reset and hold SHIFT while the OS starts, so the !BOOT file of
   *  the disc in drive 0, or a cartridge, runs. Safe while running: it only
   *  touches the hardware between frames. */
  bootWithShift(): void {
    this.resetHardware(false);
    this.holdShiftForBoot();
    this.setStatus('SHIFT+BREAK');
  }

  /** The shell has just reset the machine to start a disc. */
  armBootTrap(kind: string): void {
    if (kind === 'disk') this.holdShiftForBoot();
  }

  /** How long to hold SHIFT for: until the OS has asked its filing system to start. */
  protected bootHoldFrames(): number { return BOOT_SHIFT_FRAMES; }

  /** A key to hold with the SHIFT of a SHIFT+BREAK: on a machine that has more
   *  than one filing system, the one that picks the disc's. */
  protected bootFilingSystemKey(): readonly [column: number, row: number] | null { return null; }

  private setShift(down: boolean): void {
    this.keyboard.setCell(this.shiftCell[0], this.shiftCell[1], down);
    if (this.bootCell) this.keyboard.setCell(this.bootCell[0], this.bootCell[1], down);
  }

  private holdShiftForBoot(): void {
    if (this.bootShiftFrames === 0) {
      this.bootCell = this.bootFilingSystemKey();
      this.setShift(true);
    }
    this.bootShiftFrames = this.bootHoldFrames();
  }

  /** Let go of a SHIFT that a SHIFT+BREAK is still holding. */
  private releaseBootShift(): void {
    if (this.bootShiftFrames > 0) this.setShift(false);
    this.bootShiftFrames = 0;
    this.bootCell = null;
  }

  /** The part of a reset both machines have. The board resets its own chips
   *  after it. */
  protected resetShared(): void {
    this.refreshResumed = false;
    this.releaseBootShift();
    this.cpu.reset();
    // The clock restarts, so a frame a stop left open cannot be carried on.
    // BREAK keeps counting frames so a log that spans it stays in order.
    this.abandonFrame();
    this.cassette.reset();
    this.audio.reset();
    this.mixer.reset();
    this.needsDisplay = true;
  }

  /** Forget the frame a stop left open: the clock is about to change. */
  protected abandonFrame(): void {
    this.midFrame = false;
    this.fLine = 0;
    this.clearInterrupts();
  }

  // ── Running ──────────────────────────────────────────────────────────────

  /** Execute exactly one instruction (the debugger's step), with the chips
   *  clocked and the bus held as in a run. */
  stepInstruction(): void {
    const before = this.cpu.tStates;
    this.beforeInsn(this.cpu.pc);
    this.execCpu();
    this.afterInsn();
    this.tickChips(this.cpu.tStates - before);
  }

  /** How a frame starting now is drawn. */
  protected chosenVideo(): number {
    if (this.inTurbo()) return VIDEO_LOW;
    return this.videoAccuracy === 'high' ? VIDEO_HIGH : this.videoAccuracy === 'mid' ? VIDEO_MID : VIDEO_LOW;
  }

  /** A stop part-way through the frame: it stays open, and the next call
   *  carries on in this line. */
  protected leaveFrameOpen(): void {
    this.midFrame = true;
    this.needsDisplay = true;
  }

  /** The end of a frame, once its picture is drawn. */
  protected finishFrame(): void {
    this.disc?.tickFrame();
    this.cassette.frameTick(this.tapeTurboEnabled);
    if (this.bootShiftFrames === 1) this.releaseBootShift();
    else if (this.bootShiftFrames > 0) this.bootShiftFrames--;
    this.needsDisplay = true;
  }

  // ── Text recognition ─────────────────────────────────────────────────────

  /** Blank the matched character cells in the frame buffer to their (physical)
   *  paper colour so the crisp overlay glyphs replace the bitmap underneath.
   *  `mask` is row-major `cols×rows` over the current mode's text grid. */
  blankCells(mask: boolean[], cols: number, rows: number, paper?: number[]): void {
    const px = new Uint32Array(this.pixels.buffer);
    const colours = this.physicalColours;
    const w = this.frameWidth;
    const g = this.textLayout();
    const cw = Math.round(g.cellW);
    for (let row = 0; row < rows; row++) {
      const y0 = g.y + row * g.cellH;
      if (y0 < 0 || y0 + g.glyphH > this.frameHeight) continue;
      for (let col = 0; col < cols; col++) {
        const cell = row * cols + col;
        if (!mask[cell]) continue;
        const x0 = g.x + Math.round(col * g.cellW);
        if (x0 + cw > w) continue;
        const fill = colours[(paper ? paper[cell] : 0) & 7];
        for (let y = 0; y < g.glyphH; y++) {
          const base = (y0 + y) * w + x0;
          px.fill(fill, base, base + cw);
        }
      }
    }
  }

  // ── Snapshots (see shared/native-state.ts for the container) ─────────────

  /** The discs, when the state carries them. They go before the controller,
   *  whose transfer in flight points into them. */
  protected saveMedia(w: StateWriter, withMedia: boolean): void {
    w.section('MEDA', () => {
      w.bool(withMedia);
      if (withMedia) this.services.disks.saveState(w);
    });
  }

  /** Put the discs back; returns whether the state carried its media. */
  protected loadMedia(r: StateReader): boolean {
    const s = r.section('MEDA');
    const withMedia = s.bool();
    if (withMedia) this.services.disks.loadState(s);
    return withMedia;
  }

  /** Refuse a state saved with another number of drives. */
  protected checkDriveCount(saved: number, machine: string): void {
    if (saved === this.driveCount) return;
    throw new Error(`This snapshot was saved with ${saved} drives and this ${machine} has ${this.driveCount}; change it in the Drives pane and load it again`);
  }

  /** After a state's sections are read: what it does not hold. The host's keys
   *  are whatever they are now, except the SHIFT a SHIFT+BREAK boot is still
   *  holding. */
  protected settleAfterLoad(withMedia: boolean): void {
    this.keyboard.reset();
    if (this.bootShiftFrames > 0) this.setShift(true);
    this.refreshResumed = !withMedia;
    this.audio.reset();
    this.mixer.reset();
  }
}
