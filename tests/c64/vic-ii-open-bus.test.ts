/**
 * What a read that no chip answers finds on the C64's data bus: the byte the
 * VIC-II fetched in the first half of the same cycle.
 *
 * The addresses come from Christian Bauer's "The MOS 6567/6569 video controller
 * (VIC-II)", sections 3.6.3 (timing of a raster line) and 3.13 (DRAM refresh):
 * on a 6569 sprites 3-7 have cycles 1-10, two each; refresh has 11-15; the
 * g-accesses 16-55; 56 and 57 are idle; sprites 0-2 have 58-63. A sprite's
 * first cycle reads its pointer (screen + $3F8 + n) whether it is on or not;
 * the second reads data only while its DMA is on, and is idle otherwise. Idle
 * accesses are at $3FFF ($39FF with ECM). The refresh counter is $FF at the
 * start of a frame and goes down by one a read, at $3F00-$3FFF.
 */

import { describe, it, expect } from 'vitest';
import { VicII } from '@/cores/vic-ii.ts';
import { C64Machine } from '@/machines/c64/c64-machine.ts';
import { C64_PALETTE } from '@/machines/c64/palette.ts';
import { c64Timing } from '@/machines/c64/constants.ts';

/** A VIC-II whose memory remembers the last address read. Screen at $0400. */
function rig(line: number, d011 = 0x0B): { vic: VicII; at: (bauerCycle: number) => number } {
  let last = -1;
  const vic = new VicII(
    { vicRead: (a) => { last = a; return 0; }, colorRam: new Uint8Array(0x400) },
    c64Timing(false), C64_PALETTE,
  );
  vic.write(0x11, d011, 0);
  vic.write(0x18, 0x14, 0);
  vic.startLine(line, 0);
  return { vic, at: (cycle) => { last = -1; vic.phi1(cycle - 1); return last; } };
}

describe('VIC-II first-half accesses on a 6569', () => {
  it('reads the sprite pointers, 3-7 at the start of the line and 0-2 at the end', () => {
    const { at } = rig(10);
    expect([1, 3, 5, 7, 9].map(at)).toEqual([0x07FB, 0x07FC, 0x07FD, 0x07FE, 0x07FF]);
    expect([58, 60, 62].map(at)).toEqual([0x07F8, 0x07F9, 0x07FA]);
  });

  it('idles in the data cycles of sprites that are off, and in cycles 56 and 57', () => {
    const { at } = rig(10);
    expect([2, 10, 56, 57, 59, 63].map(at)).toEqual(Array(6).fill(0x3FFF));
  });

  it('idles at $39FF with ECM set', () => {
    expect(rig(10, 0x4B).at(56)).toBe(0x39FF);
  });

  it('refreshes five rows a line, counting down from $FF at line 0', () => {
    expect([11, 12, 13, 14, 15].map(rig(0).at)).toEqual([0x3FFF, 0x3FFE, 0x3FFD, 0x3FFC, 0x3FFB]);
    expect(rig(1).at(11)).toBe(0x3FFA);
    expect(rig(52).at(11)).toBe(0x3FFB);          // 260 reads on: wrapped to $FB
  });

  it('carries on into the next line for an instruction that overruns this one', () => {
    const { at } = rig(10);
    expect(at(64)).toBe(0x07FB);
    expect(at(63 + 11)).toBe(rig(11).at(11));
  });

  it('reads the middle byte of a sprite that is on in its second cycle', () => {
    const mem = new Uint8Array(0x4000);
    mem[0x07F8] = 0x20;                            // sprite 0's data at $0800
    mem.set([0x11, 0x22, 0x33], 0x0800);
    const timing = c64Timing(false);
    const vic = new VicII({ vicRead: (a) => mem[a], colorRam: new Uint8Array(0x400) }, timing, C64_PALETTE);
    vic.write(0x18, 0x14, 0);
    vic.write(0x15, 0x01, 0);
    vic.write(0x01, 100, 0);
    vic.startLine(100, 0);
    vic.loadCounters();
    vic.spriteRowAdvance();
    vic.spriteDmaCheck();
    vic.endOfLineFetches();
    expect(vic.phi1(57)).toBe(0x20);
    expect(vic.phi1(58)).toBe(0x22);
  });
});

/** Barry McGuigan World Championship Boxing reads the sixteen bytes at $DE00
 *  over and over, and wipes itself when they never change, taking that for a
 *  copier cartridge. */
describe('C64 reads of the empty expansion port', () => {
  function sample(addr: number): Set<number> {
    const m = new C64Machine('c64', null);
    m.reset();
    m.memory.writeByte(0xD018, 0x14);
    // LDX #0 ; loop: LDA addr ; STA $C100,X ; NOP ; INX ; BNE loop ; JMP *
    m.memory.ram.set([0xA2, 0x00, 0xAD, addr & 0xFF, addr >> 8, 0x9D, 0x00, 0xC1, 0xEA, 0xE8, 0xD0, 0xF6, 0x4C, 0x0C, 0xC0], 0xC000);
    for (let i = 0; i < 0x100; i++) m.memory.ram[0x3F00 + i] = i;     // the refresh reads tell
    m.cpu.pc = 0xC000;
    m.cpu.p |= 0x04;
    m.tick();
    return new Set(m.memory.ram.subarray(0xC100, 0xC200));
  }

  it('see the bytes the VIC-II is fetching, at $DE00 and at $DF00', () => {
    expect(sample(0xDE00).size).toBeGreaterThan(8);
    expect(sample(0xDF00).size).toBeGreaterThan(8);
  });

  it('see only the high nibble of them in colour RAM', () => {
    const m = new Set([...sample(0xD800)].map((v) => v & 0x0F));
    expect(m.size).toBe(1);
    expect(new Set([...sample(0xD800)].map((v) => v >> 4)).size).toBeGreaterThan(1);
  });
});
