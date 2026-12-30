/**
 * Osborne 1 wait states (sheet 2 of the schematic).
 *
 * The CPU and the video share the RAM in slots of one character, 1 µs or four
 * CPU clocks, timed by a counter (UD3). A request waits until the counter is
 * free and its slot comes round:
 *
 *   opcode fetch   two chances a character, at counts 8-9 and C-D of the
 *                  16-count character
 *   other RAM      one chance, at 8-9: the video has the other
 *   I/O chips      one chance, at A-B, once they have been selected at count 6
 *   ROM            no wait
 *
 * The Z80 looks at WAIT as its clock falls in T2, so what an access waits
 * depends only on the phase of the character its T1 starts in: phase 0 starts at
 * count 2, 1 at 6, 2 at A and 3 at E.
 *
 * The averages over the four phases are 0.75 T and 1.5 T, which are the 188 ns
 * and 375 ns the Technical Manual gives (section 3.5). It also says that opcode
 * fetches following one another do not wait: they are four clocks apart, so they
 * stay in the phase the first one was moved to.
 *
 * Refresh does not wait, as RFSH gates MREQ off, and nor does an interrupt
 * acknowledge.
 */

/** Waits by phase (T1's T-state, modulo 4) for an opcode fetch from RAM. */
export const FETCH_WAITS = [1, 0, 0, 2] as const;
/** For any other read or write of RAM. */
export const RAM_WAITS = [1, 0, 3, 2] as const;
/** For the memory-mapped chips. */
export const IO_WAITS = [1, 4, 3, 2] as const;
