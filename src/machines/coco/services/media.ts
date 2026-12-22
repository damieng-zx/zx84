import type {
  MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import { COCO_STATE } from '../snapshots/coco-state.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';
import { wavToPulseBlocks } from '@/media/tape/wav.ts';
import { cocoLoadCommand, cocoNameBlock, parseCocoCas, splitCocoCas } from '@/media/tape/coco-cas.ts';
import type { CocoMachine } from '../coco-machine.ts';
import { parseCocoDisk, type CocoDiskService } from './disks.ts';

/** Disk images, while the controller is in: JVC (`.dsk`, `.os9`), VDK and
 *  DMK (a `.dsk` may be either JVC or DMK; disks.ts tells them apart). */
const DISK_EXTENSIONS = ['.dsk', '.os9', '.vdk', '.dmk'] as const;
const DISK_PATTERN = /\.(?:dsk|os9|vdk|dmk)$/i;

/**
 * CoCo media routing: `.cas` and `.wav` cassettes go on the deck, for the
 * ROM's own CLOAD or CLOADM to read (it starts the motor itself); `.ccc` and
 * `.rom` Program Paks go in the cartridge port (a power cycle, then the pak
 * starts itself); disk images go in a drive while the disk controller is
 * fitted; and a plain-text BASIC listing is typed at the keyboard, the way a
 * person would.
 */
export class CocoMediaService implements MediaService {
  constructor(
    private readonly machine: CocoMachine,
    private readonly tape: DeckTapeService,
    private readonly snapshots: NativeSnapshotService,
    private readonly disks: CocoDiskService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    const disks: MediaTypeDescriptor[] = this.disks.drives.length > 0
      ? DISK_EXTENSIONS.map((ext) => ({ ext, target: 'a' }))
      : [];
    return [
      ...disks,
      // The tape extensions must agree with the descriptor's tapeExtensions.
      { ext: '.cas', target: 'tape' },
      { ext: '.wav', target: 'tape' },
      { ext: '.ccc', target: 'cartridge' },
      { ext: '.rom', target: 'cartridge' },
      { ext: COCO_STATE.ext, target: 'snapshot' },
      { ext: '.txt', target: 'paste' },
      { ext: '.bas', target: 'paste' },
    ];
  }

  /** The drive a mount names: 'a'-'d', or 'unit:N'; drive 0 otherwise. */
  private driveFor(target?: MediaTargetId): string {
    if (target && /^[a-d]$/.test(target)) return target;
    const unit = /^unit:([0-3])$/.exec(target ?? '');
    return unit ? 'abcd'[Number(unit[1])] : 'a';
  }

  async mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    const name = filename.replace(/^.*[\\/]/, '');
    const ext = name.toLowerCase().split('.').pop() ?? '';
    if (DISK_PATTERN.test(name)) {
      if (this.disks.drives.length === 0) {
        return { ok: false, message: 'Fit the disk controller in the Peripherals pane to use disk images' };
      }
      const id = this.driveFor(target);
      const parsed = parseCocoDisk(data);
      if (typeof parsed === 'string') return { ok: false, message: `${name}: ${parsed}` };
      try {
        this.disks.insert(id, parsed.image, name);
      } catch (e) {
        return { ok: false, message: `Disk error: ${(e as Error).message}` };
      }
      if (parsed.writeProtected) this.disks.setWriteProtect(id, true);
      return { ok: true, target: id, message: `Drive ${'abcd'.indexOf(id)}: ${name} — type DIR${id === 'a' ? '' : ` ${'abcd'.indexOf(id)}`}` };
    }
    if (ext === 'cas' || ext === 'wav') {
      let blocks: TapeBlock[];
      try {
        blocks = ext === 'wav' ? wavToPulseBlocks(data) : parseCocoCas(data);
      } catch (e) {
        return { ok: false, message: `Error: ${(e as Error).message}` };
      }
      if (blocks.length === 0) return { ok: false, message: `${name} is empty` };
      this.tape.mountBlocks(blocks, name);
      const first = ext === 'cas' ? splitCocoCas(data).map(cocoNameBlock).find((f) => f !== null) : undefined;
      const hint = first ? ` — type ${cocoLoadCommand(first)}` : '';
      return { ok: true, target: 'tape', message: `Tape loaded: ${name}${hint}` };
    }
    if (`.${ext}` === COCO_STATE.ext) {
      const r = await this.snapshots.apply(data, name);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      // A state carries its own disks: the panes re-read them.
      return r.ok
        ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
        : { ok: false, message: r.message };
    }
    if (ext === 'ccc' || ext === 'rom') {
      if (this.machine.fdcPresent) {
        return { ok: false, message: 'The disk controller fills the cartridge port: take it out in the Peripherals pane first' };
      }
      if (!this.machine.insertCartridge(data, name)) {
        return { ok: false, message: `${name} is ${data.length} bytes; a CoCo Program Pak is up to 16K` };
      }
      return { ok: true, target: 'cartridge', message: `Cartridge: ${name}` };
    }
    if (ext !== 'txt' && ext !== 'bas') {
      return { ok: false, message: 'The CoCo loads .cas/.wav cassettes, .ccc/.rom cartridges, .dsk/.os9/.vdk/.dmk disks (with the disk controller fitted), .cocostate snapshots and .txt/.bas BASIC listings' };
    }
    const keys = this.machine.typeText(new TextDecoder('latin1').decode(data));
    if (keys === 0) return { ok: false, message: `${filename} has nothing the keyboard can type` };
    return { ok: true, target: 'paste', message: `Typing ${filename} (${keys} keys)` };
  }
}
