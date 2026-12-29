export type SamCoupeModel = 'sam-coupe';

export function isSamCoupeModel(model: string): model is SamCoupeModel {
  return model === 'sam-coupe';
}

/** Internal RAM fitted, in KB: as first sold, or with the 256K upgrade. */
export type SamRamKb = 256 | 512;

/** Parse the Hardware pane's RAM setting; anything unrecognised is 512K. */
export function parseSamRam(value: string): SamRamKb {
  return value === '256k' ? 256 : 512;
}
