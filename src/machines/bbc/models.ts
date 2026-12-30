/** The Model B (32 KB), the Model A (16 KB, the early home machine without the
 *  User VIA, analogue port or disc interface fitted as standard), the Model
 *  B+ (shadow screen memory and 12 KB of paged RAM), sold as a 64K and as a
 *  128K: one board, the second with 64 KB of sideways RAM (a setting here),
 *  the Master 128 (a 65C12, a clock with battery-backed RAM, a keypad), and the
 *  Master Compact (the same with an EEPROM for the clock, a digital joystick for
 *  the analogue port, one 3.5" ADFS drive, and no cassette). */
export type BbcModel = 'bbc-a' | 'bbc-b' | 'bbc-b-plus' | 'bbc-master' | 'bbc-compact';

/** The four circuit boards, as far as the memory map and the port decode go:
 *  the Models A and B share one. */
export type BbcBoard = 'b' | 'plus' | 'master' | 'compact';

/** Each model's own name. */
export const BBC_MODEL_NAMES: Readonly<Record<BbcModel, string>> = {
  'bbc-a': 'BBC Micro Model A',
  'bbc-b': 'BBC Micro Model B',
  'bbc-b-plus': 'BBC Micro Model B+',
  'bbc-master': 'BBC Master 128',
  'bbc-compact': 'BBC Master Compact',
};

export function isBbcModel(model: string): model is BbcModel {
  return Object.keys(BBC_MODEL_NAMES).includes(model);
}

export function isBbcPlus(model: string): boolean {
  return model === 'bbc-b-plus';
}

/** Either of the Masters. */
export function isBbcMaster(model: string): boolean {
  return model === 'bbc-master' || isBbcCompact(model);
}

export function isBbcCompact(model: string): boolean {
  return model === 'bbc-compact';
}

export function bbcBoard(model: BbcModel): BbcBoard {
  return isBbcCompact(model) ? 'compact' : isBbcMaster(model) ? 'master' : isBbcPlus(model) ? 'plus' : 'b';
}

/** The B+'s RAM in KB, as its Memory setting holds it. */
export type BbcPlusRam = '64' | '128';

/** The B+ 128K's 64 KB of sideways RAM answers to the ROM numbers that have no
 *  socket on the B+ board: 0, 1, 12 and 13 (a bit mask of banks). */
export const BBC_PLUS_128_SWR = 0x3003;

/** The Masters' 64 KB of sideways RAM: banks 4 to 7 (on the 128, links LK18 and
 *  LK19 as shipped). */
export const BBC_MASTER_SWR = 0x00F0;
/** The Master's 128 KB ROM holds the OS and then these seven banks. */
export const BBC_MASTER_FIRST_ROM = 9;
/** What is in them (MOS 3.20). */
export const BBC_MASTER_ROMS: readonly string[] = ['DFS', 'ViewSheet', 'Edit', 'BASIC', 'ADFS', 'View', 'Terminal'];
/** The Compact's is 64 KB: the OS and then these three (MOS 5.10). */
export const BBC_COMPACT_FIRST_ROM = 13;
export const BBC_COMPACT_ROMS: readonly string[] = ['ADFS', 'BASIC', 'Utilities'];

/** RAM fitted below the sideways window: 16 KB on the Model A, 32 KB on the
 *  rest (the B+ and the Master have another 32 KB, for the shadow screen and
 *  the workspace of the OS and its filing systems). */
export function bbcRamSize(model: BbcModel): number {
  return model === 'bbc-a' ? 0x4000 : 0x8000;
}

/** Which disc interface (if any) is fitted: the original Intel 8271 Acorn DFS,
 *  the later WD1770 upgrade, or no drives at all. */
export type BbcDiskSystem = 'none' | 'acorn' | '1770';

/** The second processor: one of Acorn's, or nothing. The 65C102 is the Master's
 *  "Turbo", which goes inside it; the others are boxes on the Tube connector. */
export type BbcSecondProcessor = 'none' | '6502' | '65c102' | 'z80';

/** Size of one sideways-ROM socket, and of the OS ROM window. */
export const BBC_ROM_SIZE = 0x4000;

/** The first of the Model A and B's own four ROM sockets: IC52, IC88, IC100 and
 *  IC101 are 12 to 15. */
export const BBC_BOARD_SOCKETS = 12;
/** Acorn fitted BASIC in IC52 (Service Manual, October 1985, parts list). */
export const BBC_BASIC_SOCKET = 12;
/** The B+'s BASIC is half of the OS chip, and answers to 14 as well. */
export const BBC_PLUS_BASIC_SOCKET = 15;

/** Sideways sockets whose RAM can be fitted from the Hardware pane: the three
 *  groups of four below the main board's (12-15), the way RAM boards in
 *  the ROM sockets are usually arranged. The setting is a bit mask of banks. */
export const BBC_SWR_GROUPS: readonly { label: string; mask: number }[] = [
  { label: '0–3', mask: 0x000F },
  { label: '4–7', mask: 0x00F0 },
  { label: '8–11', mask: 0x0F00 },
];
