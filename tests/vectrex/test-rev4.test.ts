/**
 * GCE's Test Rev. 4 cartridge, "Distortion 2", against real hardware.
 *
 * The screen draws 16 rectangles, vector size (254, 240), at scales 65..125
 * in steps of 4. On a real Vectrex they show "mystery gaps" of sizes
 * 3,0,4,1,5,2,6,3,0,4,1,5,2,6,3,0 in that order of scale (Prof. Peer
 * Johannsen, "Vectrex Test Rev. 4", vectrex_lab/projects/test_rev4 at
 * itwww.hs-pforzheim.de).
 *
 * The cause, per Malban (vide.malban.de, 20 Feb 2019 and 15 Mar 2022): each
 * line ends in a `BITB <$0D / BEQ` loop waiting for T1. That loop is 7 cycles
 * a round, so it notices the timeout 0..6 cycles late depending on the
 * scale. The cart then blanks the beam by writing $00 to the shift
 * register. ~BLANK reacts faster than ~RAMP stops, so the sooner the loop
 * notices, the more of the line's end is drawn dark: one cycle sooner, one
 * cycle more gap.
 *
 * What this pins down is the CPU and VIA side of that: the cycle at which
 * the cart leaves the wait loop, after starting T1, minus the scale. Adding
 * the hardware gap to it must give the same number for every rectangle.
 * That holds only if T1's timeout as the CPU sees it, the loop's cycle
 * counts and the cart's setup all match the hardware. The analogue board's
 * delays do not enter it.
 *
 * The cart and system ROM are not committed: they are read from
 * `mcp/.cache/vectrex/carts/7297e815.bin` ("Test rev4 (1982)(GCE)(proto)",
 * CRC32 7297e815, from the project's library) and
 * `mcp/.cache/vectrex-system.rom` (CRC32 ba13fb57), and the test skips
 * without them.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { VectrexMachine } from '@/machines/vectrex/vectrex-machine.ts';

const ROM_PATH = join(process.cwd(), 'mcp', '.cache', 'vectrex-system.rom');
const CART_PATH = join(process.cwd(), 'mcp', '.cache', 'vectrex', 'carts', '7297e815.bin');
const HAVE_FILES = existsSync(ROM_PATH) && existsSync(CART_PATH);

/** Johannsen's gap sizes, by scale 65, 69, ..., 125. */
const HARDWARE_GAPS = [3, 0, 4, 1, 5, 2, 6, 3, 0, 4, 1, 5, 2, 6, 3, 0];

// Addresses in the cart (from its own code).
/** The test the menu shows: 2 × its number. Distortion 2 is the 12th, $16. */
const TEST_INDEX = 0xC885;
const DISTORTION_2 = 0x16;
/** Distortion 2's per-rectangle loop head (`LDA #$CE`); the scale, + 4, is in $C890. */
const RECT_LOOP = 0x0649;
const RECT_SCALE = 0xC890;
/** The line routine's `STB <$05` (T1 high: start the timer), and the
 *  `NOP` after its `BITB <$0D / BEQ` wait loop. */
const T1_START = 0x0A19;
const LOOP_EXIT = 0x0A22;

describe.skipIf(!HAVE_FILES)('Test Rev. 4, Distortion 2 (Johannsen\'s mystery gaps)', () => {
  it('leaves the T1 wait loop in the phase that gives the hardware\'s gaps', () => {
    const m = new VectrexMachine('vectrex', null);
    m.loadROM(new Uint8Array(readFileSync(ROM_PATH)));
    m.memory.cart.insert(new Uint8Array(readFileSync(CART_PATH)), 'test-rev4.bin');
    m.reset();

    // Past the executive's logo, then button 4 steps through the tests.
    m.runUntil(700);
    for (let i = 0; i < 20 && m.memory.readByte(TEST_INDEX) !== DISTORTION_2; i++) {
      m.setButton(0, 4, true); m.runUntil(4);
      m.setButton(0, 4, false); m.runUntil(4);
    }
    expect(m.memory.readByte(TEST_INDEX)).toBe(DISTORTION_2);

    // One pass of the 16 rectangles. For the first line of each, the cycles
    // from the start of the T1 write to leaving the loop, less the scale.
    const limit = m.cpu.tStates + 10 * 30000;
    while (m.cpu.pc !== RECT_LOOP && m.cpu.tStates < limit) m.stepInstruction();
    const byScale = new Map<number, number>();
    let scale = -1;
    let t1At = -1;
    while (byScale.size < 16 && m.cpu.tStates < limit) {
      const pc = m.cpu.pc;
      if (pc === RECT_LOOP) { scale = m.memory.readByte(RECT_SCALE) - 4; t1At = -1; }
      if (pc === T1_START && t1At < 0) t1At = m.cpu.tStates;
      if (pc === LOOP_EXIT && t1At >= 0 && !byScale.has(scale)) byScale.set(scale, m.cpu.tStates - t1At - scale);
      m.stepInstruction();
    }

    const scales = [...byScale.keys()].sort((a, b) => a - b);
    expect(scales).toEqual(Array.from({ length: 16 }, (_, i) => 65 + 4 * i));
    const sums = scales.map((s, i) => byScale.get(s)! + HARDWARE_GAPS[i]);
    expect(sums).toEqual(Array(16).fill(sums[0]));
  });
});
