import type { MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import { AcornMediaService } from '@/machines/shared/acorn/media-service.ts';
import type { AcornDisc } from '@/media/floppy/acorn-disc.ts';
import type { BbcMachine } from '../bbc-machine.ts';

/** BBC media routing: DFS discs — raw dumps (.ssd/.dsd/.img) and HFE / SCP
 *  bitstream and flux images — and cassettes. */
export class BbcMediaService extends AcornMediaService<BbcMachine> {
  protected readonly tapeHint = '*TAPE then CHAIN""';
  /** The Master has the ADFS too, for double-density discs. */
  protected get discExt(): RegExp {
    return this.machine.memory.master
      ? /\.(?:ssd|dsd|adf|adl|ads|adm|img|dsk|hfe|scp)$/i
      : /\.(?:ssd|dsd|img|hfe|scp)$/i;
  }
  protected readonly discFs = 'dfs';
  protected readonly noDiscMessage = 'Fit a disc interface in the Hardware pane to use discs';

  accepts(): MediaTypeDescriptor[] {
    const adfs = this.machine.memory.master ? ['.adf', '.adl', '.ads', '.adm', '.dsk'] : [];
    return [
      { ext: '.ssd', target: 'a' },
      { ext: '.dsd', target: 'a' },
      ...adfs.map((ext): MediaTypeDescriptor => ({ ext, target: 'a' })),
      { ext: '.img', target: 'a' },
      { ext: '.hfe', target: 'a' },
      { ext: '.scp', target: 'a' },
      { ext: '.uef', target: 'tape' },
      { ext: '.csw', target: 'tape' },
      { ext: '.wav', target: 'tape' },
      { ext: this.snapshotExt, target: 'snapshot' },
    ];
  }

  /** The DFS (on either controller) reads single-density discs only: a disc
   *  with no FM track at all — an ADFS or other double-density disc — would
   *  just give "Disc fault" at every access. The Master reads both. */
  protected refuseDisc({ image }: AcornDisc, filename: string): string | null {
    if (this.machine.memory.master) return null;
    const readable = image.tracks.some(row => row.some(t => t && t.sectors.length > 0 && t.encoding !== 'mfm'));
    return readable ? null
      : `${filename} is a double-density disc; the BBC's DFS reads single-density (FM) discs`;
  }

  protected mountOther(): MountResult {
    const adfs = this.machine.memory.master ? '/.adf/.adl' : '';
    return { ok: false, message: `BBC accepts .ssd/.dsd${adfs}/.img/.hfe/.scp disk images, .uef/.csw/.wav tapes and .bbcstate snapshots` };
  }
}
