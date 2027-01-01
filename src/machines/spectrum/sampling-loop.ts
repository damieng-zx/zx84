/**
 * Reads the code of a loop that samples the tape, and decides whether one pass
 * of it proves the next.
 *
 * A loader waits for an edge in a short loop that reads the EAR bit and counts
 * its passes. In the 48K ROM that is LD-SAMPLE (05ED):
 *
 *   INC B : RET Z : LD A,7F : IN A,(FE) : RRA : RET NC : XOR C : AND 20 : JR Z
 *
 * There is no list of loaders here. A loop is accepted from what its
 * instructions do: they touch nothing but registers, and the only thing that
 * differs from one pass to the next is a counter that nothing in the loop looks
 * at, apart from testing it for zero. Such a loop goes on repeating, one count
 * further each time, until the tape changes or the counter runs out.
 */

/** Register numbers as the Z80 encodes them. 6 is (HL), which is never allowed. */
const B = 0, C = 1, HL = 6, A = 7;
/** What an instruction reads and sets, a bit each: 1 << r for the registers,
 *  then the carry, then S, Z and P/V. (H, N and the two spare flags are only
 *  ever set here, never read, and every instruction that sets them does so from
 *  what it reads.) */
const CARRY = 1 << 8, FLAGS = 1 << 9;

/** A loop that may be skipped through. */
export interface SamplingLoop {
  /** Address after the port read: what PC holds when a read has been made. */
  readonly afterRead: number;
  /** Where a pass begins: at this point the flags say nothing of the counter. */
  readonly head: number;
  /** Address of every instruction of a pass from `head`, and then `head` again. */
  readonly path: readonly number[];
  /** Every byte of the loop's code, as its address and value by turns. */
  readonly code: readonly number[];
  /** Register that counts the passes (0 to 5: B, C, D, E, H, L), or -1. */
  readonly counter: number;
  /** What a pass adds to the counter: 1, -1, or 0 without one. */
  readonly step: number;
  /** Opcode fetches in a pass, a prefix counting as one of its own. */
  readonly fetches: number;
  /** The registers that decide how a pass goes, because it reads them before it
   *  sets them: as masks for B C D E and for H L A F packed into 32 bits. If a
   *  pass leaves these as it found them, the next does exactly the same. */
  readonly liveBcde: number;
  readonly liveHlaf: number;
}

/** What one instruction means for the loop it is in. */
interface Step {
  length: number;
  fetches: number;
  /** Where it may go on to, other than the next instruction, or -1. */
  target: number;
  /** It may also just go on to the next instruction. */
  falls: boolean;
  /** Register it counts up or down by one, or -1. */
  counts: number;
  by: number;
  reads: number;
  sets: number;
  /** It reads the port. */
  port: boolean;
  /** All it asks of the flags is whether a result was zero. */
  zeroTest: boolean;
}

/** Decode one instruction, or null if a loop that has it cannot be skipped:
 *  it writes, uses the stack or memory, reads R, or is simply not expected. */
function decode(mem: Uint8Array, pc: number): Step | null {
  const op = mem[pc], next = mem[(pc + 1) & 0xFFFF];
  const x = op >> 6, y = (op >> 3) & 7, z = op & 7;
  const s: Step = {
    length: 1, fetches: 1, target: -1, falls: true, counts: -1, by: 0,
    reads: 0, sets: 0, port: false, zeroTest: false,
  };
  /** Condition `cc`: NZ Z, NC C, then P/V and S. */
  const test = (cc: number): void => {
    s.reads = cc === 2 || cc === 3 ? CARRY : FLAGS;
    s.zeroTest = cc < 2;
  };
  const jumpRelative = (): void => {
    s.length = 2;
    s.target = (pc + 2 + ((next << 24) >> 24)) & 0xFFFF;
  };

  if (op === 0x00) return s;                                    // NOP
  if (x === 0 && z === 7 && y < 4) {                            // RLCA RRCA RLA RRA
    s.reads = 1 << A | (y >= 2 ? CARRY : 0);
    s.sets = 1 << A | CARRY;
    return s;
  }
  if (op === 0x2F) { s.reads = s.sets = 1 << A; return s; }     // CPL
  if (op === 0x10) { jumpRelative(); s.counts = B; s.by = -1; return s; } // DJNZ
  if (op === 0x18) { jumpRelative(); s.falls = false; return s; } // JR
  if (x === 0 && z === 0 && y >= 4) { jumpRelative(); test(y - 4); return s; } // JR cc
  if (x === 0 && (z === 4 || z === 5)) {                        // INC r, DEC r
    if (y === HL || y === A) return null;
    s.counts = y; s.by = z === 4 ? 1 : -1; s.sets = FLAGS;
    return s;
  }
  if (x === 0 && z === 6) {                                     // LD r,n
    if (y === HL) return null;
    s.length = 2; s.sets = 1 << y;
    return s;
  }
  if (x === 1) {                                                // LD r,r'
    if (y === HL || z === HL) return null;
    s.reads = 1 << z; s.sets = 1 << y;
    return s;
  }
  if (x === 2 || (x === 3 && z === 6)) {                        // ADD..CP A,r and A,n
    if (x === 2 && z === HL) return null;
    if (x === 3) s.length = 2;
    s.reads = 1 << A | (x === 2 ? 1 << z : 0) | (y === 1 || y === 3 ? CARRY : 0); // ADC, SBC
    s.sets = CARRY | FLAGS | (y === 7 ? 0 : 1 << A);            // CP leaves A
    return s;
  }
  if (x === 3 && z === 0) { test(y); return s; }                // RET cc: only ever not taken
  if (op === 0xC3 || (x === 3 && z === 2)) {                    // JP nn, JP cc,nn
    s.length = 3; s.target = next | mem[(pc + 2) & 0xFFFF] << 8;
    if (op === 0xC3) s.falls = false; else test(y);
    return s;
  }
  if (op === 0xDB) {                                            // IN A,(n): A is half the address
    s.length = 2; s.reads = s.sets = 1 << A; s.port = true;
    return s;
  }
  if (op === 0xED) {
    if ((next & 0xC7) !== 0x40) return null;                    // IN r,(C) and nothing else
    const r = (next >> 3) & 7;
    s.length = 2; s.fetches = 2; s.port = true;
    s.reads = 1 << B | 1 << C;
    s.sets = FLAGS | (r === HL ? 0 : 1 << r);                   // ED 70 sets only flags
    return s;
  }
  if (op === 0xCB) {
    const r = next & 7, kind = next >> 6, shift = (next >> 3) & 7;
    if (r === HL) return null;
    s.length = 2; s.fetches = 2; s.reads = 1 << r;
    if (kind === 0) {                                           // rotates and shifts
      if (shift === 2 || shift === 3) s.reads |= CARRY;         // RL, RR
      s.sets = 1 << r | CARRY | FLAGS;
    } else s.sets = kind === 1 ? FLAGS : 1 << r;                // BIT; RES, SET
    return s;
  }
  return null;
}

/**
 * Judge a pass of a loop from the addresses of its instructions, starting after
 * the port read and ending with it. Null when the loop cannot be skipped, or
 * the addresses are not one unbroken pass (an interrupt came between).
 */
export function readLoop(mem: Uint8Array, pass: readonly number[]): SamplingLoop | null {
  const steps: Step[] = [];
  let counter = -1, by = 0, touched = 0, ports = 0, fetches = 0;
  for (let i = 0; i < pass.length; i++) {
    const s = decode(mem, pass[i]);
    if (s === null) return null;
    const next = pass[(i + 1) % pass.length];
    if (next !== s.target && !(s.falls && next === ((pass[i] + s.length) & 0xFFFF))) return null;
    if (s.counts >= 0) {
      if (counter >= 0) return null;                            // two counts a pass
      counter = s.counts; by = s.by;
    }
    touched |= s.reads | s.sets;
    if (s.port) ports++;
    fetches += s.fetches;
    steps.push(s);
  }
  // The read is the pass's only way of knowing the tape: there is exactly one.
  if (ports !== 1 || !steps[steps.length - 1].port) return null;
  // Nothing may look at the counter, or set it.
  if (counter >= 0 && (touched & 1 << counter) !== 0) return null;

  // Follow the count through the flags. Until something else sets them they may
  // only be tested for zero, which the caller keeps the counter away from. Twice
  // round, as a pass begins with what the last one left. DJNZ sets no flags.
  let counted = false, head = -1;
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (round === 1 && !counted) head = i;
      if (counted && (s.reads & FLAGS) !== 0 && !s.zeroTest) return null;
      if ((s.sets & FLAGS) !== 0) counted = s.counts >= 0;
    }
  }
  if (head < 0) return null;

  // What the pass from the head reads before it has set it.
  let live = 0, set = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[(head + i) % steps.length];
    live |= s.reads & ~set;
    set |= s.sets;
  }
  const byte = (r: number, at: number): number => ((live & 1 << r) !== 0 ? 0xFF << at : 0);

  const code: number[] = [];
  for (let i = 0; i < pass.length; i++) {
    for (let j = 0; j < steps[i].length; j++) {
      const at = (pass[i] + j) & 0xFFFF;
      code.push(at, mem[at]);
    }
  }
  return {
    afterRead: pass[0], head: pass[head], code, counter, step: by, fetches,
    path: [...pass.slice(head), ...pass.slice(0, head), pass[head]],
    liveBcde: byte(0, 24) | byte(1, 16) | byte(2, 8) | byte(3, 0),
    liveHlaf: byte(4, 24) | byte(5, 16) | byte(A, 8)
      | ((live & CARRY) !== 0 ? 0x01 : 0) | ((live & FLAGS) !== 0 ? 0xFE : 0),
  };
}

/** Whether the loop's code is still what was read. */
export function sameCode(loop: SamplingLoop, mem: Uint8Array): boolean {
  const { code } = loop;
  for (let i = 0; i < code.length; i += 2) if (mem[code[i]] !== code[i + 1]) return false;
  return true;
}
