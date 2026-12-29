/**
 * What the NC100, NC150 and NC200 keep on their batteries: the internal RAM (which holds
 * the user's files, so a power cycle must not lose it), the clock chip, and the
 * memory card. The host stores them under these keys (MachineHost.persistMedia),
 * and each firmware has its own: none can use another's memory, nor the French
 * NC150's the Italian one's.
 *
 * The RAM and the clock go together. When the firmware switches on it looks for
 * a signature it left in RAM as it switched off, and the NC100's for another in
 * the clock chip's own RAM; without them it takes the memory for blank and wipes
 * it. So what is saved is the state the firmware leaves when asked to switch off;
 * one that is not going to (no ROM, a crashed program) is given up on after the
 * board's `powerDownLimit`. The NC200's does not answer while it is using the
 * disk, so it is given longer then.
 */

import { ncLanguage, type Nc100Model, type NcLanguage } from './models.ts';

export interface NvKeys {
  readonly ram: string;
  readonly card: string;
  /** The clock chip's registers and RAM, after the host time they were taken at. */
  readonly clock: string;
}

export function nvKeys(model: Nc100Model, language: NcLanguage = ncLanguage(model)): NvKeys {
  const name = language === ncLanguage(model) ? model : `${model}-${language}`;
  return { ram: `${name}-ram`, card: `${name}-card`, clock: `${name}-clock` };
}

/** Longest a stored clock is wound on, in seconds: ten years. */
export const CLOCK_CATCH_UP_LIMIT = 10 * 366 * 86400;

/** Frames between checks for changed RAM or card contents (2s at 50Hz). */
export const NV_FLUSH_FRAMES = 100;
/** The same while the NC200's drive is running (30s). */
export const NV_FLUSH_FRAMES_BUSY = 1500;

/**
 * A quick 32-bit digest of `bytes`, to tell whether they changed since last
 * saved. Not a CRC: a collision only delays a save by one check. It depends on
 * the contents alone, not on how the buffer happens to be aligned: an unaligned
 * view is copied so it takes the same word-wise path.
 */
export function nvChecksum(bytes: Uint8Array): number {
  const aligned = (bytes.byteOffset & 3) === 0 ? bytes : bytes.slice();
  const words = new Uint32Array(aligned.buffer, aligned.byteOffset, aligned.length >> 2);
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) h = Math.imul(h ^ words[i], 0x01000193) ^ (h >>> 15);
  for (let i = words.length << 2; i < aligned.length; i++) h = Math.imul(h ^ aligned[i], 0x01000193);
  return h >>> 0;
}
