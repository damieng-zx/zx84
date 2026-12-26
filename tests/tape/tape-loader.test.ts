/**
 * tape-loader.ts — ROM trap that intercepts LD-BYTES at PC=0x056C
 * (LD-START, just after the BREAK check) and copies tape block data
 * straight into Spectrum memory. Modelled on FUSE's tape_load_trap.
 *
 * Contract under test:
 *   - The entry A/F have been swapped into the shadow regs by the
 *     EX AF,AF' at 0x0557; the trap reads `a_` and `f_`.
 *   - Trap DECLINES (returns false, leaves all CPU/tape state
 *     untouched) on: no block, flag mismatch, block shorter than DE,
 *     and pure-data / custom-loader blocks. The caller then runs real
 *     LD-BYTES so custom-speed and protected tapes load correctly.
 *   - Trap SUCCEEDS by copying `cpu.de` bytes to `cpu.ix`, advancing
 *     IX by DE, zeroing DE, consuming the block from the tape, then
 *     landing PC on $05E2 — the ROM's own bare RET at the end of
 *     LD-BYTES — without touching the stack itself. Whatever the CPU
 *     executes that RET against decides the rest: a normal entry via
 *     $0556 left $053F (SA/LD-RET) on top, so the RET jumps into
 *     SA/LD-RET, which restores the border, checks BREAK, does EI, then
 *     itself RETs to the caller. Partial-entry loaders that CALL into
 *     LD-BYTES after $0561 (e.g. $0562/$056C) never stacked $053F, so
 *     the same RET pops the caller's address directly.
 *   - The ROM ends LD A,H / CP 1 / RET with the running parity of every
 *     byte it read in H, so A = H = parity and carry is set only for 0.
 *   - Cleared entry carry is VERIFY: IX/DE advance the same way, nothing
 *     is written, and memory that differs declines, so the ROM itself
 *     stops at the byte that does not match.
 *   - The trap itself never touches IFF1/IFF2 or SP — it hands off to
 *     $05E2 and lets the ROM's own SA/LD-RET (when reached) do the EI.
 *
 * Behaviour deliberately pinned because it differs from earlier
 * versions:
 *
 *  - **Short block (block shorter than DE)** now DECLINES (used to do
 *    a partial copy with carry=0). The real ROM runs instead — which
 *    matches what would happen on hardware when the block runs short.
 *
 *  - **Long block (block longer than DE)**: only the first DE bytes are
 *    copied and the byte after them is taken as the parity byte. Oversize
 *    blocks with a spare byte after a good parity byte (e.g. Paperboy
 *    (MCM)'s 18-byte header read with DE=17) therefore load; any other is
 *    a tape loading error, as on the real machine.
 *
 *  - **Flag mismatch** declines without consuming the block. Previous
 *    versions consumed the block even on mismatch; now we leave it
 *    for the real ROM to chew through.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { Z80 } from '@/cores/z80.ts';
import { trapTapeLoad } from '@/machines/spectrum/tape-loader.ts';
import type { DataBlock, TapeBlock } from '@/media/tape/tap.ts';

// ── Minimal CPU with a 64K byte memory ────────────────────────────────────

class TestCPU extends Z80 {
  mem = new Uint8Array(0x10000);
  read8(addr: number): number { return this.mem[addr & 0xFFFF]; }
  write8(addr: number, val: number): void { this.mem[addr & 0xFFFF] = val & 0xFF; }
}

// ── Tape deck stub ────────────────────────────────────────────────────────

class TapeStub {
  queue: (DataBlock | null)[];
  peeks = 0;
  consumed = 0;
  constructor(queue: (DataBlock | null)[] = []) { this.queue = queue; }
  peekDataBlock(): DataBlock | null {
    this.peeks++;
    return this.queue.length ? this.queue[0] : null;
  }
  nextDataBlock(): DataBlock | null {
    this.consumed++;
    return this.queue.length ? this.queue.shift()! : null;
  }
}

function makeDataBlock(flag: number, data: Uint8Array | number[]): DataBlock {
  return {
    kind: 'data', flag,
    data: data instanceof Uint8Array ? data : new Uint8Array(data),
    pause: 0, pilotPulse: 0, syncPulse1: 0, syncPulse2: 0,
    bit0Pulse: 0, bit1Pulse: 0, pilotCount: 0, usedBits: 8,
    source: 'standard',
  };
}

/**
 * Set up CPU state as it would be at PC=0x056C inside LD-BYTES:
 *   - expected flag byte in A' (entry A was saved by EX AF,AF')
 *   - carry in F' (entry carry: 1=LOAD, 0=VERIFY)
 *   - IX = destination, DE = byte count
 *   - Stack: 0x053F on top (the PUSH HL at $0561), caller's return below.
 */
function primeForTrap(cpu: TestCPU, opts: {
  a: number;          // expected flag byte
  carry: boolean;     // true = LOAD, false = VERIFY
  ix: number;
  de: number;
  retAddr?: number;   // caller's return address
  sp?: number;
}): void {
  cpu.sp = opts.sp ?? 0xFF00;
  cpu.push16(opts.retAddr ?? 0x1234);  // caller's return address (pushed by original CALL)
  cpu.push16(0x053F);                  // ROM's PUSH HL at $0561
  cpu.pc = 0x056C;
  // Entry A/F → shadow regs (EX AF,AF' at 0x0557)
  cpu.a_ = opts.a;
  cpu.f_ = opts.carry ? (cpu.f_ | Z80.FLAG_C) : (cpu.f_ & ~Z80.FLAG_C);
  cpu.ix = opts.ix;
  cpu.de = opts.de;
  cpu.iff1 = false;
  cpu.iff2 = false;
}

let cpu: TestCPU;
beforeEach(() => { cpu = new TestCPU(); });

// ── Decline paths: trap returns false and leaves state untouched ───────────

describe('trapTapeLoad — declines without side-effects', () => {
  it('no block available → return false, CPU untouched, block not consumed', () => {
    const tape = new TapeStub([]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 100 });
    cpu.mem[0x8000] = 0xAB;
    const before = { pc: cpu.pc, ix: cpu.ix, de: cpu.de, sp: cpu.sp, iff1: cpu.iff1 };
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
    expect(cpu.pc).toBe(before.pc);
    expect(cpu.ix).toBe(before.ix);
    expect(cpu.de).toBe(before.de);
    expect(cpu.sp).toBe(before.sp);
    expect(cpu.iff1).toBe(before.iff1);
    expect(cpu.mem[0x8000]).toBe(0xAB);
    expect(tape.consumed).toBe(0);
  });

  it('flag mismatch → declines without consuming the block', () => {
    const tape = new TapeStub([makeDataBlock(0x00, [1, 2, 3])]);   // header
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 3 }); // expects data
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
    expect(cpu.ix).toBe(0x8000);
    expect(cpu.de).toBe(3);
    expect(cpu.pc).toBe(0x056C);
    expect(tape.consumed).toBe(0);
    expect(Array.from(cpu.mem.slice(0x8000, 0x8003))).toEqual([0, 0, 0]);
  });

  it('short block (length < DE) → declines, block left for real ROM', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [1, 2, 3])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 10 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
    expect(cpu.de).toBe(10);
    expect(cpu.ix).toBe(0x8000);
    expect(tape.consumed).toBe(0);
    expect(cpu.mem[0x8000]).toBe(0);
  });

  it('empty block against non-zero DE declines', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 10 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
    expect(cpu.ix).toBe(0x8000);
    expect(cpu.de).toBe(10);
    expect(tape.consumed).toBe(0);
  });
});

// ── Success paths ────────────────────────────────────────────────────────

describe('trapTapeLoad — LOAD success', () => {
  it('exact-length block: copies bytes, advances IX, zeroes DE, lands on $05E2 with carry=1', () => {
    const payload = [0x11, 0x22, 0x33, 0x44];
    const tape = new TapeStub([makeDataBlock(0xFF, payload)]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 4, retAddr: 0xBEEF });
    const spBefore = cpu.sp;
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(Array.from(cpu.mem.slice(0x8000, 0x8004))).toEqual(payload);
    expect(cpu.ix).toBe(0x8004);
    expect(cpu.de).toBe(0);
    expect(cpu.pc).toBe(0x05E2);   // ROM's bare RET — not popped by the trap itself
    expect(cpu.sp).toBe(spBefore); // stack untouched; the RET will pop it
    expect(cpu.getFlag(Z80.FLAG_C)).toBe(true);
    expect(tape.consumed).toBe(1);
  });

  it('oversize block (length > DE): copies only DE bytes and checks the one after them', () => {
    // The real ROM reads DE bytes + one parity byte and ignores any trailing
    // bytes, so a block longer than requested still loads on hardware if that
    // byte checks out. This is exactly the Paperboy (MCM) case: a header read
    // with DE=17 whose parity byte is followed by a spare one.
    // FF ^ 11 ^ 22 ^ 33 = FF.
    const tape = new TapeStub([makeDataBlock(0xFF, [0x11, 0x22, 0x33, 0xFF, 0x55])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 3, retAddr: 0xBEEF });
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    // Only the first DE (=3) bytes are written...
    expect(Array.from(cpu.mem.slice(0x8000, 0x8003))).toEqual([0x11, 0x22, 0x33]);
    // ...the 4th byte is left untouched (trailing bytes discarded).
    expect(cpu.mem[0x8003]).toBe(0);
    expect(cpu.ix).toBe(0x8003);   // advanced by DE, not by block length
    expect(cpu.de).toBe(0);
    expect(cpu.pc).toBe(0x05E2);
    expect(cpu.getFlag(Z80.FLAG_C)).toBe(true);
    expect(tape.consumed).toBe(1);
  });

  it('leaves AF=0093, H=0 and L=the parity byte, as the ROM does', () => {
    // LD A,H / CP 1 with H=0: 0-1 borrows, giving S, H, N and C.
    const block = makeDataBlock(0xFF, [0x11, 0x22]);
    block.rawBytes = Uint8Array.of(0xFF, 0x11, 0x22, 0xCC);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 2 });
    expect(trapTapeLoad(cpu, new TapeStub([block]) as any)).toBe(true);
    expect([cpu.af, cpu.hl]).toEqual([0x0093, 0x00CC]);
  });

  it('a bad checksum loads the bytes and returns with carry clear', () => {
    // FF ^ 11 ^ 22 ^ 15 = D9. CP 1 gives D8: S and N. "Tape Test" shows this
    // same AF=D982 on a real Spectrum for a block whose parity comes to D9.
    const block = makeDataBlock(0xFF, [0x11, 0x22]);
    block.rawBytes = Uint8Array.of(0xFF, 0x11, 0x22, 0x15);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 2 });
    expect(trapTapeLoad(cpu, new TapeStub([block]) as any)).toBe(true);
    expect([cpu.af, cpu.h, cpu.ix, cpu.de]).toEqual([0xD982, 0xD9, 0x8002, 0]);
    expect(Array.from(cpu.mem.slice(0x8000, 0x8002))).toEqual([0x11, 0x22]);
  });

  it('part of a block whose next byte is not its parity is a loading error', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [0x11, 0x22, 0x33, 0x44])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 2 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    // FF ^ 11 ^ 22 ^ 33 = FF
    expect([cpu.a, cpu.h, cpu.l, cpu.getFlag(Z80.FLAG_C)]).toEqual([0xFF, 0xFF, 0x33, false]);
  });

  it('header (flag=0x00) round-trips', () => {
    const tape = new TapeStub([makeDataBlock(0x00, [0xAA, 0xBB])]);
    primeForTrap(cpu, { a: 0x00, carry: true, ix: 0x9000, de: 2 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(cpu.mem[0x9000]).toBe(0xAA);
    expect(cpu.mem[0x9001]).toBe(0xBB);
  });

  it('wraps IX from 0xFFFF to 0x0000', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [0xDE, 0xAD])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0xFFFF, de: 2 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(cpu.mem[0xFFFF]).toBe(0xDE);
    expect(cpu.mem[0x0000]).toBe(0xAD);
    expect(cpu.ix).toBe(0x0001);
  });

  it('DE=0 is left to the ROM, which reads the flag byte and stops there', () => {
    // LD-MARKER tests DE before it looks at the flag, so nothing is compared
    // and the flag itself ends up as the parity ("Tape Test" block 01).
    const tape = new TapeStub([makeDataBlock(0xFF, [])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 0 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
    expect([cpu.ix, cpu.pc, tape.consumed]).toEqual([0x8000, 0x056C, 0]);
  });

  it('reads expected flag from A_ and carry from F_ (not main regs)', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [0x99])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x4000, de: 1 });
    cpu.a = 0x02;
    cpu.f = 0;     // no main-F carry
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(cpu.mem[0x4000]).toBe(0x99);
  });
});

describe('trapTapeLoad — VERIFY success (carry=0 in F_)', () => {
  it('succeeds without writing to memory', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [0xAA, 0xBB, 0xCC])]);
    primeForTrap(cpu, { a: 0xFF, carry: false, ix: 0x8000, de: 3, retAddr: 0xABCD });
    cpu.mem.set([0xAA, 0xBB, 0xCC], 0x8000);
    cpu.write8 = () => { throw new Error('VERIFY wrote to memory'); };
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(cpu.ix).toBe(0x8003);
    expect(cpu.de).toBe(0);
    expect(cpu.pc).toBe(0x05E2);
    expect(cpu.getFlag(Z80.FLAG_C)).toBe(true);
  });

  it('declines when memory differs, so the ROM stops at the byte that does', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [0xAA, 0xBB, 0xCC])]);
    primeForTrap(cpu, { a: 0xFF, carry: false, ix: 0x8000, de: 3 });
    cpu.mem.set([0xAA, 0xBB, 0xCD], 0x8000);
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
    expect([cpu.ix, cpu.de, cpu.pc, tape.consumed]).toEqual([0x8000, 3, 0x056C, 0]);
  });

  it('verify with no block declines (same as LOAD)', () => {
    const tape = new TapeStub([]);
    primeForTrap(cpu, { a: 0xFF, carry: false, ix: 0, de: 3 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
  });

  it('verify with flag mismatch declines', () => {
    const tape = new TapeStub([makeDataBlock(0x00, [1])]);
    primeForTrap(cpu, { a: 0xFF, carry: false, ix: 0, de: 1 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
  });

  it('verify with a block shorter than DE declines', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [1, 2])]);
    primeForTrap(cpu, { a: 0xFF, carry: false, ix: 0, de: 5 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
  });
});

// ── Stack and IFF behaviour ───────────────────────────────────────────────

describe('trapTapeLoad — stack and IFF behaviour', () => {
  it('leaves the 0x053F push and the caller return on the stack, lands on $05E2', () => {
    // The trap no longer pops by hand: it lands PC on the ROM's own bare RET
    // at $05E2 and leaves the stack exactly as LD-BYTES left it — [$053F]
    // [caller]. Executing that RET pops $053F and jumps into SA/LD-RET,
    // which restores the border, checks BREAK, does EI, then itself RETs to
    // the caller — so SA/LD-RET always runs when a normal entry stacked it.
    const tape = new TapeStub([makeDataBlock(0xFF, [1])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0, de: 1, retAddr: 0x1357, sp: 0xF000 });
    const spBefore = cpu.sp;
    trapTapeLoad(cpu, tape as any);
    expect(cpu.pc).toBe(0x05E2);
    expect(cpu.sp).toBe(spBefore);
    expect(cpu.read16(cpu.sp)).toBe(0x053F);
    expect(cpu.read16((cpu.sp + 2) & 0xFFFF)).toBe(0x1357);
  });

  it('partial entry (no 0x053F on stack) still lands on $05E2, leaving a single pop for the caller', () => {
    // Loaders such as Solseed CALL straight into LD-BYTES at $0562, *after*
    // the PUSH HL at $0561, so the $053F filler is never stacked — the top
    // word is already the caller's return address. The RET at $05E2 pops it
    // directly, same as any other RET. The trap doesn't need to distinguish
    // the two cases any more — the ROM's own RET handles either stack shape.
    const tape = new TapeStub([makeDataBlock(0xFF, [0x42])]);
    cpu.sp = 0xF000;
    cpu.push16(0xAEC3);            // ONLY the direct caller's return address
    cpu.pc = 0x056C;
    cpu.a_ = 0xFF;
    cpu.f_ |= Z80.FLAG_C;
    cpu.ix = 0x8000;
    cpu.de = 1;
    const spBefore = cpu.sp;
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(cpu.mem[0x8000]).toBe(0x42);
    expect(cpu.pc).toBe(0x05E2);
    expect(cpu.sp).toBe(spBefore);
    expect(cpu.read16(cpu.sp)).toBe(0xAEC3);
    expect(cpu.getFlag(Z80.FLAG_C)).toBe(true);
  });

  it('does NOT touch IFF1/IFF2 on success (caller does its own EI)', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [1])]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0, de: 1 });
    cpu.iff1 = false;
    cpu.iff2 = false;
    trapTapeLoad(cpu, tape as any);
    expect(cpu.iff1).toBe(false);
    expect(cpu.iff2).toBe(false);
  });

  it('does NOT touch IFF1/IFF2 on decline', () => {
    const tape = new TapeStub([]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0, de: 0 });
    cpu.iff1 = false;
    cpu.iff2 = false;
    trapTapeLoad(cpu, tape as any);
    expect(cpu.iff1).toBe(false);
    expect(cpu.iff2).toBe(false);
  });

  it('does NOT touch SP on decline', () => {
    const tape = new TapeStub([]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0, de: 100, sp: 0xF000 });
    const spBefore = cpu.sp;
    trapTapeLoad(cpu, tape as any);
    expect(cpu.sp).toBe(spBefore);
  });
});

// ── Multiple sequential calls (caller pattern) ───────────────────────────

describe('trapTapeLoad — sequential loads consume blocks in order', () => {
  it('two LOAD calls drain the queue', () => {
    const tape = new TapeStub([
      makeDataBlock(0xFF, [0xA1, 0xA2]),
      makeDataBlock(0xFF, [0xB1, 0xB2]),
    ]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 2 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(Array.from(cpu.mem.slice(0x8000, 0x8002))).toEqual([0xA1, 0xA2]);

    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x9000, de: 2 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(Array.from(cpu.mem.slice(0x9000, 0x9002))).toEqual([0xB1, 0xB2]);
    expect(tape.consumed).toBe(2);
  });

  it('a declining trap leaves the block for the next call to consume', () => {
    const tape = new TapeStub([makeDataBlock(0xFF, [1, 2, 3])]);
    // First call: length mismatch → decline, block stays
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 10 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(false);
    expect(tape.consumed).toBe(0);
    // Second call with matching DE: succeeds
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0x8000, de: 3 });
    expect(trapTapeLoad(cpu, tape as any)).toBe(true);
    expect(tape.consumed).toBe(1);
  });
});

// ── Type narrowing safety ────────────────────────────────────────────────

describe('trapTapeLoad — non-DataBlock inputs', () => {
  it('null peek declines cleanly without throwing', () => {
    const tape = new TapeStub([]);
    primeForTrap(cpu, { a: 0xFF, carry: true, ix: 0, de: 0 });
    expect(() => trapTapeLoad(cpu, tape as any)).not.toThrow();
  });
});

const _typeProbe: TapeBlock | null = null;
void _typeProbe;
