import type { MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import { AcornMediaService } from '@/machines/shared/acorn/media-service.ts';
import type { AcornDisc, AcornFilingSystem } from '@/media/floppy/acorn-disc.ts';
import type { BbcMachine } from '../bbc-machine.ts';

/** BBC media routing: DFS discs — raw dumps (.ssd/.dsd/.img) and HFE / SCP
 *  bitstream and flux images — and cassettes. */
export class BbcMediaService extends AcornMediaService<BbcMachine> {
  protected readonly tapeHint = '*TAPE then CHAIN""';
  /** The Master has the ADFS too, for double-density discs; the Compact has that
   *  alone (a DFS disc is still known for what it is, to say so). */
  protected get discExt(): RegExp {
    return this.machine.memory.master
      ? /\.(?:ssd|dsd|adf|adl|ads|adm|img|dsk|hfe|scp)$/i
      : /\.(?:ssd|dsd|img|hfe|scp)$/i;
  }
  protected get discFs(): AcornFilingSystem { return this.machine.compact ? 'adfs' : 'dfs'; }
  protected readonly noDiscMessage = 'Fit a disc interface in the Hardware pane to use discs';

  accepts(): MediaTypeDescriptor[] {
    const { compact, memory } = this.machine;
    const discs = compact ? [] : ['.ssd', '.dsd'];
    if (memory.master) discs.push('.adf', '.adl', '.ads', '.adm', '.dsk');
    discs.push('.img', '.hfe', '.scp');
    const tapes = compact ? [] : ['.uef', '.csw', '.wav'];
    return [
      ...discs.map((ext): MediaTypeDescriptor => ({ ext, target: 'a' })),
      ...tapes.map((ext): MediaTypeDescriptor => ({ ext, target: 'tape' })),
      { ext: this.snapshotExt, target: 'snapshot' },
    ];
  }

  /** The DFS (on either controller) reads single-density discs only: a disc
   *  with no FM track at all — an ADFS or other double-density disc — would
   *  just give "Disc fault" at every access. The Master reads both; the Compact
   *  has no DFS, and its ADFS reads double density only. */
  protected refuseDisc({ image, fs }: AcornDisc, filename: string): string | null {
    if (this.machine.compact) {
      return fs === 'dfs' ? `${filename} is a DFS disc; the Master Compact has the ADFS only` : null;
    }
    if (this.machine.memory.master) return null;
    const readable = image.tracks.some(row => row.some(t => t && t.sectors.length > 0 && t.encoding !== 'mfm'));
    return readable ? null
      : `${filename} is a double-density disc; the BBC's DFS reads single-density (FM) discs`;
  }

  protected mountOther(): MountResult {
    if (this.machine.compact) {
      return { ok: false, message: 'The Master Compact accepts .adf/.adl/.ads/.adm/.img/.dsk/.hfe/.scp disk images and .bbcstate snapshots' };
    }
    const adfs = this.machine.memory.master ? '/.adf/.adl' : '';
    return { ok: false, message: `BBC accepts .ssd/.dsd${adfs}/.img/.hfe/.scp disk images, .uef/.csw/.wav tapes and .bbcstate snapshots` };
  }
}
