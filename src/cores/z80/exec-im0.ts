import { Z80 } from './core.ts';

/** How many bytes follow an unprefixed opcode. */
function operandBytes(op: number): number {
  const y = (op >> 3) & 7;
  const z = op & 7;
  if (op < 0x40) {
    if (z === 0) return y >= 2 ? 1 : 0;        // DJNZ, JR, JR cc
    if (z === 1) return (y & 1) === 0 ? 2 : 0; // LD rr,nn
    if (z === 2) return y >= 4 ? 2 : 0;        // LD (nn),HL and the like
    return z === 6 ? 1 : 0;                    // LD r,n
  }
  if (op < 0xC0) return 0;
  if (z === 2 || z === 4) return 2;            // JP cc, CALL cc
  if (z === 3) return y === 0 ? 2 : y === 2 || y === 3 ? 1 : 0; // JP, OUT (n),A, IN A,(n)
  if (z === 5) return op === 0xCD ? 2 : 0;     // CALL
  return z === 6 ? 1 : 0;                      // ALU n
}

const isPrefix = (op: number): boolean => op === 0xCB || op === 0xDD || op === 0xED || op === 0xFD;

/**
 * Run the instruction whose first byte came from an IM 0 acknowledge. The
 * caller has counted that byte's M1.
 *
 * PC stands still throughout: every operand byte is a memory read at the same
 * address, and CALL pushes that address. After a prefix the CPU does another
 * acknowledge, two clocks longer than a fetch. A device here supplies one byte
 * per interrupt, so that reads the idle bus, 0xFF.
 *
 * References: redcode/Z80 wiki, "Interrupts", mode 0; checked against a
 * switch-level simulation of the NMOS chip for all 256 bytes.
 */
Z80.prototype.executeIm0 = function (this: Z80, op: number): void {
  const prefix = isPrefix(op);
  let held = prefix ? 1 : operandBytes(op);
  if (held === 0) { this.executeMain(op); return; }

  // Rare enough (no machine here puts such a byte on the bus) to intercept the
  // reads instead of making every operand fetch in the core ask about it.
  const read8 = this.read8;
  const before = (this.pc - 1) & 0xFFFF;
  this.read8 = (addr: number): number => {
    if (held === 0) return read8.call(this, addr);
    held--;
    let value = 0xFF;
    if (prefix) this.tStates += 2;
    else value = read8.call(this, addr);
    this.pc = before; // the opcode's own increment brings it back
    return value;
  };
  try { this.executeMain(op); } finally { this.read8 = read8; }
};

declare module './core.ts' {
  interface Z80 {
    executeIm0(op: number): void;
  }
}
