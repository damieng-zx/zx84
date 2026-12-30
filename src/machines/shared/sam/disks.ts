import { baseName } from '@/machines/shared/disk-save.ts';
import { WdDiskService, type WdDiskController, type WdDiskHost } from '@/machines/shared/wd-disk-service.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { serializeDSK } from '@/media/floppy/dsk.ts';
import { serializeHFE } from '@/media/floppy/hfe.ts';
import { parseDmk } from '@/media/floppy/dmk.ts';
import { detectCocoDisk, jvcLayout, parseJvc, parseVdk, serializeJvc, serializeVdk } from '@/media/floppy/coco-disk.ts';

export interface ParsedCocoDisk { image: DskImage; writeProtected: boolean }

/** Parse a JVC, VDK or DMK image, or say why not. */
export function parseCocoDisk(data: Uint8Array): ParsedCocoDisk | string {
  switch (detectCocoDisk(data)) {
    case 'dmk': return parseDmk(data) ?? 'its DMK header is damaged';
    case 'vdk': {
      const image = parseVdk(data);
      return typeof image === 'string' ? image : { image, writeProtected: !!(data[10] & 1) };
    }
    default: {
      const image = parseJvc(data);
      return typeof image === 'string' ? image : { image, writeProtected: false };
    }
  }
}

export class SamDiskService extends WdDiskService {
  constructor(
    m: WdDiskHost, controller: WdDiskController, labels: readonly string[],
    readonly blankDiskFormat: 'vdk' | 'jvc',
  ) { super(m, controller, labels); }

  /** VDK or JVC when every track has the same layout,
   *  HFE for an HFE disk; otherwise an extended DSK, which keeps each track. */
  save(id: string): { data: Uint8Array; name: string } | null {
    const img = this.image(id);
    if (!img) return null;
    const unit = SamDiskService.unitOf(id);
    const fallback = this.blankDiskFormat === 'vdk' ? `dragon-drive-${unit + 1}` : `coco-drive-${unit}`;
    const stem = baseName(this.names.get(unit) ?? '', fallback);
    const layout = jvcLayout(img);
    let out: { data: Uint8Array; name: string };
    if (img.bitstream) out = { data: serializeHFE(img), name: `${stem}.hfe` };
    else if (this.blankDiskFormat === 'vdk' && layout?.sectorsPerTrack === 18
        && layout.firstSector === 1 && layout.sizeCode === 1) {
      out = { data: serializeVdk(img, this.controller.fdc.writeProtect[unit]), name: `${stem}.vdk` };
    } else if (layout) out = { data: serializeJvc(img), name: `${stem}.dsk` };
    else out = { data: serializeDSK(img), name: `${stem}.edsk` };
    this.controller.fdc.clearDirty(unit);
    return out;
  }
}
