/**
 * The notes the sound chips report. Pitches follow the data sheets:
 *   AY-3-8910  tone = clock / (16·TP); envelope ramp = 256·EP / clock
 *   MOS 6581   f = register x clock / 2^24 (PAL A4 is the published $1D45)
 *   POKEY      f = clock / (2 x cycles between fires) for a pure tone; the poly
 *              tones are checked against the period of what the chip puts out
 *   SAA1099    tone = 15625 x 2^octave / (511 - n) from its 8 MHz clock
 *   SCC        f = 3579545 / (32 x (TP + 1)) for a waveform of one cycle
 *   Dave       tone = 125 kHz / (n + 1); distortion is checked against the chip's output
 *   TED        f = clock / 16 / (1023 - n), measured on a real Plus/4
 *   VIC        f = clock / 256, 128 or 64 / (128 - n)
 *   SN76489    tone = clock / (32·N); periodic noise = its shift rate / 15 or 16
 */

import { describe, it, expect } from 'vitest';
import { ChannelNotes } from '@/cores/channel-notes.ts';
import type { ChannelTap } from '@/cores/channel-tap.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Mos6581 } from '@/cores/mos6581.ts';
import { SAA1099 } from '@/cores/saa1099.ts';
import { Sn76489, type Sn76489Variant } from '@/cores/sn76489.ts';
import { Mockingboard } from '@/machines/apple2/peripherals/mockingboard.ts';
import { Pokey } from '@/machines/atari/pokey.ts';
import { Dave } from '@/machines/enterprise/dave.ts';
import { Scc } from '@/machines/msx/scc.ts';
import { TedSound } from '@/machines/plus4/ted-sound.ts';
import { VicSound } from '@/machines/vic20/vic-sound.ts';

function notes(chip: { channels: ChannelTap }): ChannelNotes {
  const out = new ChannelNotes();
  chip.channels.notes!(out, 0);
  return out;
}

describe('AY-3-8910 notes', () => {
  function ay(...writes: [number, number][]): ChannelNotes {
    const chip = new AY3891x(1_773_400, 48_000);
    for (const [r, v] of writes) chip.writeRegister(r, v);
    return notes(chip);
  }

  it('gives a tone its pitch and volume', () => {
    const n = ay([0, 252], [7, 0b111110], [8, 15], [2, 252], [9, 15]);
    expect(n.hz[0]).toBeCloseTo(439.83, 1);
    expect(n.level[0]).toBe(1);
    expect(n.noise[0]).toBe(0);
    // Channel B has a period and a volume, but its tone is switched off.
    expect([n.hz[1], n.level[1]]).toEqual([0, 0]);
  });

  it('is silent at volume 0', () => {
    const n = ay([0, 252], [7, 0b111110], [8, 0]);
    expect([n.hz[0], n.level[0]]).toEqual([0, 0]);
  });

  it('tells noise from a tone, and from a tone with noise', () => {
    const n = ay([0, 252], [2, 252], [7, 0b100110], [8, 10], [9, 10]);
    expect(n.hz[0]).toBeCloseTo(439.83, 1);
    expect(n.noise[0]).toBe(1);
    expect(n.hz[1]).toBe(0);
    expect(n.noise[1]).toBe(1);
  });

  it.each([[8, 109.96], [12, 109.96], [10, 54.98], [14, 54.98]])(
    'takes a buzzer bass from the envelope: shape %i', (shape, hz) => {
      const n = ay([7, 0b111111], [8, 16], [11, 63], [13, shape]);
      expect(n.hz[0]).toBeCloseTo(hz, 1);
      expect(n.level[0]).toBe(1);
    });

  it.each([0, 9, 11, 13, 15])('hears no tone in an envelope that runs once: shape %i', (shape) => {
    expect(ay([7, 0b111111], [8, 16], [11, 63], [13, shape]).hz[0]).toBe(0);
  });

  it('takes the envelope where the tone is on but too high to hear', () => {
    expect(ay([0, 0], [7, 0b111110], [8, 16], [11, 63], [13, 8]).hz[0]).toBeCloseTo(109.96, 1);
  });

  it('keeps the tone where a slow envelope only shapes it', () => {
    // EP 0x1000 ramps in 0.59 s: 1.7 Hz.
    const n = ay([0, 252], [7, 0b111110], [8, 16], [12, 0x10], [13, 8]);
    expect(n.hz[0]).toBeCloseTo(439.83, 1);
  });
});

describe('Mockingboard notes', () => {
  it('puts the right chip after the left', () => {
    const board = new Mockingboard(4, 1_020_484, 48_000);
    board.ay[1].writeRegister(4, 145);
    board.ay[1].writeRegister(7, 0b111011);
    board.ay[1].writeRegister(10, 15);
    const n = notes(board);
    expect(Array.from(n.hz.subarray(0, 5))).toEqual([0, 0, 0, 0, 0]);
    expect(n.hz[5]).toBeCloseTo(439.86, 1);
  });
});

describe('SID notes', () => {
  const PAL = 985_248;
  const TRIANGLE = 0x10, SAW = 0x20, PULSE = 0x40, NOISE = 0x80;
  const GATE = 1, SYNC = 2, RING = 4, TEST = 8;

  /** Voices given as [frequency, control], attack 0 and sustain 15, run past the attack. */
  function sid(voices: [number, number][], modeVol = 0x0F, resFilt = 0): ChannelNotes {
    const chip = new Mos6581(PAL);
    chip.write(0x18, modeVol);
    chip.write(0x17, resFilt);
    voices.forEach(([freq, control], i) => {
      [freq & 0xFF, freq >> 8, 0, 8, control, 0x00, 0xF0].forEach((v, r) => {
        if (r !== 4) chip.write(i * 7 + r, v);
      });
      chip.write(i * 7 + 4, control);
    });
    chip.advanceTo(20_000);
    return notes(chip);
  }

  it('gives a voice its pitch', () => {
    const n = sid([[0x1D45, SAW | GATE]]);
    expect(n.hz[0]).toBeCloseTo(440.0, 1);
    expect(n.level[0]).toBe(1);
    expect(n.rough[0]).toBe(0);
  });

  it('is silent before the gate, with no waveform, in TEST, and with a pulse of no width', () => {
    expect(sid([[0x1D45, SAW]]).level[0]).toBe(0);
    expect(sid([[0x1D45, GATE]]).level[0]).toBe(0);
    expect(sid([[0x1D45, SAW | GATE | TEST]]).level[0]).toBe(0);
    const chip = new Mos6581(PAL);
    [[0, 0x45], [1, 0x1D], [6, 0xF0], [4, PULSE | GATE], [0x18, 15]].forEach(([r, v]) => chip.write(r, v));
    chip.advanceTo(20_000);
    expect(notes(chip).level[0]).toBe(0);
  });

  it('follows the envelope down after the gate closes', () => {
    const chip = new Mos6581(PAL);
    // Release 9: 750 ms, so part way down 100 ms on.
    [[0, 0x45], [1, 0x1D], [5, 0], [6, 0xF9], [4, SAW | GATE], [0x18, 15]].forEach(([r, v]) => chip.write(r, v));
    chip.advanceTo(20_000);
    chip.write(4, SAW);
    chip.advanceTo(20_000 + PAL / 10);
    const n = notes(chip);
    expect(n.hz[0]).toBeCloseTo(440.0, 1);
    expect(n.level[0]).toBeGreaterThan(0.1);
    expect(n.level[0]).toBeLessThan(0.9);
  });

  it('goes by the master volume', () => {
    expect(sid([[0x1D45, SAW | GATE]], 0x03).level[0]).toBeCloseTo(0.2, 5);
    expect(sid([[0x1D45, SAW | GATE]], 0x00).level[0]).toBe(0);
  });

  it('gives noise no pitch', () => {
    const n = sid([[0x1D45, NOISE | GATE]]);
    expect([n.hz[0], n.noise[0], n.level[0]]).toEqual([0, 1, 1]);
  });

  it('hears a synced voice at the rate of the one that syncs it: 1 by 3, 2 by 1', () => {
    const n = sid([[0x5000, SAW | SYNC | GATE], [0x6000, SAW | SYNC | GATE], [0x1D45, TRIANGLE | GATE]]);
    expect(n.hz[0]).toBeCloseTo(440.0, 1);
    expect(n.hz[1]).toBeCloseTo((0x5000 * PAL) / 2 ** 24, 1);
  });

  it('marks a ring-modulated triangle as rough, but no other waveform', () => {
    const n = sid([[0x1D45, TRIANGLE | RING | GATE], [0x1D45, SAW | RING | GATE], [0x0777, TRIANGLE | GATE]]);
    expect(Array.from(n.rough.subarray(0, 3))).toEqual([1, 0, 0]);
  });

  it('silences voice 3 when it is switched off, unless the filter carries it', () => {
    const voices: [number, number][] = [[0, 0], [0, 0], [0x1D45, SAW | GATE]];
    expect(sid(voices, 0x8F).level[2]).toBe(0);
    expect(sid(voices, 0x8F, 0x04).level[2]).toBe(1);
  });
});

describe('SN76489 notes', () => {
  const CLOCK = 4_000_000;

  /** Bytes for tone `ch`: its ten-bit period and its attenuation. */
  const tone = (ch: number, n: number, att: number) =>
    [0x80 | (ch << 5) | (n & 15), n >> 4, 0x90 | (ch << 5) | att];

  function sn(variant: Sn76489Variant, ...bytes: number[]): Sn76489 {
    const chip = new Sn76489(CLOCK, CLOCK / 16, variant);   // a sample is one tick
    chip.setDcBlocking(false);
    for (const b of bytes) chip.write(b);
    return chip;
  }

  it('gives a tone its pitch and volume', () => {
    const n = notes(sn('ti-15bit', ...tone(0, 284, 0), ...tone(1, 142, 12), ...tone(2, 142, 15)));
    expect(n.hz[0]).toBeCloseTo(440.14, 2);
    expect(n.level[0]).toBe(1);
    expect(n.hz[1]).toBeCloseTo(880.28, 2);
    expect(n.level[1]).toBeCloseTo(0.2, 5);
    expect([n.hz[2], n.level[2]]).toEqual([0, 0]);
  });

  it('takes a period of 0 as 1024 on the TI parts, and as no tone on Sega\'s', () => {
    expect(notes(sn('ti-15bit', ...tone(0, 0, 0))).hz[0]).toBeCloseTo(122.07, 2);
    expect(notes(sn('sega', ...tone(0, 0, 0))).level[0]).toBe(0);
  });

  it('gives white noise no pitch', () => {
    const n = notes(sn('ti-15bit', 0xE4, 0xF0));
    expect([n.hz[3], n.noise[3], n.level[3]]).toEqual([0, 1, 1]);
  });

  it.each<[Sn76489Variant, number, number]>([
    ['ti-15bit', 0, 520.83], ['ti-15bit', 1, 260.42], ['ti-15bit', 2, 130.21], ['ti-15bit', 3, 55.0],
    ['mtx', 0, 488.28], ['mtx', 3, 51.57],
  ])('finds the pitch periodic noise is heard at: %s, rate %i', (variant, rate, hz) => {
    // Tone 3, silent itself, sets the pace for rate 3.
    const chip = sn(variant, ...tone(2, 151, 15), 0xE0 | rate, 0xF0);
    const n = notes(chip);
    expect(n.hz[3]).toBeCloseTo(hz, 0);
    expect(n.noise[3]).toBe(0);
    // One pulse a cycle comes out of the chip.
    let last = 0;
    const rises: number[] = [];
    for (let t = 0; rises.length < 4; t++) {
      const now = chip.generateSample();
      if (t > 0 && now > last) rises.push(t);
      last = now;
    }
    expect(CLOCK / 16 / (rises[3] - rises[2])).toBeCloseTo(n.hz[3], 1);
  });
});

describe('SAA1099 notes', () => {
  function saa(...writes: [number, number][]): SAA1099 {
    const chip = new SAA1099(8_000_000);
    for (const [r, v] of [[0x1C, 1], ...writes]) { chip.select(r); chip.write(v); }
    return chip;
  }

  it('gives each channel its pitch, at its louder side', () => {
    // 511 - 227 = 284: 440 Hz in octave 3, the high nibble 880 Hz in octave 4.
    const n = notes(saa([0, 0x0F], [1, 0x36], [8, 227], [9, 227], [0x10, 0x43], [0x14, 0b000011]));
    expect(n.hz[0]).toBeCloseTo(440.14, 2);
    expect(n.level[0]).toBe(1);
    expect(n.hz[1]).toBeCloseTo(880.28, 2);
    expect(n.level[1]).toBeCloseTo(0.4, 5);
  });

  it('is silent with the tone off, at volume 0, and with the chip off or in reset', () => {
    const on: [number, number][] = [[0, 0x0F], [8, 227], [0x10, 3], [0x14, 1]];
    expect(notes(saa(...on)).level[0]).toBe(1);
    for (const off of [[0x14, 0], [0, 0], [0x1C, 0], [0x1C, 3]] as [number, number][]) {
      expect(notes(saa(...on, off)).level[0], `register ${off[0]}`).toBe(0);
    }
  });

  it('tells noise from a tone with noise', () => {
    const n = notes(saa([0, 15], [1, 15], [8, 227], [0x10, 3], [0x14, 0b01], [0x15, 0b11]));
    expect(n.hz[0]).toBeCloseTo(440.14, 2);
    expect(n.noise[0]).toBe(1);
    expect([n.hz[1], n.noise[1]]).toEqual([0, 1]);
  });

  it('gives channel 0 no tone while its generator clocks the noise', () => {
    expect(notes(saa([0, 15], [8, 227], [0x10, 3], [0x14, 1], [0x16, 3])).hz[0]).toBe(0);
  });

  // Channel 1 at 1760.6 Hz steps the envelope: 16 steps for a ramp, 32 for a
  // triangle, half as many at 3 bits.
  it.each([
    ['falling', 0x86, 110.04], ['rising', 0x8E, 110.04], ['triangle', 0x8A, 55.02], ['falling, 3-bit', 0x96, 220.07],
  ])('takes a buzzer bass from the envelope: %s', (_, control, hz) => {
    const chip = saa([2, 0x0E], [9, 227], [0x10, 0x50], [0x18, control]);
    expect(notes(chip).hz[2]).toBeCloseTo(hz, 1);
    // The chip's own output passes half way up once a cycle.
    let last = 1;
    const rises: number[] = [];
    for (let t = 0; rises.length < 4; t += 64) {
      chip.advance(64);
      const now = chip.generateSampleStereo().left * 90 / 14;
      if (last < 0.45 && now >= 0.45) rises.push(t);
      last = now;
    }
    expect(8_000_000 / (rises[3] - rises[2])).toBeCloseTo(hz, -0.5);
  });

  it.each([[0x84], [0x88], [0x8C], [0xA6]])('hears no tone in an envelope that ends or waits for the CPU: %i', (control) => {
    expect(notes(saa([2, 0x0E], [9, 227], [0x10, 0x50], [0x18, control])).hz[2]).toBe(0);
  });
});

describe('SCC notes', () => {
  /** Channel 1 at TP 253, playing a waveform given sample by sample. */
  function scc(wave: (i: number) => number, volume = 15, enable = 1): Scc {
    const chip = new Scc();
    for (let i = 0; i < 32; i++) chip.write(i, wave(i));
    [[0x80, 253], [0x81, 0], [0x8A, volume], [0x8F, enable]].forEach(([r, v]) => chip.write(r, v));
    return chip;
  }
  const saw = (i: number) => i * 4;

  it('gives a channel its pitch and volume', () => {
    const n = notes(scc(saw, 6));
    expect(n.hz[0]).toBeCloseTo(440.4, 1);
    expect(n.level[0]).toBeCloseTo(0.4, 5);
  });

  it.each([[16, 880.8], [8, 1761.6], [2, 7046.4]])('hears a waveform repeating every %i samples higher', (cycle, hz) => {
    expect(notes(scc(i => i % cycle < cycle / 2 ? 127 : 0x80)).hz[0]).toBeCloseTo(hz, 0);
  });

  it('is silent with a flat waveform, at volume 0 and switched off', () => {
    for (const chip of [scc(() => 100), scc(saw, 0), scc(saw, 15, 0x1E)]) expect(notes(chip).level[0]).toBe(0);
  });

  it('gives channel 5 its own pitch on the waveform it shares with channel 4', () => {
    const chip = new Scc();
    for (let i = 0; i < 32; i++) chip.write(0x60 + i, saw(i));
    [[0x86, 253], [0x88, 126], [0x8D, 15], [0x8E, 15], [0x8F, 0x18]].forEach(([r, v]) => chip.write(r, v));
    const n = notes(chip);
    expect(n.hz[3]).toBeCloseTo(440.4, 1);
    expect(n.hz[4]).toBeCloseTo(880.8, 1);
  });
});

describe('Dave notes', () => {
  function dave(regs: Record<number, number>, ticks = 0): Dave {
    const chip = new Dave();
    chip.reset();
    chip.advance(16 * ticks, false);
    for (const [reg, value] of Object.entries(regs)) chip.write(Number(reg), value);
    return chip;
  }

  it('gives a tone its pitch, at its louder side', () => {
    const n = notes(dave({ 2: 0x1B, 3: 0x01, 9: 21, 13: 63 }));     // 284 ticks a half cycle
    expect(n.hz[1]).toBeCloseTo(440.14, 2);
    expect(n.level[1]).toBe(1);
    expect(n.noise[1]).toBe(0);
  });

  it('runs a third slower when told its clock is 12 MHz', () => {
    expect(notes(dave({ 2: 0x1B, 3: 0x01, 9: 63, 0x1F: 0x02 })).hz[1]).toBeCloseTo(293.43, 2);
  });

  it('is silent at volume 0, held by port A7, and on a side playing samples', () => {
    expect(notes(dave({ 0: 99 })).level[0]).toBe(0);
    expect(notes(dave({ 0: 99, 8: 63, 7: 0x01 })).level[0]).toBe(0);
    expect(notes(dave({ 0: 99, 8: 63, 7: 0x08 })).level[0]).toBe(0);
    expect(notes(dave({ 0: 99, 8: 63, 12: 21, 7: 0x08 })).level[0]).toBeCloseTo(1 / 3, 5);
  });

  it('gives the noise channel no pitch from its long counters, clocked by itself or a tone', () => {
    for (const control of [0x00, 0x0C, 0x01]) {
      const n = notes(dave({ 0: 9, 6: control, 11: 63 }));
      expect([n.hz[3], n.noise[3], n.level[3]]).toEqual([0, 1, 1]);
    }
    // Clocked by a tone that is held it makes no sound.
    expect(notes(dave({ 0: 9, 6: 0x01, 7: 0x01, 11: 63 })).level[3]).toBe(0);
  });

  it('calls a tone taken from a long counter noise', () => {
    const n = notes(dave({ 0: 9, 1: 0x30, 6: 0x10, 8: 63 }));
    expect([n.hz[0], n.noise[0]]).toEqual([0, 1]);
  });

  it('marks filtered and ring-modulated channels as rough', () => {
    const n = notes(dave({ 0: 99, 1: 0x80, 2: 99, 3: 0x40, 4: 99, 8: 63, 9: 63, 10: 63 }));
    expect(Array.from(n.rough.subarray(0, 3))).toEqual([1, 1, 0]);
  });

  const TONE = 0, NOISE = 3;
  it.each<[string, number, Record<number, number>]>([
    ['square', TONE, { 0: 99 }],
    ['square, filtered by a faster one', TONE, { 0: 99, 1: 0x40, 2: 9 }],
    ['4-bit counter, nothing shared', TONE, { 0: 7, 1: 0x10 }],
    ['4-bit counter, a factor of 3', TONE, { 0: 8, 1: 0x10 }],
    ['4-bit counter, a factor of 5', TONE, { 0: 9, 1: 0x10 }],
    ['4-bit counter, all 15 shared', TONE, { 0: 14, 1: 0x10 }],
    ['5-bit counter', TONE, { 0: 9, 1: 0x20 }],
    ['5-bit counter, all 31 shared', TONE, { 0: 30, 1: 0x20 }],
    ['7-bit counter', TONE, { 0: 4, 1: 0x30 }],
    ['noise from the 7-bit counter', NOISE, { 6: 0x10 }],
    ['noise from the 7-bit counter clocked by tone 0', NOISE, { 0: 1, 6: 0x11 }],
  ])('matches the chip\'s output at every phase: %s', (_, channel, regs) => {
    for (let start = 0; start < 15; start++) {
      const chip = dave({ ...regs, [8 + channel]: 63 }, start);
      chip.advance(16 * 200, false);
      chip.generateSampleStereo();
      const n = notes(chip);
      const out = Array.from({ length: 2600 }, () => {
        chip.advance(16, true);
        return chip.generateSampleStereo().left;
      });
      let period = 0;
      if (out.some(v => v !== out[0])) {
        period = 1;
        while (!out.every((v, i) => i < period || v === out[i - period])) period++;
      }
      expect(period).toBeLessThan(1300);
      expect(n.hz[channel], `start ${start}, period ${period}`).toBeCloseTo(period > 0 ? 250_000 / period : 0, 1);
      expect(n.level[channel]).toBe(period > 0 ? 1 : 0);
    }
  });
});

describe('TED notes', () => {
  function ted(first: number, second: number, control: number): ChannelNotes {
    const regs = new Uint8Array(0x40);
    regs[0x0E] = first & 0xFF; regs[0x12] = 0xC4 | (first >> 8);
    regs[0x0F] = second & 0xFF; regs[0x10] = 0xFC | (second >> 8);
    regs[0x11] = control;
    return notes({ channels: new TedSound(regs, 1_773_447).channels });
  }

  it('gives each voice its pitch, on a volume that stops at 8', () => {
    const n = ted(770, 897, 0x30 | 4);
    expect(n.hz[0]).toBeCloseTo(438.1, 1);
    expect(n.hz[1]).toBeCloseTo(879.7, 1);
    expect(n.level[0]).toBe(0.5);
    expect(ted(770, 897, 0x30 | 0x0F).level[0]).toBe(1);
  });

  it('is silent switched off, stopped at $3FE, and playing samples', () => {
    for (const n of [ted(770, 897, 0x08), ted(0x3FE, 0x3FE, 0x78), ted(770, 897, 0xB8)]) {
      expect(Array.from(n.level.subarray(0, 2))).toEqual([0, 0]);
    }
  });

  it('puts the noise on voice 2, alone or over its tone', () => {
    const alone = ted(770, 897, 0x48);
    expect([alone.hz[1], alone.noise[1], alone.level[1]]).toEqual([0, 1, 1]);
    const both = ted(770, 897, 0x68);
    expect(both.hz[1]).toBeCloseTo(879.7, 1);
    expect(both.noise[1]).toBe(1);
  });
});

describe('VIC notes', () => {
  function vic(bass: number, alto: number, soprano: number, noise: number, volume: number): ChannelNotes {
    const regs = new Uint8Array(16);
    regs.set([bass, alto, soprano, noise, volume], 10);
    return notes({ channels: new VicSound(regs, 1_108_405).channels });
  }

  it('gives each voice its pitch, an octave apart', () => {
    // 128 less 10, 20 and 40: one pitch on all three. The top of $900E is a colour.
    const n = vic(0x80 | 118, 0x80 | 108, 0x80 | 88, 0, 0xF6);
    for (let v = 0; v < 3; v++) {
      expect(n.hz[v]).toBeCloseTo(432.97, 1);
      expect(n.level[v]).toBeCloseTo(0.4, 5);
    }
    expect(vic(0x80 | 118, 0x80 | 118, 0x80 | 118, 0, 15).hz[2]).toBeCloseTo(4 * 432.97, 0);
  });

  it('is silent switched off and at volume 0', () => {
    expect(Array.from(vic(118, 108, 88, 100, 15).level.subarray(0, 4))).toEqual([0, 0, 0, 0]);
    expect(Array.from(vic(246, 236, 216, 228, 0).level.subarray(0, 4))).toEqual([0, 0, 0, 0]);
  });

  it('gives the noise voice no pitch', () => {
    const n = vic(0, 0, 0, 0x80 | 100, 15);
    expect([n.hz[3], n.noise[3], n.level[3]]).toEqual([0, 1, 1]);
  });
});

describe('POKEY notes', () => {
  const NTSC = 1_789_772;

  function pokey(audctl: number, channels: [number, number][], offset = 0): Pokey {
    const chip = new Pokey(NTSC);
    chip.writeReg(0x0F, 3);
    chip.advance(100 + offset);
    chip.writeReg(0x08, audctl);
    channels.forEach(([audf, audc], c) => { chip.writeReg(c * 2, audf); chip.writeReg(c * 2 + 1, audc); });
    chip.writeReg(0x09, 0);
    return chip;
  }

  it('plays middle C for the 121 the Atari manuals give', () => {
    const chip = pokey(0, [[121, 0xAF]]);
    chip.advance(20_000);
    const n = notes(chip);
    expect(n.hz[0]).toBeCloseTo(261.97, 1);
    expect(n.level[0]).toBe(1);
  });

  it('counts off each clock and a 16-bit pair', () => {
    const at = (audctl: number, channels: [number, number][], c: number) => {
      const chip = pokey(audctl, channels);
      chip.advance(200_000);
      return notes(chip).hz[c];
    };
    expect(at(0x01, [[10, 0xAF]], 0)).toBeCloseTo(NTSC / (2 * 11 * 114), 2);          // 15 kHz
    expect(at(0x40, [[250, 0xAF]], 0)).toBeCloseTo(NTSC / (2 * 254), 1);              // 1.79 MHz
    expect(at(0x50, [[0x34, 0], [0x12, 0xAF]], 1)).toBeCloseTo(NTSC / (2 * 0x123B), 2); // pair, 1.79 MHz
    expect(at(0x10, [[0x34, 0], [0x02, 0xAF]], 1)).toBeCloseTo(NTSC / (2 * 0x235 * 28), 2); // pair, 64 kHz
    expect(at(0x28, [[0, 0], [0, 0], [0x34, 0], [0x12, 0xAF]], 3)).toBeCloseTo(NTSC / (2 * 0x123B), 2);
  });

  it('is silent at volume 0, on volume only, and with its clock stopped', () => {
    for (const audc of [0xA0, 0xBF]) {
      const chip = pokey(0, [[121, audc]]);
      chip.advance(20_000);
      expect(notes(chip).level[0]).toBe(0);
    }
    const stopped = pokey(0, [[121, 0xAF]]);
    stopped.writeReg(0x0F, 0);
    stopped.advance(20_000);
    expect(notes(stopped).level[0]).toBe(0);
  });

  it('calls the long polys noise', () => {
    for (const audc of [0x0F, 0x8F]) {
      const chip = pokey(0, [[20, audc]]);
      chip.advance(20_000);
      const n = notes(chip);
      expect([n.hz[0], n.noise[0]]).toEqual([0, 1]);
    }
  });

  /** The smallest period, in cycles, that the chip's output repeats at; 0 if it is still. */
  function measured(chip: Pokey, longest: number): number {
    const out = new Uint8Array(longest * 2);
    for (let t = 0; t < out.length; t++) { chip.advance(1); out[t] = chip.volumeSum; }
    if (out.every(v => v === out[0])) return 0;
    for (let p = 1; p <= longest; p++) {
      let same = true;
      for (let t = 0; same && t + p < out.length; t++) same = out[t] === out[t + p];
      if (same) return p;
    }
    return -1;
  }

  // At 1.79 MHz a fire comes every AUDF+4 cycles; the poly lengths are 15 and 31.
  // The factors shared with those lengths are what change the tune.
  it.each([
    ['poly 4, nothing shared', 0xCF, 60],          // 64
    ['poly 4, a factor of 3', 0xCF, 62],           // 66
    ['poly 4, a factor of 5', 0xCF, 61],           // 65
    ['poly 4, all 15 shared', 0xCF, 56],           // 60: stuck
    ['poly 5 gating a square', 0x2F, 60],
    ['poly 5, all 31 shared', 0x2F, 58],           // 62
    ['poly 5 gating poly 4', 0x4F, 10],            // 14
    ['poly 5 gating poly 4, a factor of 3', 0x4F, 11], // 15 is all of poly 4
    ['pure', 0xEF, 60],
  ])('matches the chip\'s output at every phase: %s', (_, audc, audf) => {
    for (let offset = 0; offset < 31; offset += audc === 0x4F ? 6 : 1) {
      const chip = pokey(0x40, [[audf, audc]], offset);
      chip.advance(2_000);
      const n = notes(chip);
      const period = measured(chip, 465 * 2 * (audc === 0x4F ? 15 : 9));
      const hz = period > 0 ? NTSC / period : 0;
      // Over 20 kHz or under 20 Hz there is no note to give.
      expect(n.hz[0], `offset ${offset}, period ${period}`).toBeCloseTo(hz >= 20 && hz <= 20_000 ? hz : 0, 1);
    }
  }, 60_000);
});
