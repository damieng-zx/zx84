import type { MediaTypeDescriptor, MountResult } from '@/machines/machine.ts';
import { AcornMediaService } from '@/machines/shared/acorn/media-service.ts';
import type { AcornDisc, AcornFilingSystem } from '@/media/floppy/acorn-disc.ts';
import type { ElectronMachine } from '../electron-machine.ts';

/** Acornsoft cartridges ship as two 16K dumps, `Name_1.rom` (lower bank) and
 *  `Name_2.rom` (upper bank). */
const HALF_ROM = /^(.*)_([12])\.rom$/i;
const BANK_SIZE = 0x4000;

interface CartridgeHalf {
  readonly stem: string;
  readonly which: 1 | 2;
  readonly data: Uint8Array;
  /** The cartridge name the half was mounted under, to tell it is still in. */
  readonly mountedAs: string;
}

/** Electron media routing: cassettes always; discs once a Plus 3 is fitted (ADFS
 *  or DFS, as the Plus 3 is set up; .img/.dsk dumps and .hfe/.scp images of
 *  either) and `.rom` cartridges once a Plus 1 is. A cartridge is booted with
 *  SHIFT+BREAK like a disc, as a user would. */
export class ElectronMediaService extends AcornMediaService<ElectronMachine> {
  private half: CartridgeHalf | null = null;

  protected readonly tapeHint = 'CHAIN""';
  protected readonly discExt = /\.(?:adf|adl|ads|adm|ssd|dsd|img|dsk|hfe|scp)$/i;
  protected readonly noDiscMessage = 'Fit the Plus 3 in the Hardware pane to use discs';
  protected get discFs(): AcornFilingSystem { return this.machine.dfsFitted ? 'dfs' : 'adfs'; }

  accepts(): MediaTypeDescriptor[] {
    const types: MediaTypeDescriptor[] = [
      { ext: '.uef', target: 'tape' },
      { ext: '.csw', target: 'tape' },
      { ext: '.wav', target: 'tape' },
      { ext: this.snapshotExt, target: 'snapshot' },
    ];
    if (this.machine.plus3Fitted) {
      const exts = this.machine.dfsFitted ? ['.ssd', '.dsd'] : ['.adf', '.adl', '.ads', '.adm'];
      exts.push('.img', '.dsk', '.hfe', '.scp');
      for (const ext of exts) types.push({ ext, target: 'a' });
    }
    if (this.machine.plus1Fitted) types.push({ ext: '.rom', target: 'cartridge' });
    return types;
  }

  /** A disc that is plainly the other filing system's (a protected disc with an
   *  odd first track is let through) cannot be read as set up. */
  protected refuseDisc({ fs }: AcornDisc): string | null {
    if (fs === null || fs === this.discFs) return null;
    return fs === 'dfs'
      ? 'Acorn DFS discs need the Plus 3 set to DFS in the Hardware pane'
      : 'ADFS discs need the Plus 3 set to ADFS in the Hardware pane';
  }

  protected mountOther(data: Uint8Array, filename: string): MountResult {
    if (!/\.rom$/i.test(filename)) {
      return {
        ok: false,
        message: 'The Electron accepts .uef/.csw tapes, .adf/.adl/.ssd/.dsd/.img/.hfe/.scp discs, .rom cartridges and .elkstate snapshots',
      };
    }
    const slot = this.machine.services.roms.cartridge;
    if (!slot) {
      return { ok: false, message: 'Fit the Plus 1 in the Hardware pane to use cartridges' };
    }
    const [image, name] = this.pairHalves(data, filename);
    slot.insert(image, name);
    return { ok: true, target: 'cartridge', message: `Cartridge: ${name} (SHIFT+BREAK)` };
  }

  /** A `_1`/`_2` half is a cartridge's lower or upper bank. Mounting the other
   *  half while the first is still the cartridge in the slot joins them into
   *  the one 32K cartridge, whichever order they arrive in; otherwise the half
   *  goes in on its own (a 16K image repeats across both banks). */
  private pairHalves(data: Uint8Array, filename: string): [Uint8Array, string] {
    const m = HALF_ROM.exec(filename);
    if (!m || data.length > BANK_SIZE) {
      this.half = null;
      return [data, filename];
    }
    const stem = m[1];
    const which = Number(m[2]) as 1 | 2;
    const prev = this.half;
    if (prev && prev.which !== which && prev.stem.toLowerCase() === stem.toLowerCase()
      && this.machine.cartridgeName === prev.mountedAs) {
      const [lo, hi] = which === 2 ? [prev.data, data] : [data, prev.data];
      const image = new Uint8Array(BANK_SIZE * 2);
      image.set(lo, 0);
      image.set(hi, BANK_SIZE);
      this.half = null;
      return [image, `${stem}_1+2.rom`];
    }
    this.half = { stem, which, data, mountedAs: filename };
    return [data, filename];
  }
}
