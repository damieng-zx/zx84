/**
 * Apple III family models.
 *
 *  - `apple3`       the Apple III (1980): sold with 128K, and with 256K from
 *                   the end of 1981.
 *  - `apple3-plus`  the Apple III Plus (1983): 256K, a new keyboard and video
 *                   that can be interlaced.
 *
 * Either can hold 512K, on third-party boards.
 */

export type Apple3Model = 'apple3' | 'apple3-plus';

/** Fitted RAM, in KB. */
export type Apple3Ram = 128 | 256 | 512;
export const APPLE3_RAM_SIZES: readonly Apple3Ram[] = [128, 256, 512];

export interface Apple3ModelInfo {
  readonly label: string;
}

const MODEL_INFO: Record<Apple3Model, Apple3ModelInfo> = {
  apple3: { label: 'Apple ///' },
  'apple3-plus': { label: 'Apple /// Plus' },
};

export const APPLE3_ROM_SOURCE = 'apple3/apple3.rom';

export function isApple3Model(model: string): model is Apple3Model {
  return Object.prototype.hasOwnProperty.call(MODEL_INFO, model);
}

export function apple3ModelInfo(model: string): Apple3ModelInfo {
  return MODEL_INFO[isApple3Model(model) ? model : 'apple3'];
}
