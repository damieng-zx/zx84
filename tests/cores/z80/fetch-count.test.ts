/**
 * The Z80 core's opcode-fetch counter — the unit an RZX input recording
 * counts frames in. Per the RZX spec it is the number of R-register
 * increments, the interrupt acknowledge excluded. The expected counts below
 * are the documented M1 cycles of each instruction (Zilog manual; Sean Young,
 * "The Undocumented Z80 Documented" §6.1 on R): one per opcode byte or prefix
 * fetched by an M1 cycle, so DDCB/FDCB's displacement and final opcode, read
 * by ordinary memory cycles, do not count.
 */
import { describe, it, expect } from 'vitest';
import { newCpu, load, step } from './_harness.ts';

/** Fetches taken by one instruction at 0. */
function fetchesOf(...bytes: number[]): number {
  const h = newCpu();
  load(h.mem, 0, ...bytes);
  const before = h.cpu.fetches;
  step(h);
  return h.cpu.fetches - before;
}

describe('Z80 opcode-fetch counter', () => {
  it('counts one fetch for an unprefixed instruction, whatever its operands', () => {
    expect(fetchesOf(0x00)).toBe(1);                 // NOP
    expect(fetchesOf(0x3E, 0x12)).toBe(1);           // LD A,n
    expect(fetchesOf(0x21, 0x34, 0x12)).toBe(1);     // LD HL,nn
    expect(fetchesOf(0xDB, 0xFE)).toBe(1);           // IN A,(n)
  });

  it('counts two for CB, ED, DD and FD prefixed instructions', () => {
    expect(fetchesOf(0xCB, 0x07)).toBe(2);           // RLC A
    expect(fetchesOf(0xED, 0x78)).toBe(2);           // IN A,(C)
    expect(fetchesOf(0xDD, 0x21, 0x00, 0x40)).toBe(2); // LD IX,nn
    expect(fetchesOf(0xFD, 0x7E, 0x05)).toBe(2);     // LD A,(IY+5)
  });

  it('counts two for DDCB/FDCB: the displacement and opcode are not M1 fetches', () => {
    expect(fetchesOf(0xDD, 0xCB, 0x05, 0x06)).toBe(2); // RLC (IX+5)
    expect(fetchesOf(0xFD, 0xCB, 0xFF, 0xC6)).toBe(2); // SET 0,(IY-1)
  });

  it('counts every redundant DD/FD prefix as its own fetch', () => {
    expect(fetchesOf(0xDD, 0xDD, 0x00)).toBe(3);
    expect(fetchesOf(0xDD, 0xFD, 0xDD, 0x23)).toBe(4);
  });

  it('counts one fetch for each HALT repeat', () => {
    const h = newCpu();
    load(h.mem, 0, 0x76);                              // HALT
    step(h);                                           // the HALT itself
    expect(h.cpu.halted).toBe(true);
    const before = h.cpu.fetches;
    step(h, 5);
    expect(h.cpu.fetches - before).toBe(5);
  });

  it('does not count the interrupt or NMI acknowledge (R does increment)', () => {
    const h = newCpu();
    h.cpu.iff1 = h.cpu.iff2 = true;
    h.cpu.im = 1;
    const r0 = h.cpu.r;
    const f0 = h.cpu.fetches;
    expect(h.cpu.interrupt()).toBeGreaterThan(0);
    expect(h.cpu.r).toBe((r0 + 1) & 0x7F);
    expect(h.cpu.fetches).toBe(f0);
    h.cpu.nmi();
    expect(h.cpu.fetches).toBe(f0);
  });

  it('is unaffected by LD R,A, which rewrites R', () => {
    const h = newCpu();
    load(h.mem, 0, 0x3E, 0x00, 0xED, 0x4F, 0x00);     // LD A,0; LD R,A; NOP
    const before = h.cpu.fetches;
    step(h, 3);
    expect(h.cpu.r).toBe(1);                           // only the NOP after LD R,A
    expect(h.cpu.fetches - before).toBe(4);            // 1 + 2 + 1
  });

  it('counts a repeating block instruction once per repeat (it re-fetches ED xx)', () => {
    const h = newCpu();
    // LD BC,3; LDIR from 0x100 to 0x200
    load(h.mem, 0, 0x01, 0x03, 0x00, 0x21, 0x00, 0x01, 0x11, 0x00, 0x02, 0xED, 0xB0);
    step(h, 3);
    const before = h.cpu.fetches;
    step(h, 3);                                        // three LDIR iterations
    expect(h.cpu.pc).toBe(11);
    expect(h.cpu.fetches - before).toBe(6);
  });
});
