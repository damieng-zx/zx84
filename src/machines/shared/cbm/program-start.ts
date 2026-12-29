/**
 * Starting a program that was put in memory rather than loaded: what LOAD and
 * RUN leave behind for BASIC, on any Commodore. Each BASIC keeps its pointers
 * and the KERNAL its keyboard queue in places of its own.
 */

/** Where a BASIC keeps its pointers and its keyboard queue. */
export interface CbmBasicLayout {
  /** The pointer to the start of the program text. */
  readonly txttab: number;
  /** The pointers LOAD leaves at the end of the program: the variables, the
   *  arrays, and the free memory after them. */
  readonly vartab: number;
  readonly arytab: number;
  readonly strend: number;
  readonly keyBuf: number;
  readonly keyCount: number;
  /** Addresses that mean a BASIC program wherever TXTTAB points now. */
  readonly starts: readonly number[];
}

/** BASIC V2 as the VIC-20 and the C64 keep it. The VIC-20's start moves with
 *  the RAM fitted, so only its pointer says where that is. */
export const VIC20_BASIC: CbmBasicLayout = {
  txttab: 0x2B, vartab: 0x2D, arytab: 0x2F, strend: 0x31, keyBuf: 0x0277, keyCount: 0xC6, starts: [],
};
export const C64_BASIC: CbmBasicLayout = { ...VIC20_BASIC, starts: [0x0801] };

/** R U N and return, as the keyboard queue holds them. */
const RUN_KEYS = [0x52, 0x55, 0x4E, 0x0D];

/**
 * A program has been put in `ram` from `start` up to `end`. At the start of
 * BASIC, set BASIC's pointers the way LOAD does and, with `run`, type RUN.
 * False, with nothing changed, for a program that starts anywhere else.
 */
export function startBasicProgram(
  ram: Uint8Array, layout: CbmBasicLayout, start: number, end: number, run: boolean,
): boolean {
  const text = ram[layout.txttab] | (ram[layout.txttab + 1] << 8);
  if (start !== text && !layout.starts.includes(start)) return false;
  for (const ptr of [layout.vartab, layout.arytab, layout.strend]) {
    ram[ptr] = end & 0xFF;
    ram[ptr + 1] = end >> 8;
  }
  if (run) {
    ram.set(RUN_KEYS, layout.keyBuf);
    ram[layout.keyCount] = RUN_KEYS.length;
  }
  return true;
}
