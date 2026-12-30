/**
 * The 8244/8245's sound, from Boris 4.10 and the behaviour noted in MAME's i8244
 * driver: a 24-bit pattern shifted every 16 or 4 lines, bit 0 of $A9 first.
 */

import { describe, it, expect } from 'vitest';
import { ChannelNotes } from '@/cores/channel-notes.ts';
import { NTSC_TIMING, PAL_TIMING } from '@/machines/videopac/constants.ts';
import { VdcSound } from '@/machines/videopac/vdc-sound.ts';
import { CTRL_SOUND_IRQ, Vdc } from '@/machines/videopac/vdc.ts';

const LINE = 456;
const HALF_DOT_HZ = 17_734_476 * 2 / 5;

function make() {
  const sound = new VdcSound(HALF_DOT_HZ, LINE);
  sound.reset(0);
  const load = (a: number, b: number, c: number, control: number): void => {
    [a, b, c, control].forEach((val, i) => sound.write(0xA7 + i, val, 0));
  };
  /** The level after each of `count` shifts, `lines` lines apart. */
  const levels = (count: number, lines: number): number[] => Array.from({ length: count }, (_, i) => {
    sound.runTo((i + 1) * lines * LINE);
    return sound.level;
  });
  return { sound, load, levels };
}

describe('8245 sound', () => {
  it('plays $A9 first, bit 0 first, then $A8 and $A7, and goes round', () => {
    const { load, levels } = make();
    load(0x80, 0x01, 0x05, 0xAF);
    const ones = levels(30, 4).flatMap((v, i) => (v > 0 ? [i] : []));
    expect(ones).toEqual([0, 2, 8, 23, 24, 26]);
  });

  it('shifts every 16 lines unless bit 5 is set', () => {
    const { sound, load } = make();
    load(0, 0, 0x01, 0x8F);
    sound.runTo(15 * LINE);
    expect(sound.level).toBe(0);
    sound.runTo(16 * LINE);
    expect(sound.level).toBe(1);
    sound.runTo(32 * LINE);
    expect(sound.level).toBe(0);
  });

  it('has sixteen volumes, and is silent with bit 7 clear', () => {
    const { sound, load } = make();
    load(0xFF, 0xFF, 0xFF, 0xA5);
    sound.runTo(4 * LINE);
    expect(sound.level).toBeCloseTo(5 / 15);
    sound.write(0xAA, 0x2F, 4 * LINE);
    expect(sound.level).toBe(0);
  });

  it('feeds noise back from bits 0 and 5, to bits 15 and 23', () => {
    const { sound, load } = make();
    // Bit 0 set, bit 5 clear: 1 goes in at both.
    load(0, 0, 0x01, 0xBF);
    sound.runTo(4 * LINE);
    expect(sound.pattern).toBe(0x808000);
    // Both set: they cancel, and bit 16, coming down to 15, is lost.
    load(0x01, 0x00, 0x21, 0xBF);
    sound.runTo(8 * LINE);
    expect(sound.pattern).toBe(0x000010);
  });

  it('makes a tone of the right pitch and reports the same note', () => {
    const { sound, load } = make();
    load(0xCC, 0xCC, 0xCC, 0xAF);
    // Two low, two high: line rate ÷ 4 ÷ 4 = 15556.6 / 16 = 972.3 Hz.
    const notes = new ChannelNotes();
    sound.channels.notes!(notes, 0);
    expect(notes.hz[0]).toBeCloseTo(972.3, 0);
    const out: number[] = [];
    // A second, in pieces small enough for the queue.
    for (let i = 1; i <= 441; i++) {
      sound.runTo(Math.round(HALF_DOT_HZ * i / 441));
      for (let j = 0; j < 100; j++) out.push(sound.generateSampleStereo().left);
    }
    const middle = Math.max(...out) / 2;
    const rises = out.filter((v, i) => i > 0 && out[i - 1] <= middle && v > middle).length;
    expect(Math.abs(rises - 972.3)).toBeLessThanOrEqual(2);
  });

  it('gives no pitch for noise or a level that never changes', () => {
    const { sound, load } = make();
    const notes = new ChannelNotes();
    load(0x12, 0x34, 0x56, 0xBF);
    sound.channels.notes!(notes, 0);
    expect([notes.hz[0], notes.noise[0]]).toEqual([0, 1]);
    load(0xFF, 0xFF, 0xFF, 0xAF);
    sound.channels.notes!(notes, 0);
    expect(notes.level[0]).toBe(0);
  });

  it.each([[PAL_TIMING, 0x04], [NTSC_TIMING, 0x00]])('interrupts after 24 shifts on an 8245 only (case %#)', (timing, status) => {
    const vdc = new Vdc(timing);
    vdc.write(0xA0, CTRL_SOUND_IRQ, 0);
    vdc.write(0xAA, 0xAF, 0);
    vdc.write(0xA9, 0x01, 0);
    vdc.runTo(95 * timing.halfDotsPerLine);
    expect(vdc.irq).toBe(false);
    // 24 shifts of 4 lines, the last as line 95 is blanked.
    vdc.runTo(96 * timing.halfDotsPerLine);
    expect(vdc.irq).toBe(status !== 0);
    expect(vdc.read(0xA1, 96 * timing.halfDotsPerLine) & 0x04).toBe(status);
    expect(vdc.irq).toBe(false);
  });
});
