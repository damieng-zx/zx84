/**
 * The 1 MHz bus: where in an instruction an access to a slow device falls, and
 * how long the 2 MHz CPU is held for it.
 *
 * The BBC runs its 6502 at 2 MHz, but some of the devices in &FC00-&FEFF work at
 * 1 MHz: the extension bus (FRED and JIM, &FC00-&FDFF), the CRTC, ACIA and
 * serial processor (&FE00-&FE1F), the two VIAs (&FE40-&FE7F) and the ADC
 * (&FEC0-&FEDF). The video processor, the ROM select latch, the disc controller,
 * Econet and the Tube run at the full 2 MHz (Acorn's Service Manual, October
 * 1985: section 1, 3.1 for the Models A and B; section 2, 5.2 for the B+). The
 * Master is the same but for its ADC, which is at &FE18 (its own Service Manual,
 * 5.3 and 5.4, puts the Tube and Econet at 2 MHz and the VIA at 1 MHz). For the
 * slow ones the machine's clock logic stretches the
 * 2 MHz cycle that addresses them until it can be synchronised with the 1 MHz
 * clock (Advanced User Guide, "The 1 MHz bus"): an access that begins on a
 * cycle in phase with the 1 MHz clock takes one extra 2 MHz cycle, one that
 * begins half a 1 MHz cycle out of phase waits a cycle for the edge and then
 * takes the extra one — two. Either way the access ends in phase, so the next
 * cycle starts on a 1 MHz boundary again.
 *
 * Phase is the parity of the CPU's cycle count: it starts at zero on reset
 * with the 1 MHz clock, and both counts advance together.
 */

import {
  accessTime, baseCycles, isReadModifyWrite, paysPageCross,
} from '@/debug/m6502/bus-cycles.ts';
import type { M6502Isa } from '@/debug/m6502/disasm.ts';

/** Whether `addr` is in the hardware pages, slow or not. */
export function inHardware(addr: number): boolean {
  return addr >= 0xFC00 && addr < 0xFF00;
}

/** Which of SHEILA's eight 32-byte blocks are 1 MHz devices: &FE00, &FE40,
 *  &FE60 and &FEC0. */
const SLOW_BLOCKS = 0b0100_1101;
/** The Master's: nothing is at &FEC0. */
const MASTER_SLOW_BLOCKS = 0b0000_1101;

/** Whether an address in the hardware pages is on the 1 MHz bus. */
export function onSlowBus(addr: number, master: boolean): boolean {
  return addr < 0xFE00 || (((master ? MASTER_SLOW_BLOCKS : SLOW_BLOCKS) >> ((addr >> 5) & 7)) & 1) !== 0;
}

/** Opcodes that find their address through (zp),Y; the other indexed ones have
 *  it in their operand. */
const INDIRECT_Y = new Set([0x11, 0x31, 0x51, 0x71, 0xB1, 0xD1, 0xF1, 0xB3]);

/**
 * The cycle of the instruction (1 = its first) on which a bus access falls:
 * the opcode at `pc`, an access to `addr`. `peek` reads memory without side
 * effects, to see whether an indexed read carried into the next page.
 */
export function instructionCycle(
  opcode: number, pc: number, addr: number, write: boolean, peek: (a: number) => number, isa: M6502Isa,
): number {
  // Only a data access can have crossed a page, not the opcode or operand fetch.
  if (!paysPageCross(opcode, isa) || ((addr - pc) & 0xFFFF) < 3) return accessTime(1, opcode, pc, addr, write, isa);
  let base: number;
  if (INDIRECT_Y.has(opcode)) {
    const z = peek((pc + 1) & 0xFFFF);
    base = peek(z) | (peek((z + 1) & 0xFF) << 8);
  } else {
    base = peek((pc + 1) & 0xFFFF) | (peek((pc + 2) & 0xFFFF) << 8);
  }
  return accessTime(1, opcode, pc, addr, write, isa, ((base ^ addr) & 0xFF00) !== 0);
}

/** Extra 2 MHz cycles an access that begins on cycle `at` is held for. */
export function stretchAt(at: number): number {
  return (at & 1) === 0 ? 1 : 2;
}

/** The final write of a read-modify-write is preceded by another access to the
 *  same address: the 6502 writes the unmodified value back, and the 65C12 reads
 *  it a second time. */
export function hasDummyAccess(opcode: number, isa: M6502Isa): boolean {
  return isReadModifyWrite(opcode, isa);
}

/** Total base cycles of the instruction (before any stretch). */
export function instructionCycles(opcode: number, isa: M6502Isa): number {
  return baseCycles(opcode, isa);
}
