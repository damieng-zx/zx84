/**
 * An English NC150, which Amstrad never made: the Italian firmware with English
 * parts of Amstrad's other ROMs laid over it in memory as the machine starts.
 * See docs/plans/nc150-english.md.
 *
 * The ROMs are fetched and kept as they were made. english-nc150-table.ts says what
 * goes where.
 */

import { crc32 } from '@/utils/crc32.ts';
import { NC200_ROM_SIZE } from './constants.ts';
import { ENGLISH_NC150, type Overlay } from './english-nc150-table.ts';

/** The ROMs, in the order they are joined. The first is the one laid over. */
const PARTS = [
  { source: 'amstrad/nc150-it.rom', size: NC200_ROM_SIZE, crc: 0x1b2fe2fd },
  { source: 'amstrad/nc200.rom', size: NC200_ROM_SIZE, crc: 0xbb8180e7 },
] as const;

export const ENGLISH_NC150_SOURCES: readonly string[] = PARTS.map(p => p.source);
export const ENGLISH_NC150_SIZE = PARTS.reduce((n, p) => n + p.size, 0);

export interface EnglishRom {
  /** The 512K image to run: the Italian one as it is, if anything is amiss. */
  readonly rom: Uint8Array;
  /** The source that is not the ROM this was made for, or null if all are. */
  readonly unexpected: string | null;
}

const PAGE = 0x4000;

const sum = (page: Uint8Array) => page.reduce((total, byte) => (total + byte) & 0xff, 0);

/** Make the English ROM from the joined ROMs, which are left as they are. */
export function englishNc150(joined: Uint8Array, overlay: Overlay = ENGLISH_NC150): EnglishRom {
  let at = 0;
  const parts = PARTS.map(({ size }) => joined.subarray(at, at += size));
  const [italian] = parts;
  const rom = italian.slice();
  const wrong = PARTS.find((p, i) => parts[i].length !== p.size || crc32(parts[i]) !== p.crc);
  if (wrong) return { rom, unexpected: wrong.source };

  const { copies, words, pointers, pictures } = overlay;
  for (let i = 0; i < copies.length; i += 3) {
    const [to, from, length] = copies.slice(i, i + 3);
    rom.set(joined.subarray(from, from + length), to);
  }
  for (const [to, text] of words) {
    for (let i = 0; i < text.length; i++) rom[to + i] = text.charCodeAt(i);
  }
  // After the copies, some of which have such an address in them. Its top two bits
  // say which quarter of the address space the page is seen in, and stay.
  for (let i = 0; i < pointers.length; i += 2) {
    const [site, to] = pointers.slice(i, i + 2);
    rom[site] = to & 0xff;
    rom[site + 1] = (italian[site + 1] & 0xc0) | ((to >> 8) & 0x3f);
  }
  for (const [to, stride, width, flips] of pictures) {
    const bits = atob(flips);
    for (let i = 0; i < bits.length; i++) {
      rom[to + Math.floor(i / width) * stride + i % width] ^= bits.charCodeAt(i);
    }
  }
  // The firmware's self-test wants the pages to add up to nothing. In those that do,
  // the last byte is there to make them.
  for (let page = 0; page < rom.length; page += PAGE) {
    if (sum(italian.subarray(page, page + PAGE)) !== 0) continue;
    rom[page + PAGE - 1] -= sum(rom.subarray(page, page + PAGE));
  }
  return { rom, unexpected: null };
}
