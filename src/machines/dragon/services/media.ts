import type {
  MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';
import { wavToPulseBlocks } from '@/media/tape/wav.ts';
import { cocoLoadCommand, cocoNameBlock, parseCocoCas, splitCocoCas } from '@/media/tape/coco-cas.ts';
import { restoreDragonLeaders } from '@/media/tape/dragon-cas.ts';
import { parseCocoDisk } from '@/machines/shared/sam/disks.ts';
import type { DragonMachine } from '../dragon-machine.ts';
import { isDragonRom } from '../memory.ts';

const DISK_TYPES = ['.vdk', '.dsk', '.dmk'];

export class DragonMedia implements MediaService {
  constructor(
    private readonly machine: DragonMachine,
    private readonly tape: DeckTapeService,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      ...(this.machine.fdcPresent ? DISK_TYPES.map(ext => ({ ext, target: 'a' })) : []),
      { ext: '.cas', target: 'tape' },
      { ext: '.wav', target: 'tape' },
      { ext: '.rom', target: 'cartridge' },
      { ext: '.dgn', target: 'cartridge' },
      { ext: '.dragonstate', target: 'snapshot' },
      { ext: '.txt', target: 'paste' },
      { ext: '.bas', target: 'paste' },
    ];
  }

  async mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    const name = filename.replace(/^.*[\\/]/, '');
    const ext = name.toLowerCase().split('.').pop() ?? '';
    if (DISK_TYPES.includes('.' + ext)) {
      if (!this.machine.fdcPresent) return { ok: false, message: 'Fit DragonDOS in the Peripherals pane first' };
      if (ext === 'vdk' && (data[0] !== 0x64 || data[1] !== 0x6B || data.length < 12)) {
        return { ok: false, message: 'Invalid VDK header' };
      }
      const drive = target?.match(/^unit:([0-3])$/);
      const id = drive ? 'abcd'[Number(drive[1])] : target && /^[a-d]$/.test(target) ? target : 'a';
      const parsed = parseCocoDisk(data);
      if (typeof parsed === 'string') return { ok: false, message: `${name}: ${parsed}` };
      const disks = this.machine.services.disks;
      try {
        disks.insert(id, parsed.image, name);
        if (parsed.writeProtected) disks.setWriteProtect(id, true);
      } catch (e) {
        return { ok: false, message: (e as Error).message };
      }
      const number = 'abcd'.indexOf(id) + 1;
      return { ok: true, target: id, message: `Drive ${number}: ${name} — type DIR ${number}` };
    }
    if (ext === 'cas' || ext === 'wav') {
      if (ext === 'cas') data = restoreDragonLeaders(data);
      let blocks: TapeBlock[];
      try {
        blocks = ext === 'wav' ? wavToPulseBlocks(data) : parseCocoCas(data);
      } catch (e) {
        return { ok: false, message: `Error: ${(e as Error).message}` };
      }
      if (blocks.length === 0) return { ok: false, message: `${name} is empty` };
      this.tape.mountBlocks(blocks, name);
      const first = ext === 'cas' ? splitCocoCas(data).map(cocoNameBlock).find((f) => f !== null) : undefined;
      const hint = first ? ` — type ${cocoLoadCommand(first)}${first.fileType === 2 ? " if BASIC returns to OK" : ""}` : '';
      return { ok: true, target: 'tape', message: `Tape loaded: ${name}${hint}` };
    }
    if (ext === 'dragonstate') {
      const r = await this.snapshots.apply(data, name);
      return r.ok ? { ok: true, target: 'snapshot', message: r.message } : { ok: false, message: r.message };
    }
    if (ext === 'dgn' || ext === 'rom') {
      if (target === 'rom' || (target !== 'cartridge' && isDragonRom(data))) {
        if (data.length !== 0x4000) return { ok: false, message: 'Expected a 16 KiB BASIC ROM' };
        if (this.machine.host?.roms) await this.machine.services.roms.setSystemRom(data, name);
        else {
          this.machine.loadROM(data);
          this.machine.reset();
        }
        return { ok: true, target: 'rom', message: 'Dragon 32 BASIC loaded' };
      }
      if (this.machine.fdcPresent) return { ok: false, message: 'Remove DragonDOS in the Peripherals pane first' };
      if (!this.machine.insertCartridge(data, name)) {
        return { ok: false, message: 'Dragon cartridges must be 1 to 16384 bytes' };
      }
      return { ok: true, target: 'cartridge', message: `Cartridge: ${name}` };
    }
    if (ext !== 'txt' && ext !== 'bas') return { ok: false, message: 'Unsupported Dragon 32 file' };
    const keys = this.machine.typeText(new TextDecoder('latin1').decode(data));
    if (keys === 0) return { ok: false, message: `${filename} has nothing the keyboard can type` };
    return { ok: true, target: 'paste', message: `Typing ${filename} (${keys} keys)` };
  }
}
