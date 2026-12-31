import type {
  ArchiveFile, MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import {
  isTiDump, isTiRpk, parseTiDumps, parseTiRpk, TI_DUMP_EXTS, tiOnlyCartridge, tiPart, tiSiblings, type TiCartridge, type TiDump,
} from '@/media/cartridge/ti-cartridge.ts';
import { tiDiskFiles } from '@/media/floppy/ti-disk.ts';
import { unzip } from '@/media/zip.ts';
import { packTiCartridge } from '../cartridge.ts';
import { LOAD_PROGRAM } from '../disk-autostart.ts';
import { diskCartridge, identifyDiskCartridge, type DiskCartridgeId } from '../disk-cartridges.ts';
import type { Ti99Machine } from '../ti99-machine.ts';
import { readTi99Disk, TI99_DRIVE_LABELS, type Ti99DiskService } from './disks.ts';
import type { Ti99TapeService } from './tape.ts';

const DISK_EXTENSIONS = ['.dsk', '.hfe', '.scp'] as const;
const DISK_PATTERN = /\.(?:dsk|hfe|scp)$/i;

/**
 * What a dropped file means on a TI-99/4A: a cartridge, whole or in parts, a
 * disk, a recording of a cassette, or a snapshot.
 *
 * Many sets have each chip of a cartridge in a file or a zip of its own, so the
 * files of the one that is in are kept, and the next of the same cartridge joins
 * them.
 */
export class Ti99MediaService implements MediaService {
  /** The files the cartridge that is in came from. */
  private parts: readonly TiDump[] = [];
  /** The name that cartridge went in under. The ROM pane and a snapshot can
   *  change the cartridge without coming through here. */
  private partsOf = '';
  /** The archive last offered whole, for the rest of a cartridge when the user
   *  picks one file of it. */
  private archive: readonly ArchiveFile[] = [];

  constructor(
    private readonly machine: Ti99Machine,
    private readonly tape: Ti99TapeService,
    private readonly disks: Ti99DiskService,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      ...['.rpk', ...TI_DUMP_EXTS].map((ext): MediaTypeDescriptor => ({ ext, target: 'cartridge' })),
      ...DISK_EXTENSIONS.map((ext): MediaTypeDescriptor => ({ ext, target: 'a' })),
      { ext: '.wav', target: 'tape' },
      ...this.snapshots.formats().map(({ ext }): MediaTypeDescriptor => ({ ext, target: 'snapshot' })),
    ];
  }

  async mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    if (DISK_PATTERN.test(filename)) return this.mountDisk(data, filename, target);
    if (/\.ti99state$/i.test(filename)) {
      const r = await this.snapshots.apply(data, filename);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      return r.ok
        ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
        : { ok: false, message: r.message };
    }
    if (/\.wav$/i.test(filename)) {
      return this.tape.mountWav(data, filename)
        ? { ok: true, target: 'tape', message: `Tape loaded: ${filename}. Press Play when the console asks for it` }
        : { ok: false, message: 'Not a readable WAVE recording' };
    }
    if (/\.rpk$/i.test(filename)) {
      try {
        return this.insert(parseTiRpk(await unzip(data, [''])), filename);
      } catch (e) {
        return { ok: false, message: `${filename}: ${(e as Error).message}` };
      }
    }
    if (!isTiDump(filename)) {
      return { ok: false, message: 'The TI-99/4A loads cartridges (.rpk, .bin, .c, .d, .g, or a zip of them), .dsk, .hfe and .scp disks, .wav cassette recordings and .ti99state snapshots' };
    }
    const file = { name: filename, data };
    return this.mountDumps(this.archive.some(f => f.name === filename) ? tiSiblings(this.archive, filename) : [file], filename);
  }

  /** Put a disk in the drive named, or DSK1. The controller is fitted for it if it
   *  was not, which starts the machine again with its ROM. */
  private async mountDisk(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    const { machine: m, disks } = this;
    const disk = readTi99Disk(data);
    if (typeof disk === 'string') return { ok: false, message: `${filename}: ${disk}` };
    if (!m.fdcPresent) {
      if (m.disk.fitted) return { ok: false, message: 'The disk controller has no ROM: load one in the ROM pane' };
      m.host?.setFlagSetting?.('ti99-disk', true);
      return await m.host?.requestModel(m.model, 'its disk controller')
        ? { ok: true, replay: true, message: 'Disk controller fitted' }
        : { ok: false, message: 'Fit the disk controller in the Peripherals pane to use disks' };
    }
    const id = /^[a-c]$/.test(target ?? '') ? target! : 'abc'[Number(/^unit:([0-2])$/.exec(target ?? '')?.[1] ?? 0)];
    try {
      disks.insert(id, disk, filename);
    } catch (e) {
      return { ok: false, message: `Disk error: ${(e as Error).message}` };
    }
    const message = `Disk in ${TI99_DRIVE_LABELS['abc'.indexOf(id)]}: ${filename}`;
    // Extended BASIC runs LOAD from DSK1, and PLATO finds its lessons there. The
    // others have to be told what to load. When the cartridge is still being
    // fetched, the shell waits for it.
    const { cartridge } = m.memory;
    const wanted = diskCartridge(m.defaultCartridge)?.id;
    const inside = cartridge.fitted ? identifyDiskCartridge(cartridge.grom)?.cartridge.id : wanted;
    if (id !== 'a') return { ok: true, target: id, message };
    const hasLoad = tiDiskFiles(disk).includes(LOAD_PROGRAM);
    const starts = (cart: DiskCartridgeId | undefined): boolean => cart === 'plato' || (cart === 'extended-basic' && hasLoad);
    return {
      ok: true, target: id, bootOnOpen: starts(inside),
      // A cartridge of the user's is in, which this disk may or may not be for.
      bootsWithDefaultCartridge: inside !== wanted && starts(wanted),
      message: inside === 'extended-basic' && !hasLoad ? `${message}. It has no LOAD program to start by itself` : message,
    };
  }

  async mountArchive(files: readonly ArchiveFile[], archiveName: string): Promise<MountResult | null> {
    this.archive = [];
    if (isTiRpk(files)) {
      try {
        return this.insert(parseTiRpk(files), archiveName);
      } catch (e) {
        return { ok: false, message: `${archiveName}: ${(e as Error).message}` };
      }
    }
    const dumps = files.filter(f => isTiDump(f.name));
    if (dumps.length === 0) return null;
    const only = tiOnlyCartridge(dumps);
    if (only) return this.mountDumps(only, only[0].name);
    // More than one cartridge: the user picks.
    this.archive = dumps;
    return null;
  }

  private mountDumps(dumps: readonly TiDump[], filename: string): MountResult {
    const { of } = tiPart(filename);
    const replaces = (old: TiDump): boolean => dumps.some(d =>
      d.name === old.name || (of > 1 && tiPart(d.name).part === tiPart(old.name).part));
    const { fitted, name } = this.machine.memory.cartridge;
    const earlier = fitted && name === this.partsOf ? this.parts.filter(p => !replaces(p)) : [];
    const all = tiSiblings([...earlier, ...dumps], filename);
    let cartridge: TiCartridge;
    try {
      cartridge = parseTiDumps(all);
    } catch (e) {
      return { ok: false, message: `${filename}: ${(e as Error).message}` };
    }
    const result = this.insert(cartridge, filename);
    this.parts = all;
    this.partsOf = tiPart(filename).title;
    return result;
  }

  private insert(cartridge: TiCartridge, filename: string): MountResult {
    this.parts = [];
    const name = tiPart(filename).title;
    this.machine.insertCartridge(cartridge, name);
    return {
      ok: true,
      target: 'cartridge',
      cartridge: { data: packTiCartridge(cartridge), name },
      message: `Cartridge: ${name}${cartridge.note === '' ? '' : ` — ${cartridge.note}`}`,
    };
  }
}
