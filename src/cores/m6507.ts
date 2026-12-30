/**
 * MOS 6507: a 6502 in a small package, with 13 address lines and no interrupt
 * pins. The program counter and pointers are still 16 bits; whoever wires it up
 * drops the top three.
 *
 * It was sold for machines with little between the CPU and the chips, where an
 * access the program did not mean to make can still do something: move a
 * cartridge to another bank, or leave a byte on the bus for the next read of an
 * undriven line. So unlike the plain core this one makes every access the chip
 * makes. The 6502 reads or writes on each of its cycles, whether or not it needs
 * to, so the Nth call of `read` or `write` in an instruction is its Nth cycle,
 * and a machine can tell the time of an access by counting them.
 *
 * The accesses that a program does not mean are, by cycle (MOS's programming
 * manual, appendix A):
 *
 *  - one-byte instructions fetch the byte after the opcode on cycle 2;
 *  - indexing in page zero reads the address before indexing;
 *  - indexing elsewhere reads the address before its carry (the 6502 core's
 *    `onExtraRead`);
 *  - an instruction that changes a byte writes the old one back first;
 *  - a taken branch reads the next opcode, and, if it leaves the page, the
 *    target before its carry;
 *  - JSR, RTS, RTI, PLA and PLP read the stack before they move the pointer,
 *    and RTS reads the last byte of the JSR it returns to.
 */

import { M6502 } from './m6502.ts';

const NEXT_BYTE = 1, NEXT_BYTE_AND_STACK = 2;

/** What each opcode reads for nothing on its second and third cycles. */
const WASTED = new Uint8Array(256);
for (const op of [
  0x0A, 0x2A, 0x4A, 0x6A,                           // shifts of A
  0x18, 0x38, 0x58, 0x78, 0xB8, 0xD8, 0xF8,         // flags
  0x88, 0x8A, 0x98, 0x9A, 0xA8, 0xAA, 0xBA, 0xC8, 0xCA, 0xE8,   // registers
  0xEA, 0x1A, 0x3A, 0x5A, 0x7A, 0xDA, 0xFA,         // NOPs
  0x08, 0x48,                                       // PHP PHA
]) WASTED[op] = NEXT_BYTE;
for (const op of [0x28, 0x68, 0x40, 0x60]) WASTED[op] = NEXT_BYTE_AND_STACK;   // PLP PLA RTI RTS

const JSR = 0x20, RTS = 0x60;

export class M6507 extends M6502 {
  constructor() {
    super();
    this.onExtraRead = (addr) => { this.read(addr); };
  }

  protected override execute(op: number): void {
    const wasted = WASTED[op];
    if (wasted !== 0) {
      this.read(this.pc);
      if (wasted === NEXT_BYTE_AND_STACK) this.read(0x0100 | this.sp);
    } else if (op === JSR) {
      const lo = this.fetch();
      this.read(0x0100 | this.sp);
      this.push16(this.pc);
      this.pc = lo | (this.read(this.pc) << 8);
      this.tStates += 6;
      return;
    }
    super.execute(op);
    if (op === RTS) this.read((this.pc - 1) & 0xFFFF);
  }

  protected override brk(): void {
    this.read(this.pc);
    super.brk();
  }

  protected override branch(cond: boolean): void {
    const off = this.fetch();
    if (!cond) return;
    this.read(this.pc);
    this.tStates += 1;
    const target = (this.pc + (off < 0x80 ? off : off - 256)) & 0xFFFF;
    if ((target & 0xFF00) !== (this.pc & 0xFF00)) {
      this.read((this.pc & 0xFF00) | (target & 0xFF));
      this.tStates += 1;
    }
    this.pc = target;
  }

  protected override readToModify(addr: number): number {
    const value = this.read(addr) & 0xFF;
    this.write(addr, value);
    return value;
  }

  protected override addrZPX(): number { return this.indexedZP(this.x); }
  protected override addrZPY(): number { return this.indexedZP(this.y); }
  private indexedZP(index: number): number {
    const zp = this.fetch();
    this.read(zp);
    return (zp + index) & 0xFF;
  }
  protected override addrINDX(): number {
    const zp = this.indexedZP(this.x);
    return (this.read(zp) | (this.read((zp + 1) & 0xFF) << 8)) & 0xFFFF;
  }
}
