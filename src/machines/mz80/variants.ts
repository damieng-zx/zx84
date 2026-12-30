/**
 * What differs between the Sharp MZ-80 models, in one table: the video RAM and
 * the ROMs, and the BASIC that goes with them.
 */

import type { Mz80Model } from './models.ts';

export interface Mz80Variant {
  readonly model: Mz80Model;
  readonly name: string;
  /** Video RAM fitted; it repeats through D000-DFFF. */
  readonly vramSize: number;
  /** The monitor ROM, then the character generator. */
  readonly romSources: readonly string[];
  readonly systemRomLabel: string;
  /** The tape its BASIC comes on, as an `.mzf`. */
  readonly basicTape: string;
}

const VARIANTS: Record<Mz80Model, Mz80Variant> = {
  mz80k: {
    model: 'mz80k',
    name: 'MZ-80K',
    vramSize: 0x400,
    romSources: ['mz80/sp1002.rom', 'mz80/mz80k-chargen.rom'],
    systemRomLabel: 'SP-1002 monitor',
    basicTape: 'mz80/sp5025.mzf',
  },
};

export function mz80Variant(model: Mz80Model): Mz80Variant {
  return VARIANTS[model] ?? VARIANTS.mz80k;
}
