import type { DiskService, DriveMedia, MediaService, MountResult } from '@/machines/machine.ts';
import { baseName } from '@/machines/shared/disk-save.ts';
import { gunzip } from '@/utils/compress.ts';
import { SAM_SDF_BYTES } from '@/media/floppy/sam-sdf.ts';
import { MAX_SAM_RAW_BYTES, parseSamDisk, saveSamDisk } from '@/media/floppy/sam-disk.ts';
import type { SamCoupeMachine } from '../sam-coupe.ts';

const IDS = ['a', 'b'] as const;
function unit(id: string): number {
  switch (id) {
    case 'a': case 'unit:0': case '1': return 0;
    case 'b': case 'unit:1': case '2': return 1;
    default: throw new Error('Unknown SAM drive ' + id);
  }
}

export class SamDisks implements DiskService, MediaService {
  private readonly names = ['', ''];
  constructor(private readonly m: SamCoupeMachine) {}

  get drives() {
    return this.m.drives.map((drive, i) => ({
      id: IDS[i], label: String(i + 1), loaded: !!drive.image, dirty: drive.dirty,
      mediaName: drive.image ? this.names[i] : '', motorOn: drive.motorOn, writeProtected: drive.writeProtected,
    }));
  }

  accepts() {
    return ['.mgt', '.dsk', '.sad', '.sdf', '.td0'].map(ext => ({ ext, target: 'a' }));
  }

  async mount(data: Uint8Array, name: string, target = 'a'): Promise<MountResult> {
    try {
      const i = unit(target);
      if (data[0] === 0x1f && data[1] === 0x8b) {
        data = await gunzip(data, /\.sdf$/i.test(name) ? SAM_SDF_BYTES : MAX_SAM_RAW_BYTES);
      }
      this.insert(IDS[i], data, name);
      return { ok: true, target: IDS[i], bootOnOpen: i === 0, message: `Drive ${i + 1}: ${name}` };
    } catch (error) {
      return { ok: false, message: 'Disk error: ' + (error as Error).message };
    }
  }

  insert(id: string, media: DriveMedia, name: string, dirty = false): void {
    const i = unit(id);
    if (!this.m.drives[i]) throw new Error('SAM drive ' + (i + 1) + ' is not fitted');
    const image = media instanceof Uint8Array ? parseSamDisk(media, name) : media;
    if (i === 0) this.m.keyboard.cancelDiskBoot();
    this.m.drives[i].mount(image, dirty);
    this.names[i] = name;
  }

  eject(id: string): void {
    const i = unit(id);
    if (i === 0) this.m.keyboard.cancelDiskBoot();
    this.m.drives[i]?.mount(null);
    this.names[i] = '';
  }

  image(id: string) { return this.m.drives[unit(id)]?.image ?? null; }

  save(id: string) {
    const i = unit(id);
    const image = this.m.drives[i]?.image;
    return image ? saveSamDisk(image, baseName(this.names[i], 'sam-drive-' + (i + 1))) : null;
  }

  setWriteProtect(id: string, on: boolean): void {
    const drive = this.m.drives[unit(id)];
    if (drive) drive.writeProtected = on;
  }
}
