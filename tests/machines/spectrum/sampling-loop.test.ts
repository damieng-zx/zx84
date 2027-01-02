/**
 * Which loops edge loading may skip through, judged from their code alone.
 * Expected values come from the Z80's published instruction set: what each
 * instruction reads, sets and how many opcode fetches it makes.
 */

import { describe, expect, it } from 'vitest';
import { readLoop, sameCode } from '@/machines/spectrum/sampling-loop.ts';

/** A pass written as instructions in the order they run, the first at `from`,
 *  each following the last and the final one jumping back. Rotated to start
 *  after the port read, as the caller records it. */
function pass(from: number, code: number[][]): { mem: Uint8Array; pcs: number[] } {
  const mem = new Uint8Array(0x10000);
  const pcs: number[] = [];
  let at = from;
  for (const bytes of code) { mem.set(bytes, at); pcs.push(at); at += bytes.length; }
  const read = code.findIndex((b) => b[0] === 0xDB || (b[0] === 0xED && (b[1] & 0xC7) === 0x40));
  return { mem, pcs: [...pcs.slice(read + 1), ...pcs.slice(0, read + 1)] };
}

const IN_A = [0xDB, 0xFE], LD_A_7F = [0x3E, 0x7F], RRA = [0x1F], XOR_C = [0xA9], AND_20 = [0xE6, 0x20];
const INC_B = [0x04], RET_Z = [0xC8], RET_NC = [0xD0];
/** JR Z back over `n` bytes, itself included. */
const jrZ = (n: number): number[] => [0x28, 256 - n];

/** The 48K ROM's loop at 05ED. */
const LD_SAMPLE = [INC_B, RET_Z, LD_A_7F, IN_A, RRA, RET_NC, XOR_C, AND_20, jrZ(13)];

/** The ROM's loop with `extra` put in after the port read. */
function withExtra(extra: number[]): ReturnType<typeof readLoop> {
  const { mem, pcs } = pass(0x8000, [INC_B, RET_Z, LD_A_7F, IN_A, extra, RRA, RET_NC, XOR_C, AND_20, jrZ(13 + extra.length)]);
  return readLoop(mem, pcs);
}

describe('readLoop', () => {
  it('reads the 48K ROM\'s LD-SAMPLE', () => {
    const { mem, pcs } = pass(0x05ED, LD_SAMPLE);
    const loop = readLoop(mem, pcs)!;
    expect(loop).toMatchObject({
      afterRead: 0x05F3, head: 0x05ED, counter: 0, step: 1, fetches: 9,
      // XOR C reads C, and RRA the carry the last pass left. A, B and the other
      // flags are all set before anything reads them.
      liveBcde: 0x00FF0000, liveHlaf: 0x01,
    });
    expect(loop.path).toEqual([0x05ED, 0x05EE, 0x05EF, 0x05F1, 0x05F3, 0x05F4, 0x05F5, 0x05F6, 0x05F8, 0x05ED]);
  });

  it('accepts a loop that counts down with DJNZ, and one that does not count', () => {
    // IN A,(FE) ; XOR C ; AND 40 ; JR NZ,+2 (not taken) ; DJNZ back
    const down = pass(0x8000, [IN_A, XOR_C, [0xE6, 0x40], [0x20, 0x02], [0x10, 256 - 9]]);
    expect(readLoop(down.mem, down.pcs)).toMatchObject({ counter: 0, step: -1, fetches: 5 });
    const wait = pass(0x8000, [IN_A, XOR_C, AND_20, jrZ(7)]);
    expect(readLoop(wait.mem, wait.pcs)).toMatchObject({ counter: -1, step: 0, fetches: 4 });
  });

  it('counts both fetches of a prefixed instruction', () => {
    // IN A,(C) ; BIT 6,A ; JR Z
    const { mem, pcs } = pass(0x8000, [[0xED, 0x78], [0xCB, 0x77], jrZ(6)]);
    expect(readLoop(mem, pcs)).toMatchObject({ fetches: 5, liveBcde: 0xFFFF0000 | 0, liveHlaf: 0 });
  });

  it.each<[string, number[]]>([
    ['LD (HL),A', [0x77]],
    ['LD (nn),A', [0x32, 0x00, 0x90]],
    ['LD A,(HL)', [0x7E]],
    ['OUT (FE),A', [0xD3, 0xFE]],
    ['LD A,R', [0xED, 0x5F]],
    ['PUSH AF', [0xF5]],
    ['EX AF,AF\'', [0x08]],
    ['EXX', [0xD9]],
    ['EI', [0xFB]],
    ['HALT', [0x76]],
    ['a second count, INC D', [0x14]],
    ['a second count of B', [0x04]],
    ['the counter copied, LD D,B', [0x50]],
    ['the counter set, LD B,n', [0x06, 0x00]],
    ['the counter added, ADD A,B', [0x80]],
    ['the counter shifted, SRL B', [0xCB, 0x38]],
    ['a bit of the counter set, SET 0,B', [0xCB, 0xC0]],
    ['a second port read', [0xDB, 0x1F]],
    ['an index prefix', [0xDD, 0x24]],
  ])('refuses %s', (_, bytes) => {
    expect(withExtra([0x00])).not.toBeNull();               // a NOP there is no trouble
    expect(withExtra(bytes)).toBeNull();
  });

  it('refuses a test of the count\'s sign or parity, until other flags replace it', () => {
    const RET_M = [0xF8], RET_PE = [0xE8], OR_A = [0xB7];
    const code = (...after: number[][]): number[][] => {
      const size = after.reduce((n, b) => n + b.length, 0);
      return [INC_B, ...after, LD_A_7F, IN_A, XOR_C, AND_20, jrZ(10 + size)];
    };
    const read = (c: number[][]): unknown => { const p = pass(0x8000, c); return readLoop(p.mem, p.pcs); };
    expect(read(code(RET_Z))).not.toBeNull();
    expect(read(code(RET_M))).toBeNull();
    expect(read(code(RET_PE))).toBeNull();
    expect(read(code(OR_A, RET_M))).not.toBeNull();
    // RES leaves the flags alone, so the sign is still the count's.
    expect(read(code([0xCB, 0x87], RET_M))).toBeNull();     // RES 0,A
  });

  it('refuses a port read whose address is the count', () => {
    // INC B ; IN A,(C) ; AND 40 ; JR Z: B picks the keys read.
    const { mem, pcs } = pass(0x8000, [INC_B, [0xED, 0x78], [0xE6, 0x40], jrZ(7)]);
    expect(readLoop(mem, pcs)).toBeNull();
  });

  it('refuses a pass with something else run in the middle of it', () => {
    const { mem, pcs } = pass(0x8000, LD_SAMPLE);
    expect(readLoop(mem, pcs)).not.toBeNull();
    // An interrupt whose handler is NOP ; NOP, then back.
    expect(readLoop(mem, [...pcs.slice(0, 3), 0x0038, 0x0039, ...pcs.slice(3)])).toBeNull();
    // RET Z taken: the instruction after it is not the next one run.
    expect(readLoop(mem, pcs.filter((pc) => pc !== 0x8002))).toBeNull();
  });
});

describe('sameCode', () => {
  it('notices any byte of the loop changing, operands too, and nothing outside it', () => {
    const { mem, pcs } = pass(0x8000, LD_SAMPLE);
    const loop = readLoop(mem, pcs)!;
    expect(sameCode(loop, mem)).toBe(true);
    mem[0x7FFF] ^= 1; mem[0x800D] ^= 1;                     // either side of its 13 bytes
    expect(sameCode(loop, mem)).toBe(true);
    for (let at = 0x8000; at < 0x800D; at++) {
      mem[at] ^= 0x80;
      expect(sameCode(loop, mem), at.toString(16)).toBe(false);
      mem[at] ^= 0x80;
    }
  });
});
