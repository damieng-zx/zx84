/**
 * What the NC100 keeps on its batteries: the 64K of internal RAM (which holds
 * the user's files, so a power cycle must not lose it) and the memory card.
 * The host stores both under these keys (MachineHost.persistMedia).
 */

export const NV_RAM = 'nc100-ram';
export const NV_CARD = 'nc100-card';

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
