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

/**
 * CoCo media routing: `.cas` and `.wav` cassettes go on the deck, for the
 * ROM's own CLOAD or CLOADM to read (it starts the motor itself); `.ccc` and
 * `.rom` Program Paks go in the cartridge port (a power cycle, then the pak
 * starts itself); and a plain-text BASIC listing is typed at the keyboard,
 * the way a person would.
 */
export class CocoMediaService implements MediaService {
  constructor(
    private readonly machine: CocoMachine,
    private readonly tape: DeckTapeService,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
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

  async mount(data: Uint8Array, filename: string, _target?: MediaTargetId): Promise<MountResult> {
    const name = filename.replace(/^.*[\\/]/, '');
    const ext = name.toLowerCase().split('.').pop() ?? '';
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
      return r.ok ? { ok: true, target: 'snapshot', message: r.message } : { ok: false, message: r.message };
    }
    if (ext === 'ccc' || ext === 'rom') {
      if (!this.machine.insertCartridge(data, name)) {
        return { ok: false, message: `${name} is ${data.length} bytes; a CoCo Program Pak is up to 16K` };
      }
      return { ok: true, target: 'cartridge', message: `Cartridge: ${name}` };
    }
    if (ext !== 'txt' && ext !== 'bas') {
      return { ok: false, message: 'The CoCo loads .cas/.wav cassettes, .ccc/.rom cartridges, .cocostate snapshots and .txt/.bas BASIC listings (disks are not supported yet)' };
    }
    const keys = this.machine.typeText(new TextDecoder('latin1').decode(data));
    if (keys === 0) return { ok: false, message: `${filename} has nothing the keyboard can type` };
    return { ok: true, target: 'paste', message: `Typing ${filename} (${keys} keys)` };
  }
}
