/**
 * The TED's two voices, against Levente Harsfalvi's measurements of a real
 * Plus/4 (plus4world.powweb.com/ma.php?maid=1550):
 *
 *   f = single clock / 8 / (1024 - ((frequency + 1) & 1023))
 *
 * where the single clock is half the 1.77 MHz the chip is run at here, and
 * a frequency of $3FE stops the oscillator with its output fully on.
 */

import { describe, it, expect } from 'vitest';
import { TedSound } from '@/machines/plus4/ted-sound.ts';

const PAL = 1_773_447;

/** Voice 1 or 2 alone at full volume, putting out a sample a clock. */
function ted(voice: 1 | 2, frequency: number): { regs: Uint8Array; next: () => number } {
  const regs = new Uint8Array(0x40);
  regs[voice === 1 ? 0x0E : 0x0F] = frequency & 0xFF;
  regs[voice === 1 ? 0x12 : 0x10] = frequency >> 8;
  regs[0x11] = (voice === 1 ? 0x10 : 0x20) | 8;
  const chip = new TedSound(regs, PAL);
  chip.setSampleRate(PAL);
  let t = 0;
  return { regs, next: () => { chip.advanceTo(++t); return chip.generateSampleStereo().left; } };
}

/** The pitch heard, from the time between two rising edges. */
function pitch(voice: 1 | 2, frequency: number): number {
  const { next } = ted(voice, frequency);
  const rises: number[] = [];
  let last = next();
  for (let t = 1; rises.length < 3; t++) {
    const now = next();
    if (now > last) rises.push(t);
    last = now;
  }
  return PAL / (rises[2] - rises[1]);
}

describe('TED voices', () => {
  it.each<[number, number]>([
    [0, 108.3],        // the bottom of the ordinary range: 1023 counts
    [770, 438.1],      // the A the Plus/4's manual gives
    [897, 879.7],      // an octave up
    [1023, 108.2],     // wraps to the full 1024
  ])('plays frequency %i at %f Hz', (frequency, hz) => {
    expect(pitch(1, frequency)).toBeCloseTo(hz, 1);
    expect(pitch(2, frequency)).toBeCloseTo(hz, 1);
  });

  it('stops at $3FE with the output on, so that the volume can play samples', () => {
    const { regs, next } = ted(1, 0x3FE);
    const full = next();
    expect(full).toBeGreaterThan(0);
    for (let t = 0; t < 1000; t++) expect(next()).toBe(full);
    regs[0x11] = 0x10 | 4;
    expect(next()).toBeCloseTo(full / 2, 5);
  });
});
