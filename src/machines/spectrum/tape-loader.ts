/**
 * ROM trap for instant tape loading.
 *
 * Intercepts the 48K BASIC ROM's LD-BYTES routine partway through
 * (PC = 0x056C, just after the BREAK check at LD-BREAK) and transfers
 * block data straight into memory, bypassing the real edge-sampling
 * loop. The trap is modelled on FUSE's tape.c — at 0x056C the routine
 * has already done EX AF,AF' so the entry A/F live in the shadow regs.
 *
 * Contract:
 *   - Return false WITHOUT modifying CPU or tape state when the block
 *     doesn't match (no block, flag mismatch, block too short). The
 *     caller then lets the real ROM execute LD-BYTES at full fidelity,
 *     so custom-speed turbos and protected tapes load correctly.
 *   - Return true after copying bytes to memory, with the registers as
 *     the ROM leaves them. A normal entry via $0556 pushes $053F (parity-error
 *     return) at $0561, on top of the caller's return address, so we
 *     pop it only when it is actually there, then pop the caller's
 *     address into PC. Loaders that CALL into LD-BYTES *after* the
 *     $0561 PUSH (e.g. $0562 or $056C) leave just the caller's
 *     address on the stack — a single pop returns to them. Carry on
 *     main F signals success — the natural LD-BYTES exit at
 *     $05DF..$05E2 leaves main F's carry as the success indicator
 *     and does NOT do an EX AF,AF' before RET (verified against the
 *     48K ROM: LD A,H / CP $01 / RET — the C9 at $05E2 is bare RET).
 *
 * Length and parity: LD-BYTES reads the flag, DE bytes and then one more as
 * the parity byte, wherever that falls in the block, and succeeds if the XOR
 * of them all is 0. So a block LONGER than requested loads if the byte after
 * the DE-th checks out — re-releases like Paperboy (MCM) have a spare byte
 * after a good parity byte — and otherwise is a tape loading error, as is a bad
 * checksum. A block shorter than requested is declined (the ROM reads on past
 * its end and fails). The rest of a long block is still on the tape: the caller
 * carries on playing it from {@link tapeBytesRead} on (TapeDeck.skipBlock).
 */

import { Z80 } from '@/cores/z80.ts';
import type { TapeDeck } from '@/media/tape/tap.ts';

/** Bytes LD-BYTES takes off the tape for a load of `count`: the flag, the data
 *  and the parity byte. */
export function tapeBytesRead(count: number): number { return count + 2; }

export function trapTapeLoad(cpu: Z80, tape: TapeDeck): boolean {
  // EX AF,AF' at 0x0557 swapped the entry A/F into the shadow regs.
  // A' holds the expected flag byte; F' bit 0 (carry) selects LOAD vs VERIFY.
  const expectedFlag = cpu.a_;
  const isLoad = (cpu.f_ & Z80.FLAG_C) !== 0;
  const dest = cpu.ix;
  const count = cpu.de;

  const block = tape.peekDataBlock();
  if (!block) return false;                          // no block — let ROM run
  if (block.flag !== expectedFlag) return false;     // flag mismatch — let ROM run
  if (block.data.length < count) return false;       // block too short — let ROM run (the ROM would read past it / fail)
  // Asked for nothing, the ROM stops after the flag byte and never compares it.
  // Short enough to leave to the ROM itself.
  if (count === 0) return false;

  let parity = block.flag;
  if (isLoad) {
    for (let i = 0; i < count; i++) parity ^= block.data[i];
  } else {
    // VERIFY stops at the first byte that differs, part-way through the block:
    // leave that to the ROM too.
    const t = cpu.tStates;
    let same = true;
    for (let i = 0; i < count && same; i++) {
      same = cpu.read8((dest + i) & 0xFFFF) === block.data[i];
      parity ^= block.data[i];
    }
    cpu.tStates = t;
    if (!same) return false;
  }
  // The byte after the data. The block's own checksum follows its payload; a
  // block built without its on-tape bytes has a good one.
  const last = count < block.data.length
    ? block.data[count]
    : block.rawBytes ? block.rawBytes[count + 1] : parity;
  parity ^= last;

  // Commit: consume the block.
  tape.nextDataBlock();

  if (isLoad) {
    for (let i = 0; i < count; i++) {
      cpu.write8((dest + i) & 0xFFFF, block.data[i]);
    }
  }

  cpu.ix = (dest + count) & 0xFFFF;
  cpu.de = 0;

  // Return to whoever called LD-BYTES. A normal entry at $0556 pushes
  // $053F (SA/LD-RET) at $0561, so the stack reads [$053F][caller]. But
  // loaders that CALL straight into the routine *after* that PUSH never
  // stack the $053F — e.g. Solseed enters at $0562, some protected
  // loaders at $056C — so the top word is already the caller's return
  // address.
  //
  // Rather than pop by hand, land PC on the ROM's own bare RET at $05E2
  // (as FUSE does) and let the CPU execute it normally. When $053F is on
  // top, that RET jumps into SA/LD-RET, which restores the border from
  // BORDCR, checks BREAK, does EI at $054F, then RETs itself to the real
  // caller. When it isn't (partial entry), the same RET pops the caller's
  // address directly. Either way SA/LD-RET runs whenever it's supposed to
  // — an earlier version popped $053F by hand and jumped straight to the
  // caller, silently skipping SA/LD-RET's EI and leaving interrupts
  // disabled (a permanent hang the next time MAIN-4 HALTs).
  cpu.pc = 0x05E2;
  // As the ROM's last instructions leave them, LD A,H / CP 1: H and A hold the
  // running parity, L the last byte, and carry is set only if the parity is 0.
  cpu.h = parity;
  cpu.l = last;
  cpu.a = parity;
  cpu.aluOp(7, 1);
  return true;
}
