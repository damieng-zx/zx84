import type {
  MediaService, MediaTargetId, MediaTypeDescriptor, MountResult,
} from '@/machines/machine.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';
import { wavToPulseBlocks } from '@/media/tape/wav.ts';
import { COCO_BLOCK_NAME, cocoLoadCommand, cocoNameBlock, parseCocoCas, splitCocoCas } from '@/media/tape/coco-cas.ts';
import { restoreDragonLeaders } from '@/media/tape/dragon-cas.ts';
import { parseCocoDisk } from '@/machines/shared/sam/disks.ts';
import { dragonPClear } from '../tape-loader.ts';
import type { DragonMachine } from '../dragon-machine.ts';
import { dragonCartridgeRom, dragonRomModel } from '../memory.ts';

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
      ...this.snapshots.formats().map(({ ext }) => ({ ext, target: 'snapshot' as const })),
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
      // A sync pattern in a custom payload can look like a name header.
      // Keep the raw bytes but never stop the tape for a bad checksum.
      const records = ext === 'cas' ? splitCocoCas(data) : [];
      const playable = records.filter(b => b.type !== COCO_BLOCK_NAME || b.checksumOk);
      let blocks: TapeBlock[];
      try {
        blocks = ext === 'wav' ? wavToPulseBlocks(data)
          : parseCocoCas(data, playable);
      } catch (e) {
        return { ok: false, message: `Error: ${(e as Error).message}` };
      }
      if (blocks.length === 0) return { ok: false, message: `${name} is empty` };
      this.tape.mountBlocks(blocks, name);
      const first = playable.map(cocoNameBlock).find(f => f !== null);
      const pages = dragonPClear(records, this.machine.model === 'dragon64' && this.machine.sam.ty);
      let setup = '';
      if (pages !== null) {
        setup = this.machine.prepareGraphicsPages(pages)
          ? ` — typing PCLEAR ${pages}, wait for OK`
          : ` — recommended PCLEAR ${pages} before loading (clears variables)`;
      }
      const hint = first ? ` — type ${cocoLoadCommand(first)}${first.fileType === 2 ? " if BASIC returns to OK" : ""}` : '';
      return { ok: true, target: 'tape', message: `Tape loaded: ${name}${setup}${hint}` };
    }
    if (this.snapshots.formats().some(f => f.ext === '.' + ext)) {
      const r = await this.snapshots.apply(data, name);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      // A state carries its own disks and tape: the panes re-read them.
      return r.ok
        ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
        : { ok: false, message: r.message };
    }
    if (ext === 'dgn' || ext === 'rom') {
      if (target === 'rom' || (target !== 'cartridge' && dragonRomModel(data))) {
        if (data.length !== this.machine.memory.rom.length) return { ok: false, message: this.machine.romSizeError };
        if (this.machine.host?.roms) await this.machine.services.roms.setSystemRom(data, name);
        else {
          this.machine.loadROM(data);
          this.machine.reset();
        }
        return { ok: true, target: 'rom', message: `${this.machine.name} BASIC loaded` };
      }
      // DragonDOS-compatible cartridges have a DK signature and a short
      // branch to the initialisation routine. DeltaDOS uses different I/O.
      if (ext === 'dgn') {
        const rom = dragonCartridgeRom(data, name);
        if (rom.length === 8192 && rom[0] === 0x44 && rom[1] === 0x4B && rom[2] === 0x20) {
          if (!this.machine.fdcPresent) return { ok: false, message: 'Fit DragonDOS before loading this disk controller ROM' };
          this.machine.replaceDiskRom(rom, name);
          return { ok: true, target: 'cartridge', message: `Disk ROM: ${name} — remove DragonDOS to restore the default` };
        }
      }
      if (this.machine.fdcPresent) return { ok: false, message: 'Remove DragonDOS in the Peripherals pane first' };
      if (!this.machine.insertCartridge(data, name)) {
        return { ok: false, message: 'Dragon cartridges must be 1 to 16384 bytes' };
      }
      return { ok: true, target: 'cartridge', message: `Cartridge: ${name}` };
    }
    if (ext !== 'txt' && ext !== 'bas') return { ok: false, message: `Unsupported ${this.machine.name} file` };
    const keys = this.machine.typeText(new TextDecoder('latin1').decode(data));
    if (keys === 0) return { ok: false, message: `${filename} has nothing the keyboard can type` };
    return { ok: true, target: 'paste', message: `Typing ${filename} (${keys} keys)` };
  }
}
