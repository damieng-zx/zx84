/**
 * Dave's sound, timers and interrupts, against Intelligent Software's "DPC
 * Sound Chip" specification (DPC/Dave/1 issue 5) and the additions to it in the
 * Hungarian EXOS 2.1 technical manual (ep128.hu), which work an example of the
 * distortion through and give the polynomial counters' feedback bits.
 *
 * One tick is 16 T-states (250 kHz). With volume 63 on one channel alone its
 * output bit is a sample of 0.25 or 0.
 */

import { describe, it, expect } from 'vitest';
import { Dave } from '@/machines/enterprise/dave.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const TONE0 = 0, TONE2 = 2, NOISE = 3;

function dave(regs: Record<number, number> = {}): Dave {
  const d = new Dave();
  d.reset();
  for (const [reg, value] of Object.entries(regs)) d.write(Number(reg), value);
  return d;
}

/** The output bit of one channel after each of `n` ticks. */
function bits(d: Dave, channel: number, n: number): number[] {
  for (let ch = 0; ch < 4; ch++) d.write(8 + ch, ch === channel ? 63 : 0);
  d.advance(16, false);                                   // up to the first tick
  d.generateSampleStereo();
  return Array.from({ length: n }, () => {
    d.advance(16, true);
    return d.generateSampleStereo().left * 4;
  });
}

/** The smallest period `b` repeats with, or 0 if none up to half its length. */
function period(b: number[]): number {
  for (let p = 1; p <= b.length / 2; p++) {
    let i = p;
    while (i < b.length && b[i] === b[i - p]) i++;
    if (i === b.length) return p;
  }
  return 0;
}

/** The ticks at which `b` changes. */
const edges = (b: number[]): number[] => b.flatMap((v, i) => (i > 0 && v !== b[i - 1] ? [i] : []));

/** Lengths of the runs in `b`, without the cut-off first and last. */
const runs = (b: number[]): number[] => {
  const at = edges(b);
  return at.slice(1).map((t, i) => t - at[i]);
};

describe('Dave tones', () => {
  it('is 125 kHz / (n + 1): each half cycle lasts n + 1 ticks', () => {
    expect(new Set(runs(bits(dave({ 0: 99 }), TONE0, 2000)))).toEqual(new Set([100]));
  });

  it('takes bits 11-8 of the divider from the high register', () => {
    expect(new Set(runs(bits(dave({ 4: 0x01, 5: 0x0F }), TONE2, 20000)))).toEqual(new Set([0xF02]));
  });

  it('samples the 4-bit counter every n + 1 ticks: with n = 8 it repeats after five', () => {
    // Every ninth of 100010011010111, going round: 10010 from the first (the
    // manual's example), 01111 from the second and 00011 from the third.
    const seen = new Set<string>();
    for (let start = 0; start < 3; start++) {
      const d = dave({ 0: 8, 1: 0x10, 7: 0x01 });
      d.advance(16 * start, false);
      d.write(7, 0x00);
      d.advance(16 * 8, false);                             // to the last tick before it runs out
      const b = bits(d, TONE0, 90);
      expect(runs(b).every(r => r % 9 === 0)).toBe(true);
      const five = Array.from({ length: 5 }, (_, i) => b[9 * i + 4]).join('');
      seen.add([0, 1, 2, 3, 4].map(i => five.slice(i) + five.slice(0, i)).sort()[0]);
    }
    expect([...seen].sort()).toEqual(['00011', '00101', '01111']);
  });

  it('is silent when 15 divides the sampling period of the 4-bit counter', () => {
    expect(edges(bits(dave({ 0: 29, 1: 0x10 }), TONE0, 2000)).length).toBeLessThanOrEqual(1);
  });

  // The manual's 4-bit sequence, and the feedback bits it gives for the rest:
  // the new bit is the top bit of n (n steps old) xor bit k (k + 1 steps old).
  it('steps the 4-bit counter through 100010011010111', () => {
    const b = bits(dave({ 0: 0, 1: 0x10 }), TONE0, 60).join('');
    expect(period([...b].map(Number))).toBe(15);
    expect(b).toContain('100010011010111');
  });

  it.each([
    ['5-bit', 0x20, 0x00, 5, 3], ['7-bit', 0x30, 0x00, 7, 6],
    ['9-bit, swapped for the 7', 0x30, 0x1C, 9, 5], ['11-bit, swapped', 0x30, 0x18, 11, 9],
  ])('samples the %s counter, which repeats after 2^n - 1 ticks', (_name, control, noise, n, other) => {
    const length = 2 ** n - 1;
    const b = bits(dave({ 0: 0, 1: control, 6: noise }), TONE0, length * 2 + 40);
    expect(period(b)).toBe(length);
    expect(b.slice(0, length).reduce((x, y) => x + y)).toBe(2 ** (n - 1));
    expect(b.slice(n).every((v, i) => v === (b[i] ^ b[i + n - other]))).toBe(true);
  });

  it('doubles a square wave\'s frequency when a faster channel filters it', () => {
    // Tone 1 falls every 20 ticks, so tone 0 is cleared soon after each time it
    // toggles, and toggles back up 100 ticks later: 100 ticks a cycle, not 200.
    const b = bits(dave({ 0: 99, 1: 0x40, 2: 9 }), TONE0, 4000);
    const rises = edges(b).filter(t => b[t] === 1);
    expect(new Set(rises.slice(1).map((t, i) => t - rises[i]))).toEqual(new Set([100]));
    expect(b.reduce((x, y) => x + y) / b.length).toBeLessThan(0.21);
  });

  it('is unfiltered by a channel that never falls', () => {
    expect(new Set(runs(bits(dave({ 0: 99, 1: 0x40, 7: 0x02 }), TONE0, 2000)))).toEqual(new Set([100]));
  });

  it('ring-modulates with exclusive-nor: low with low is high', () => {
    // Tones 0 and 2 both held low, so tone 0 with tone 2 is steadily high.
    expect(new Set(bits(dave({ 1: 0x80, 7: 0x05 }), TONE0, 100).slice(1))).toEqual(new Set([1]));
    // Against tone 2 held low, tone 0 is inverted.
    const plain = bits(dave({ 0: 9, 7: 0x04 }), TONE0, 100);
    const ring = bits(dave({ 0: 9, 1: 0x80, 7: 0x04 }), TONE0, 100);
    expect(ring).toEqual(plain.map(v => 1 - v));
  });

  it('holds a synchronised tone low at its preset, and starts it from there', () => {
    const d = dave({ 0: 49, 2: 49 });
    d.advance(16 * 17, false);
    d.write(1, 0);
    d.write(7, 0x01);
    expect(new Set(bits(d, TONE0, 200))).toEqual(new Set([0]));
    d.write(7, 0x00);
    expect(edges(bits(d, TONE0, 60))).toEqual([49]);
  });
});

describe('Dave noise', () => {
  it.each([
    ['17-bit', 0x00, 17, 14], ['15-bit', 0x04, 15, 14], ['11-bit', 0x08, 11, 9], ['9-bit', 0x0C, 9, 5], ['7-bit, swapped', 0x10, 7, 6],
  ])('steps the %s counter at 31.25 kHz', (_name, control, n, other) => {
    const b = bits(dave({ 6: control }), NOISE, 8 * 3000);
    expect(runs(b).every(r => r % 8 === 0)).toBe(true);
    const start = edges(b)[0];
    const steps = b.filter((_, i) => i >= start && (i - start) % 8 === 0);
    expect(steps.slice(n).every((v, i) => v === (steps[i] ^ steps[i + n - other]))).toBe(true);
    const ones = steps.reduce((x, y) => x + y) / steps.length;
    expect(ones).toBeGreaterThan(0.45);
    expect(ones).toBeLessThan(0.55);
  });

  it('steps once a cycle, on the falling edge, when a tone clocks it', () => {
    // n = 9: tone 1 falls every 20 ticks.
    const b = bits(dave({ 2: 9, 6: 0x02 }), NOISE, 20000);
    expect(runs(b).every(r => r % 20 === 0)).toBe(true);
    expect(Math.min(...runs(b))).toBe(20);
  });

  it('stops when the tone clocking it is held', () => {
    expect(edges(bits(dave({ 6: 0x01, 7: 0x01 }), NOISE, 5000))).toEqual([]);
  });

  it('changes only as tone 2 falls through the low pass filter', () => {
    const r = runs(bits(dave({ 4: 24, 6: 0x20 }), NOISE, 40000));
    expect(r.every(x => x % 50 === 0)).toBe(true);
    expect(Math.min(...r)).toBe(50);
  });

  it('is cleared by tone 0 falling through the high pass filter, until it next steps', () => {
    // Tone 0 falls every 2 ticks, so no bit outlasts a couple of them.
    const b = bits(dave({ 0: 0, 6: 0x40 }), NOISE, 8000);
    let longest = 0, run = 0;
    for (const v of b) longest = Math.max(longest, run = v ? run + 1 : 0);
    expect(longest).toBeGreaterThan(0);
    expect(longest).toBeLessThanOrEqual(2);
  });

  it('is inverted by ring modulation with tone 1 held low', () => {
    const plain = bits(dave({ 7: 0x02 }), NOISE, 4000);
    expect(bits(dave({ 6: 0x80, 7: 0x02 }), NOISE, 4000)).toEqual(plain.map(v => 1 - v));
  });

  it('never sticks when its length is cut during a run of zeros', () => {
    const d = dave();
    for (let i = 0; i < 3000; i++) {
      d.write(6, 0x00);
      d.advance(16 * 8 * 7, false);
      d.write(6, 0x0C);
      d.advance(16 * 8 * 3, false);
    }
    expect(edges(bits(d, NOISE, 8 * 40)).length).toBeGreaterThan(0);
  });
});

describe('Dave outputs', () => {
  it('gives four channels at 63 as full scale, each side by its own volumes', () => {
    // Held tones ring-modulated by channels that are low are steadily high.
    const d = dave({ 7: 0x07, 1: 0x80, 8: 63, 12: 21 });
    d.advance(160, false);
    d.advance(160, true);
    const { left, right } = d.generateSampleStereo();
    expect(left).toBeCloseTo(63 / 252, 10);
    expect(right).toBeCloseTo(21 / 252, 10);
    expect(d.level).toBeCloseTo(63 / 252, 10);
  });

  it('averages over T-states, not whole ticks', () => {
    const d = dave({ 7: 0x08, 8: 63 });
    d.advance(5, true);
    d.write(8, 0);
    d.advance(15, true);
    expect(d.generateSampleStereo().left).toBeCloseTo(0.25, 10);
  });

  it('puts out channel 0\'s volume at four channels\' level in D/A mode, one side alone', () => {
    const d = dave({ 7: 0x10, 8: 63, 12: 63, 13: 63 });
    d.advance(100, true);
    const { left, right } = d.generateSampleStereo();
    expect(right).toBe(1);
    expect(left).toBeLessThanOrEqual(0.25);
  });

  it('goes on giving its level when no time has passed', () => {
    const d = dave({ 7: 0x08, 8: 63 });
    d.advance(100, true);
    d.generateSampleStereo();
    expect(d.generateSampleStereo().left).toBe(1);
  });

  it('ignores the undefined bits 7-6 of a volume', () => {
    expect(dave({ 9: 0xFF }).left[1]).toBe(63);
  });
});

describe('Dave timers and interrupts', () => {
  /** T-states between two settings of the latch that `enable` belongs to. */
  function latchPeriod(d: Dave, enable: number): number {
    let t = 0;
    for (let i = 0; i < 2; i++) {
      d.write(0x14, enable * 3);
      for (t = 0; !d.irq; t += 8) d.advance(8, false);
    }
    return t;
  }

  it('counts at two thirds the speed when told its input is 12 MHz', () => {
    expect(latchPeriod(dave({ 7: 0x20, 0x1F: 0x02 }), 0x01)).toBe(120_000);
  });

  it('takes the tone interrupt from the divider, whatever is done to the tone', () => {
    // n = 24, tone 1, with distortion, high pass and ring modulation.
    expect(latchPeriod(dave({ 2: 24, 3: 0xF0, 7: 0x60 }), 0x01)).toBe(25 * 16);
  });

  it('gives no tone interrupt while the tone is held', () => {
    const d = dave({ 0: 9, 7: 0x41, 0x14: 0x01 });
    d.advance(100_000, false);
    expect(d.irq).toBe(false);
  });

  it('shows half the interrupt rate in B4 bits 0 and 2, enabled or not', () => {
    const d = dave({ 7: 0x20 });
    d.advance(80_000, false);
    expect(d.readInterrupts()).toBe(0x51);
    d.advance(80_000, false);
    expect(d.readInterrupts()).toBe(0x50);
    d.advance(4_000_000 - 160_000, false);                 // 1 s: 50 toggles
    expect(d.readInterrupts()).toBe(0x54);
  });

  it('starts with INT1 and INT2 high and nothing latched', () => {
    expect(dave().readInterrupts()).toBe(0x50);
  });

  it('latches INT1 on its falling edge only, and not while low', () => {
    const d = dave({ 0x14: 0x10 });
    d.setInt1(true);
    expect(d.irq).toBe(false);
    d.setInt1(false);
    expect(d.readInterrupts()).toBe(0x60);
    d.write(0x14, 0x30);
    d.setInt1(false);
    expect(d.irq).toBe(false);
    d.setInt1(true);
    expect(d.irq).toBe(false);
  });

  it('resets only the latches whose bits are written, or whose enable goes', () => {
    const d = dave({ 7: 0x00, 0x14: 0x11 });
    d.advance(4000, false);
    d.setInt1(false);
    expect(d.readInterrupts() & 0xAA).toBe(0x22);
    d.write(0x14, 0x13);
    expect(d.readInterrupts() & 0xAA).toBe(0x20);
    d.write(0x14, 0x01);
    expect(d.irq).toBe(false);
    d.write(0x14, 0x11);
    expect(d.irq).toBe(false);
  });
});

describe('Dave port B5 and BF', () => {
  it('keeps the keyboard row and the two remotes', () => {
    const d = dave({ 0x15: 0x97 });
    expect([d.keyboardRow, d.remote]).toEqual([7, 2]);
  });

  it('reports the wait mode when it changes', () => {
    const d = dave();
    const seen: number[] = [];
    d.onWaitModeChange = mode => seen.push(mode);
    for (const v of [0x04, 0x06, 0x0C, 0x00]) d.write(0x1F, v);
    expect(seen).toEqual([1, 3, 0]);
  });
});

describe('Dave saved state', () => {
  const load = (d: Dave, bytes: Uint8Array): void => d.loadState(new StateReader(bytes));
  function save(d: Dave): Uint8Array {
    const w = new StateWriter();
    d.saveState(w);
    return w.finish();
  }

  it('carries on exactly where it was', () => {
    const busy = {
      0: 40, 1: 0x50, 2: 90, 3: 0xA0, 4: 7, 5: 0x70, 6: 0xF9, 7: 0x40,
      8: 63, 9: 50, 10: 40, 11: 30, 12: 10, 13: 20, 14: 30, 15: 40, 0x14: 0x05, 0x15: 0x83, 0x1F: 0x06,
    };
    const a = dave(busy);
    a.advance(123_457, false);
    const bytes = save(a);
    expect(bytes.length).not.toBe(128);
    const b = dave();
    load(b, bytes);
    expect(b.debugState()).toEqual(a.debugState());
    for (let i = 0; i < 2000; i++) {
      a.advance(83.5, true);
      b.advance(83.5, true);
      expect({ ...b.generateSampleStereo() }).toEqual({ ...a.generateSampleStereo() });
      expect(b.readInterrupts()).toBe(a.readInterrupts());
    }
    expect(save(b)).toEqual(save(a));
  });

  /** A section as the 128-byte layout has it. */
  function oldLayout(): Uint8Array {
    const w = new StateWriter();
    w.raw(new Uint8Array(20).fill(0xEE));                  // noise tables
    w.u8(2); w.bool(true);                                 // 11-bit, swapped
    w.i32(3); w.u8(1);                                     // 31.25 kHz clock
    w.i32(100); w.i32(5); w.i32(30);                       // 1 kHz, 50 Hz, 1 Hz
    w.f64(4); w.u8(16);
    const tones = [[0x123, 5, 1, 1, 0, 0, 0], [0xFFF, 0xFFF, 0, 0, 2, 1, 0], [9, 0, 1, 0, 3, 0, 1]];
    for (const [divider, count, running, tone, source, hp, rm] of tones) {
      w.i32(divider); w.i32(count);
      for (const v of [running, tone, source, hp, rm]) w.u8(v);
    }
    w.raw([1, 0, 0, 1]); w.raw([1, 0, 1, 1]);              // outputs now and before
    for (const v of [3, 0, 1, 1]) w.u8(v);                 // noise clock: tone 2
    w.bool(true); w.bool(false); w.bool(true);             // low pass, ring
    w.raw([10, 20, 30, 40]); w.raw([1, 2, 3, 4]);
    w.bool(false); w.bool(true);                           // D/A right
    w.u8(1);                                               // 50 Hz
    w.raw([1, 0, 0, 1]);                                   // levels: sound, INT2
    w.raw([1, 0, 1, 0]);                                   // enables: sound, INT1
    w.raw([0, 0, 1, 0]);                                   // latches: INT1
    w.u8(8); w.u8(1); w.u8(1);
    return w.finish();
  }

  it('reads the 128-byte layout', () => {
    const bytes = oldLayout();
    expect(bytes.length).toBe(128);
    const d = dave();
    const r = new StateReader(bytes);
    d.loadState(r);
    expect(r.remaining).toBe(0);
    expect(d.debugState()).toEqual({
      tone: [
        { divider: 0x123, source: 0, highPass: false, ringMod: false, held: false },
        { divider: 0xFFF, source: 2, highPass: true, ringMod: false, held: true },
        { divider: 9, source: 3, highPass: false, ringMod: true, held: false },
      ],
      noise: { clock: 3, vlBits: 11, swapped: true, lowPass: true, highPass: false, ringMod: true },
      left: [10, 20, 30, 40], right: [1, 2, 3, 4], dacLeft: false, dacRight: true,
      soundSource: 1,
      sound: { state: true, enable: true, latch: false }, second: { state: false, enable: false, latch: false },
      int1: { state: false, enable: true, latch: true }, int2: { state: true, enable: false, latch: false },
      tPerTick: 16,
    });
    expect([d.keyboardRow, d.remote, d.waitMode, d.readInterrupts()]).toEqual([8, 1, 1, 0x61]);
    // Channels 0 (10) and 3 (40) are high on the left; the right is a D/A.
    const { left, right } = d.generateSampleStereo();
    expect([left, right]).toEqual([50 / 252, 4 / 252]);
    // 50 Hz event: 100 ticks and one to the next 1 kHz event, then five more
    // and the one after, less the 4 T-states already spent.
    d.write(0x14, 0x31);
    const due = (101 + 250 * 5) * 16 - 4;
    d.advance(due - 1, false);
    expect(d.irq).toBe(false);
    d.advance(1, false);
    expect(d.irq).toBe(true);
  });

  it('refuses a version it does not know', () => {
    expect(() => load(dave(), Uint8Array.of(99, 0, 0))).toThrow(/version 99/);
  });
});
