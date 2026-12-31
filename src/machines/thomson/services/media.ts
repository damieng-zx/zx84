import type { MediaService, MediaTargetId, MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import type { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import type { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';
import { k7Family, k7File, k7LoadCommand, parseK7, splitK7 } from '@/media/tape/thomson-k7.ts';
import { isMo5Rom } from '../mo5-memory.ts';
import { DISK_ROM_KEY, isDiskRom } from '../cd90-640.ts';
import { DISK_SETTING, DRIVE_LABELS } from '../meta.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';
import { isTo770Rom } from '../to770-memory.ts';
import { DISK_EXTENSIONS, driveUnit, parseThomsonDisk, type ThomsonDisks } from './disks.ts';
import { thomsonWav } from './tape.ts';

/** Cartridges, by the machine each extension is for. */
const CARTRIDGES: Readonly<Record<string, { model: 'mo5' | 'to770'; name: string }>> = {
  '.m5': { model: 'mo5', name: 'MO5' }, '.mo5': { model: 'mo5', name: 'MO5' },
  '.m7': { model: 'to770', name: 'TO7/70' },
};

/** The Thomsons take tapes, disks, cartridges, their own ROM, their snapshots, and
 *  listings to type in. */
export class ThomsonMedia implements MediaService {
  constructor(
    private readonly machine: ThomsonMachine,
    private readonly tape: DeckTapeService,
    private readonly disks: ThomsonDisks,
    private readonly snapshots: NativeSnapshotService,
  ) {}

  accepts(): MediaTypeDescriptor[] {
    return [
      ...(this.machine.disk.present ? DISK_EXTENSIONS.map((ext) => ({ ext, target: 'a' })) : []),
      { ext: '.k7', target: 'tape' },
      { ext: '.wav', target: 'tape' },
      { ext: '.rom', target: 'cartridge' },
      { ext: '.m5', target: 'cartridge' },
      { ext: '.mo5', target: 'cartridge' },
      { ext: '.m7', target: 'cartridge' },
      ...this.snapshots.formats().map(({ ext }) => ({ ext, target: 'snapshot' as const })),
      { ext: '.txt', target: 'paste' },
      { ext: '.bas', target: 'paste' },
    ];
  }

  async mount(data: Uint8Array, filename: string, target?: MediaTargetId): Promise<MountResult> {
    const m = this.machine;
    const name = filename.replace(/^.*[\\/]/, '');
    const ext = '.' + (name.toLowerCase().split('.').pop() ?? '');
    if (this.snapshots.formats().some((f) => f.ext === ext)) {
      const r = await this.snapshots.apply(data, name);
      if (r.needsReplay) return { ok: true, replay: true, message: r.message };
      // A state carries its cartridge: the ROM pane re-reads the slot.
      return r.ok
        ? { ok: true, target: 'snapshot', mediaChanged: true, message: r.message }
        : { ok: false, message: r.message };
    }
    if (isDiskRom(data)) return this.fitDiskRom(data, name);
    if (ext === '.rom' && target !== 'cartridge' && (target === 'rom' || this.isSystemRom(data, name))) {
      if (data.length !== m.memory.rom.length) return { ok: false, message: `${name}: ${m.romSizeError}` };
      if (m.host?.roms) await m.services.roms.setSystemRom(data, name);
      else { m.loadROM(data); m.reset(); }
      return { ok: true, target: 'rom', message: `${m.name} ROM: ${name}` };
    }
    const owner = isMo5Rom(data) ? 'MO5' : isTo770Rom(data) ? 'TO7/70' : m.name;
    if (owner !== m.name) {
      return { ok: false, message: `${name} is the ${owner}'s own ROM: load it in the ROM pane` };
    }
    const cartridge = CARTRIDGES[ext];
    if (cartridge || ext === '.rom') {
      if (cartridge && cartridge.model !== m.model) {
        const reason = `${name} is a cartridge for the ${cartridge.name}`;
        const changed = await m.host?.requestModel(cartridge.model, reason);
        return changed ? { ok: true, replay: true, message: reason } : { ok: false, message: reason };
      }
      if (!m.insertCartridge(data, name)) {
        return { ok: false, message: `${name}: a Thomson cartridge holds 1 to 65,536 bytes` };
      }
      return { ok: true, target: 'cartridge', message: `Cartridge: ${name}` };
    }
    if ((DISK_EXTENSIONS as readonly string[]).includes(ext)) return this.mountDisk(data, name, target ?? 'a');
    if (ext === '.k7' || ext === '.wav') return this.mountTape(data, name, ext === '.wav');
    if (ext === '.txt' || ext === '.bas') {
      const keys = m.typeText(new TextDecoder().decode(data));
      if (keys === 0) return { ok: false, message: `${name} has nothing the keyboard can type` };
      return { ok: true, target: 'paste', message: `Typing ${name} (${keys} keys)` };
    }
    return { ok: false, message: `The ${m.name} cannot load ${name} yet` };
  }

  /** The disk controller's ROM is kept from now on, and the drives plugged in. */
  private fitDiskRom(data: Uint8Array, name: string): MountResult {
    const m = this.machine;
    m.loadDiskRom(data);
    m.host?.persistMedia(DISK_ROM_KEY, data, name);
    m.host?.setFlagSetting?.(DISK_SETTING, true);
    m.setDiskInterface(true);
    return { ok: true, target: 'rom', message: `Disk drives fitted: ${name}` };
  }

  private mountDisk(data: Uint8Array, name: string, target: MediaTargetId): MountResult {
    const unit = Math.max(0, driveUnit(target));
    const id = 'ab'[unit];
    try {
      if (this.machine.disk.present) this.disks.insert(id, parseThomsonDisk(data, name), name);
      else this.disks.insert(id, data, name);
    } catch (e) {
      return { ok: false, message: `${name}: ${(e as Error).message}` };
    }
    return { ok: true, target: id, message: `${DRIVE_LABELS[unit]}: ${name} — Reset starts from the disk in drive 0` };
  }

  private async mountTape(data: Uint8Array, name: string, recording: boolean): Promise<MountResult> {
    const m = this.machine;
    const { family } = m.cassette;
    const found = recording ? null : k7Family(data);
    if (found && found !== family) {
      const other = found === 'mo' ? 'mo5' : 'to770';
      const reason = `${name} is a tape for the ${found === 'mo' ? 'MO5' : 'TO7/70'}`;
      const changed = await m.host?.requestModel(other, reason);
      return changed ? { ok: true, replay: true, message: reason } : { ok: false, message: reason };
    }
    let blocks: TapeBlock[];
    try {
      blocks = recording ? thomsonWav(m, data) : parseK7(data, family);
    } catch (e) {
      return { ok: false, message: `${name}: ${(e as Error).message}` };
    }
    if (blocks.length === 0) return { ok: false, message: `${name} is empty` };
    this.tape.mountBlocks(blocks, name);
    const first = recording ? undefined : splitK7(data, family).map(k7File).find((f) => f !== null);
    const hint = first && first.type !== 1 ? ` — type ${k7LoadCommand(first)}` : '';
    return { ok: true, target: 'tape', message: `Tape loaded: ${name}${hint}` };
  }

  /** Whether a file is the machine's own .rom and not a cartridge. The MO5's are
   *  both 16K, but the last word of its system ROM is the reset vector, in the monitor
   *  at F000 up, where no cartridge reaches. */
  isSystemRom(data: Uint8Array, name: string): boolean {
    return /\.rom$/i.test(name) && data.length === this.machine.memory.rom.length && data[data.length - 2] >= 0xF0;
  }
}
