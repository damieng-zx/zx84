/**
 * What the NC100 keeps on its batteries: the 64K of internal RAM (which holds
 * the user's files, so a power cycle must not lose it), the clock chip, and the
 * memory card. The host stores them under these keys (MachineHost.persistMedia).
 *
 * The RAM and the clock go together. When the firmware switches on it looks for
 * a signature it left in RAM as it switched off, and for another in the clock
 * chip's own RAM; without both it takes the memory for blank and wipes it.
 */

export const NV_RAM = 'nc100-ram';
export const NV_CARD = 'nc100-card';
/** The clock chip's registers and RAM, after the host time they were taken at. */
export const NV_CLOCK = 'nc100-clock';

/** T-states the firmware gets to switch itself off in. The A2 ROM takes about
 *  60,000; one that is not going to (no ROM, a crashed program) is given up on. */
export const POWER_DOWN_LIMIT = 400_000;

/** Longest a stored clock is wound on, in seconds: ten years. */
export const CLOCK_CATCH_UP_LIMIT = 10 * 366 * 86400;

/** Frames between checks for changed RAM or card contents (2s at 50Hz). */
export const NV_FLUSH_FRAMES = 100;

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
