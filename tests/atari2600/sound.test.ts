/**
 * TIA sound. The waveforms are the table in Atari's Stella Programmer's Guide
 * (Steve Wright, 1979), "Audio Control Registers", which gives each AUDC as
 * dividers and 4-, 5- and 9-bit polynomial counters: their lengths follow.
 */

import { describe, expect, it } from 'vitest';
import { shiftSound, TiaSound } from '@/machines/atari2600/tia-sound.ts';

const AUDC0 = 0x15, AUDF0 = 0x17, AUDV0 = 0x19;
const LINE = 228;

/** The output of `audc` over `count` divided ticks, once it has settled. */
function wave(audc: number, count: number): boolean[] {
  let state = 0;
  for (let i = 0; i < 1000; i++) state = shiftSound(state, audc);
  return Array.from({ length: count }, () => { state = shiftSound(state, audc); return (state & 0x100) !== 0; });
}

function period(audc: number): number {
  const out = wave(audc, 1400);
  for (let n = 1; n <= 700; n++) if (out.every((v, i) => i < n || v === out[i - n])) return n;
  return -1;
}

describe('waveforms', () => {
  it.each([
    [0, 1, 'held high'], [1, 15, '4-bit polynomial'], [2, 465, 'divide by 15 (31) into the 4-bit'],
    [3, 465, '5-bit into 4-bit'], [4, 2, 'divide by 2'], [5, 2, 'divide by 2'], [6, 31, 'divide by 31'],
    [7, 31, '5-bit into divide by 2'], [8, 511, '9-bit polynomial'], [9, 31, '5-bit polynomial'],
    [10, 31, 'divide by 31'], [11, 1, 'held high'], [12, 6, 'divide by 6'], [13, 6, 'divide by 6'],
    [14, 93, 'divide by 93'], [15, 93, '5-bit into divide by 6'],
  ])('AUDC %i repeats every %i ticks (%s)', (audc, ticks) => {
    expect(period(audc)).toBe(ticks);
  });

  it('holds AUDC 0 and 11 high, so volume alone is heard', () => {
    expect(wave(0, 50)).not.toContain(false);
    expect(wave(11, 50)).not.toContain(false);
  });

  it('is uneven when divided by 31: 18 ticks one way and 13 the other', () => {
    const high = wave(6, 31).filter(Boolean).length;
    expect([13, 18]).toContain(high);
    const out = wave(6, 62);
    expect(out.filter((v, i) => i > 0 && i <= 31 && v !== out[i - 1]).length, 'changes a cycle').toBe(2);
  });
});

/** The colour clocks, to `end`, after which channel 0's output has changed. */
function changes(sound: TiaSound, end: number): number[] {
  const out: number[] = [];
  let was = sound.high(0);
  for (let clock = sound.now + 1; clock <= end; clock++) {
    sound.advanceTo(clock);
    if (sound.high(0) !== was) { was = !was; out.push(clock); }
  }
  return out;
}

function playing(audc: number, audf: number): { sound: TiaSound; regs: Uint8Array } {
  const regs = new Uint8Array(64);
  regs[AUDC0] = audc; regs[AUDF0] = audf; regs[AUDV0] = 15;
  const sound = new TiaSound(regs, 3_579_545);
  sound.reset(0);
  return { sound, regs };
}

describe('clocking', () => {
  it('ticks twice a line, at colour clocks 36 and 148', () => {
    const { sound } = playing(4, 0);
    // The first two lines fill the shift register.
    const settled = changes(sound, 5 * LINE).filter(c => c > 2 * LINE);
    expect(settled.map(c => c % LINE)).toEqual([36, 148, 36, 148, 36, 148]);
  });

  it('passes one tick in AUDF + 1', () => {
    const { sound } = playing(4, 2);
    const settled = changes(sound, 20 * LINE).slice(2);
    // Three ticks apart is a line and a half: 264 clocks from 36 to 148 and 340 - 148 the other way.
    const gaps = new Set(settled.slice(1).map((c, i) => c - settled[i]));
    expect([...gaps].sort((a, b) => a - b)).toEqual([LINE + 112, LINE + 116]);
  });

  it('lets a divider that AUDF drops below run round its five bits', () => {
    const { sound, regs } = playing(4, 0);
    sound.advanceTo(5 * LINE);
    regs[AUDF0] = 31;
    sound.advanceTo(7 * LINE + 100);
    // Five ticks later the counter is at 5. It misses the 2 it is to match, so it
    // takes 26 more to 31, one to 0, two to 2, and then passes one on: the 30th,
    // when the next is the second of line 7.
    regs[AUDF0] = 2;
    expect(changes(sound, 40 * LINE)[0]).toBe(22 * LINE + 36);
  });

  it('takes its line from an RSYNC', () => {
    const { sound } = playing(4, 0);
    sound.advanceTo(4 * LINE + 50);
    sound.restartLine(4 * LINE + 50);
    expect(changes(sound, 4 * LINE + 50 + 200)).toEqual([4 * LINE + 50 + 36, 4 * LINE + 50 + 148]);
  });
});

describe('level', () => {
  /** The steady level of both channels held high at these volumes. */
  function level(v0: number, v1: number): number {
    const regs = new Uint8Array(64);
    regs[AUDV0] = v0; regs[AUDV0 + 1] = v1;
    const sound = new TiaSound(regs, 3_579_545);
    sound.setSampleRate(44_100);
    sound.reset(0);
    sound.advanceTo(100 * LINE);
    let last = 0;
    for (let i = 0; i < 270; i++) last = sound.generateSampleStereo().left;
    return last;
  }

  it('is the volume, both channels alike, up to 1 for the two at full', () => {
    expect(level(15, 15)).toBeCloseTo(1, 6);
    expect(level(15, 0)).toBeCloseTo(0.5, 6);
    expect(level(0, 3)).toBeCloseTo(0.1, 6);
    expect(level(0xF0, 0), 'the top four bits are not connected').toBe(0);
  });
});
