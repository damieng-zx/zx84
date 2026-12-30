/**
 * Videopac family models.
 *
 *  - `g7000`     Philips Videopac G7000 (1978): an 8048, 128 bytes of RAM and an
 *                Intel 8245, for PAL.
 *  - `odyssey2`  Magnavox Odyssey² (1978): the same console with an 8244, for
 *                NTSC. It has the same BIOS.
 *  - `g7400`     Philips Videopac+ G7400 (1983): a G7000 with a second picture
 *                chip and RAM for it, real keys, and a BIOS of its own.
 */

export type VideopacModel = 'g7000' | 'odyssey2' | 'g7400';

export function isVideopacModel(model: string): model is VideopacModel {
  return model === 'g7000' || model === 'odyssey2' || model === 'g7400';
}

export interface VideopacModelInfo {
  readonly label: string;
  readonly ntsc: boolean;
  /** It has the EF9340 and what goes with it. */
  readonly plus: boolean;
}

const MODEL_INFO: Record<VideopacModel, VideopacModelInfo> = {
  g7000: { label: 'Videopac G7000', ntsc: false, plus: false },
  odyssey2: { label: 'Odyssey²', ntsc: true, plus: false },
  g7400: { label: 'Videopac+ G7400', ntsc: false, plus: true },
};

export function videopacModelInfo(model: string): VideopacModelInfo {
  return MODEL_INFO[isVideopacModel(model) ? model : 'g7000'];
}
