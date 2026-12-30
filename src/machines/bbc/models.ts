/** The Model B (32 KB), the Model A (16 KB, the early home machine without the
 *  User VIA, analogue port or disc interface fitted as standard) and the Model
 *  B+ (shadow screen memory and 12 KB of paged RAM), sold as a 64K and as a
 *  128K: one board, the second with 64 KB of sideways RAM (a setting here). */
export type BbcModel = 'bbc-a' | 'bbc-b' | 'bbc-b-plus';

/** Each model's own name. */
export const BBC_MODEL_NAMES: Readonly<Record<BbcModel, string>> = {
  'bbc-a': 'BBC Micro Model A',
  'bbc-b': 'BBC Micro Model B',
  'bbc-b-plus': 'BBC Micro Model B+',
};

export function isBbcModel(model: string): model is BbcModel {
  return Object.keys(BBC_MODEL_NAMES).includes(model);
}

export function isBbcPlus(model: string): boolean {
  return model === 'bbc-b-plus';
}

/** The B+'s RAM in KB, as its Memory setting holds it. */
export type BbcPlusRam = '64' | '128';

/** The B+ 128K's 64 KB of sideways RAM answers to the ROM numbers that have no
 *  socket on the B+ board: 0, 1, 12 and 13 (a bit mask of banks). */
export const BBC_PLUS_128_SWR = 0x3003;

/** RAM fitted below the sideways window: 16 KB on the Model A, 32 KB on the B
 *  and the B+ (whose other 32 KB is the shadow screen and the paged RAM). */
export function bbcRamSize(model: BbcModel): number {
  return model === 'bbc-a' ? 0x4000 : 0x8000;
}

/** Which disc interface (if any) is fitted: the original Intel 8271 Acorn DFS,
 *  the later WD1770 upgrade, or no drives at all. */
export type BbcDiskSystem = 'none' | 'acorn' | '1770';

/** Size of one sideways-ROM socket, and of the OS ROM window. */
export const BBC_ROM_SIZE = 0x4000;

/** Sideways sockets whose RAM can be fitted from the Hardware pane: the three
 *  groups of four below the BASIC/DFS sockets (12-15), the way RAM boards in
 *  the ROM sockets are usually arranged. The setting is a bit mask of banks. */
export const BBC_SWR_GROUPS: readonly { label: string; mask: number }[] = [
  { label: '0–3', mask: 0x000F },
  { label: '4–7', mask: 0x00F0 },
  { label: '8–11', mask: 0x0F00 },
];
