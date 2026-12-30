/**
 * The Apple III's 6502B with its enhanced indirect addressing.
 *
 * The CPU is an ordinary 6502; the board watches it. While an instruction
 * that addresses through a zero-page pointer, (zp),Y or (zp,X), reads that
 * pointer, the byte 3K away from it (the "X byte") is latched from the same
 * RAM row. If its top bit is set, the instruction's data access goes to the
 * bank the X byte names in place of the one switched in. Only that data access
 * does: the latch is dropped at the end of the instruction, before the next
 * opcode fetch and before an interrupt's stack writes.
 */

import { M6502 } from '@/cores/m6502.ts';

export class Apple3Cpu extends M6502 {
  /** The X byte of the instruction in progress; bit 7 clear means the access
   *  is an ordinary one. */
  xByte = 0;
  /** The instruction is reading its zero-page pointer. */
  pointing = false;

  protected override addrINDX(): number {
    this.pointing = true;
    const addr = super.addrINDX();
    this.pointing = false;
    return addr;
  }

  protected override addrINDY(): number {
    this.pointing = true;
    const addr = super.addrINDY();
    this.pointing = false;
    return addr;
  }

  protected override addrINDYW(): number {
    this.pointing = true;
    const addr = super.addrINDYW();
    this.pointing = false;
    return addr;
  }

  protected override execute(op: number): void {
    super.execute(op);
    this.xByte = 0;
  }
}
