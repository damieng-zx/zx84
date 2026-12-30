/**
 * Media routing for the BBC Micro and the Electron: UEF, CSW and WAVE
 * cassettes, Acorn discs (sector dumps, HFE bitstream and SCP flux images) and
 * the machine's own snapshots. A disc loaded into drive 0 is booted with
 * SHIFT+BREAK, as a user would; a tape is mounted and waits for the user to
 * load from it.
 */

import type {
  MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { AcornTapeService } from '@/machines/shared/acorn-tape-service.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { parseAcornDisc, type AcornDisc, type AcornFilingSystem } from '@/media/floppy/acorn-disc.ts';
import type { AcornDiscController } from './disc-controller.ts';
import type { AcornDiskService } from './disk-service.ts';

export interface AcornMediaMachine {
  readonly disc: AcornDiscController | null;
  readonly driveCount: number;
  /** See `AcornMachineBase.refreshResumed`. */
  readonly refreshResumed: boolean;
  bootWithShift(): void;
}

const TAPE_EXT = /\.(?:uef|csw|wav)$/i;

/** The drive a mount target names: 'a' / 'b' directly, or the shell's
 *  family-agnostic `unit:N` hint (unit 0 = drive 0, unit 1 = drive 1). */
function driveOf(target: MediaTargetId | undefined): 'a' | 'b' {
  if (target === 'b') return 'b';
  const unit = /^unit:(\d+)$/.exec(target ?? '');
  return unit && Number(unit[1]) === 1 ? 'b' : 'a';
}

export abstract class AcornMediaService<M extends AcornMediaMachine> implements MediaService {
  constructor(
    protected readonly machine: M,
    private readonly disks: AcornDiskService,
    /** Null for a machine with no cassette port. */
    private readonly tape: AcornTapeService | null,
    private readonly snapshots: NativeSnapshotService,
    /** The machine's snapshot file extension, dot included. */
    protected readonly snapshotExt: string,
  ) {}

  abstract accepts(): MediaTypeDescriptor[];

  /** What to type once a tape is in. */
  protected abstract readonly tapeHint: string;
  /** Disc images this machine knows, whether or not it can read them now. */
  protected abstract readonly discExt: RegExp;
  /** What to say about a disc when there is nothing to put it in. */
  protected abstract readonly noDiscMessage: string;
  /** The filing system a dump that says neither is taken for. */
  protected abstract readonly discFs: AcornFilingSystem;
  /** Why the machine, as set up, cannot read this disc; null when it can. */
  protected abstract refuseDisc(disc: AcornDisc, filename: string): string | null;
  /** Anything that is not a tape, a disc or a snapshot. */
  protected abstract mountOther(data: Uint8Array, filename: string): MountResult;

  async mount(
    data: Uint8Array,
    filename: string,
    target?: MediaTargetId,
  ): Promise<MountResult> {
    if (this.tape && TAPE_EXT.test(filename)) return this.mountTape(this.tape, data, filename);
    if (this.discExt.test(filename)) return this.mountDisc(data, filename, target);
    if (filename.toLowerCase().endsWith(this.snapshotExt)) return this.mountSnapshot(data, filename);
    return this.mountOther(data, filename);
  }

  private async mountTape(tape: AcornTapeService, data: Uint8Array, filename: string): Promise<MountResult> {
    if (!(await tape.mountBytes(data, filename))) {
      return { ok: false, message: `Tape error: ${filename} is not a readable UEF, CSW or WAVE image` };
    }
    return { ok: true, target: 'tape', message: `Tape loaded: ${filename} — type ${this.tapeHint} (or *RUN)` };
  }

  private mountDisc(data: Uint8Array, filename: string, target: MediaTargetId | undefined): MountResult {
    if (!this.machine.disc) return { ok: false, message: this.noDiscMessage };
    const id = driveOf(target);
    if (id === 'b' && this.machine.driveCount < 2) {
      return { ok: false, message: 'Drive 1 is not fitted (change the drive count in the Drives pane)' };
    }
    // The shell remounting a disc after a browser-refresh restore names the
    // drive by its id: the restored machine is already running whatever was
    // on it, so the disc goes back in without a SHIFT+BREAK or a head move.
    const reattach = target === id && this.machine.refreshResumed;
    try {
      // The file's name gives the sides (.dsd and .adl are always two); HFE and
      // SCP are decoded track by track, whatever the file is called.
      const disc = parseAcornDisc(data, filename, this.discFs);
      const refusal = this.refuseDisc(disc, filename);
      if (refusal !== null) return { ok: false, message: refusal };
      if (reattach) this.disks.reattach(id, disc.image, filename);
      else this.disks.insert(id, disc.image, filename);
    } catch (err) {
      return { ok: false, message: `Disk error: ${(err as Error).message}` };
    }
    const boot = id === 'a' && !reattach;
    if (boot) this.machine.bootWithShift();
    return {
      ok: true,
      target: id,
      message: `Drive ${id === 'a' ? 0 : 1} loaded: ${filename}${boot ? ' (SHIFT+BREAK)' : ''}`,
    };
  }

  private async mountSnapshot(data: Uint8Array, filename: string): Promise<MountResult> {
    const r = await this.snapshots.apply(data, filename);
    if (r.needsReplay) return { ok: true, replay: true, message: r.message };
    // A state carries its own media: the panes re-read them.
    return r.ok
      ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
      : { ok: false, message: r.message };
  }
}
