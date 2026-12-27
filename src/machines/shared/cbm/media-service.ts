/**
 * CbmMediaService — what a dropped file means on a Commodore.
 *
 *  - `.tap`  a Datasette recording, played through the tape port (type LOAD).
 *  - `.prg`  a program file: put in memory as LOAD leaves it and RUN.
 *  - `.t64`  a tape archive: its first program, likewise.
 *  - `.d64` / `.g64`  a 1541 disk, put in a drive (device 8 first), which a
 *    1571 reads too; `.d71` a 1571's double-sided one, `.d81` a 1581's.
 *  - cartridges and a zx84 snapshot, each machine's own.
 *
 * `.prg` and `.t64` are files rather than recordings, so they go straight into
 * memory (BASIC's pointers set) instead of through the tape port. They are also
 * put on the Datasette as a KERNAL recording of their programs, rewound with
 * PLAY up, so the Tape pane names them and a later LOAD finds them again.
 */

import type {
  MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { isC64Tap } from '@/media/tape/c64-tap.ts';
import { isT64, parsePrg, parseT64, type C64Program } from '@/media/tape/t64.ts';
import type { CbmDiskService } from './disk-service.ts';
import { CBM_DISK_PATTERN, CBM_DISK_TYPES, mountCbmDisk } from './drive-services.ts';
import type { CbmSerialBus } from './serial-bus.ts';
import type { CbmTapeService } from './tape-service.ts';

export interface CbmMediaMachine {
  readonly iec: CbmSerialBus;
  readonly refreshResumed: boolean;
  injectProgram(prog: C64Program, run: boolean): void;
}

/** What `CbmMediaService` is told of the machine it serves. */
export interface CbmMediaFormats {
  /** The machine's snapshot extension. */
  readonly stateExt: string;
  readonly cartridgeExts: readonly string[];
  /** The answer to a file it does not know: what it does load. */
  readonly loads: string;
}

function failed(message: string): MountResult { return { ok: false, message }; }
function errorText(e: unknown): string { return e instanceof Error ? e.message : String(e); }

export abstract class CbmMediaService<M extends CbmMediaMachine> implements MediaService {
  protected constructor(
    protected readonly m: M,
    private readonly tape: CbmTapeService,
    private readonly disks: CbmDiskService,
    private readonly snapshots: NativeSnapshotService,
    private readonly formats: CbmMediaFormats,
  ) {}

  /** Mount a cartridge image and start over with it. */
  protected abstract mountCartridge(data: Uint8Array, name: string): MountResult;

  /** By its name, and for a `.prg` perhaps its contents, it is a cartridge. */
  protected isCartridge(name: string, _data: Uint8Array): boolean {
    const lower = name.toLowerCase();
    return this.formats.cartridgeExts.some(ext => lower.endsWith(ext));
  }

  /** Make the machine fit to run `prog`, and say what changed (or ''). */
  protected fitFor(_prog: C64Program): string { return ''; }

  accepts(): MediaTypeDescriptor[] {
    return [
      { ext: '.tap', target: 'tape' },
      // Programs go into memory and also onto the cassette (as a recording of
      // them), so the Tape pane names them and LOAD finds them.
      { ext: '.t64', target: 'tape' },
      { ext: '.prg', target: 'tape' },
      ...CBM_DISK_TYPES,
      ...this.formats.cartridgeExts.map((ext): MediaTypeDescriptor => ({ ext, target: 'cartridge' })),
      { ext: this.formats.stateExt, target: 'snapshot' },
    ];
  }

  async mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    const name = filename.replace(/^.*[\\/]/, '');
    if (/\.tap$/i.test(name)) return this.mountTape(data, name);
    // Before `.prg`, which a VIC-20 cartridge may be.
    if (this.isCartridge(name, data)) return this.mountCartridge(data, name);
    if (/\.t64$/i.test(name)) return this.mountArchivedProgram(data, name);
    if (/\.prg$/i.test(name)) {
      let prog: C64Program;
      try {
        prog = parsePrg(data, name.replace(/\.prg$/i, ''));
      } catch (e) {
        return failed(errorText(e));
      }
      return this.run(prog, name, data, name);
    }
    if (CBM_DISK_PATTERN.test(name)) {
      return mountCbmDisk(this.m.iec, this.disks, data, name, target, this.m.refreshResumed);
    }
    if (name.toLowerCase().endsWith(this.formats.stateExt)) {
      const r = await this.snapshots.apply(data, name);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      // A state carries its own disks and cartridge: the panes re-read them.
      return r.ok
        ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
        : failed(r.message);
    }
    return failed(this.formats.loads);
  }

  private mountTape(data: Uint8Array, name: string): MountResult {
    // .tap is also the ZX Spectrum's (unrelated) format.
    if (!isC64Tap(data)) return failed('Not a Commodore tape — .tap is also a ZX Spectrum format');
    try {
      if (!this.tape.mount(data, name)) return failed(`${name} has no pulses on it`);
    } catch (e) {
      return failed(errorText(e));
    }
    const first = this.tape.files[0];
    const hint = first ? `LOAD "${first.name}"` : 'LOAD';
    return { ok: true, target: 'tape', message: `Tape: ${name} — type ${hint} (or SHIFT+RUN/STOP)` };
  }

  private mountArchivedProgram(data: Uint8Array, name: string): MountResult {
    if (!isT64(data)) return failed(`${name} is not a T64 tape archive`);
    const programs = parseT64(data);
    const prog = programs.find(p => p.data.length > 0);
    if (!prog) return failed(`${name} has no programs in it`);
    const more = programs.length > 1 ? ` (first of ${programs.length})` : '';
    return this.run(prog, `"${prog.name || name}"${more}`, data, name);
  }

  /** Run `prog`, then put the file it came from on the tape (a reset leaves
   *  the deck alone). */
  private run(prog: C64Program, label: string, file: Uint8Array, name: string): MountResult {
    const fitted = this.fitFor(prog);
    this.m.injectProgram(prog, true);
    try {
      this.tape.mount(file, name);
    } catch { /* the program still runs; there is just no tape to show */ }
    return { ok: true, target: 'tape', message: `Loaded ${label}${fitted}` };
  }
}
