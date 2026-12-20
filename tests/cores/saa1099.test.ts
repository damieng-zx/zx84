import { describe, expect, it } from 'vitest';
import { SAA1099 } from '@/cores/saa1099.ts';

// Timing and routing examples from the standalone specification, audio.md.
// The raw output is normalized to six channels of 15 amplitude units each.
function put(chip: SAA1099, address: number, value: number) {
  chip.select(address);
  chip.write(value);
}

function sample(chip: SAA1099, clocks: number) {
  chip.advance(clocks);
  return { ...chip.generateSampleStereo() };
}

function start(chip: SAA1099) {
  put(chip, 0x1c, 2);
  chip.write(1);
}

describe('SAA1099 tone generators', () => {
  it('starts muted and retains the selected five-bit address across data writes', () => {
    const chip = new SAA1099();
    put(chip, 0xe0, 0xf0);
    chip.write(0x0f);
    put(chip, 0x14, 1);
    expect(sample(chip, 261632)).toEqual({ left: 0, right: 0 });
    start(chip);
    const wave = sample(chip, 261632);
    expect(wave.left).toBeCloseTo(1 / 12, 10);
    expect(wave.right).toBe(0);
  });

  it('produces 250 Hz on the left and 2 kHz on the right at 8 MHz', () => {
    const chip = new SAA1099();
    put(chip, 0, 0x0f);
    put(chip, 1, 0xf0);
    put(chip, 8, 11);
    put(chip, 9, 11);
    put(chip, 0x10, 0x63);
    put(chip, 0x14, 3);
    start(chip);
    // Sample every 1,000 clocks (8 kHz) for 1/10 of a second. Count
    // positive transitions independently of the starting polarity.
    let l = 0, r = 0;
    let prev = sample(chip, 1000);
    for (let i = 0; i < 800; i++) {
      const next = sample(chip, 1000);
      if (next.left > prev.left) l++;
      if (next.right > prev.right) r++;
      prev = next;
    }
    expect(l).toBe(25);
    expect(r).toBe(200);
  });

  it('holds dividers in sync and reloads a 1024-clock period on release', () => {
    const chip = new SAA1099();
    put(chip, 5, 0xff);
    put(chip, 13, 255);
    put(chip, 18, 0x70);
    put(chip, 20, 0x20);
    put(chip, 28, 3);
    expect(sample(chip, 12345)).toEqual({ left: 0, right: 0 });
    chip.write(1);
    const a = sample(chip, 512);
    const b = sample(chip, 512);
    expect(Math.abs(a.right - b.right)).toBeCloseTo(1 / 6, 10);
    expect(sample(chip, 512)).toEqual(a);
  });

  it('preserves the area before a mid-sample amplitude change', () => {
    const chip = new SAA1099();
    put(chip, 0, 15);
    put(chip, 8, 11);
    put(chip, 16, 6);
    put(chip, 20, 1);
    start(chip);
    chip.advance(4000); // one full period on the left
    put(chip, 0, 0xf0);
    const mean = sample(chip, 12000); // three on the right
    expect(mean.left).toBeCloseTo(1 / 48, 10);
    expect(mean.right).toBeCloseTo(3 / 48, 10);
  });
});

describe('envelopes and noise', () => {
  it('routes envelope 1 to channel 5, rounds the amplitude down and inverts right', () => {
    const chip = new SAA1099();
    put(chip, 5, 0xff);
    put(chip, 4, 0xff);
    put(chip, 0x19, 0xa7); // repeating fall, external, complement right
    start(chip);
    const first = sample(chip, 4);
    expect(first.left * 90).toBeCloseTo(14 * 15 / 16);
    expect(first.right).toBe(0);
    chip.select(0x19);
    chip.select(0x19);
    const next = sample(chip, 4);
    expect(next.left * 90).toBeCloseTo(14 * 13 / 16);
    expect(next.right * 90).toBeCloseTo(14 * 2 / 16);
  });

  it('applies a pending shape only after both slopes of a triangle', () => {
    const chip = new SAA1099();
    put(chip, 2, 0x0e);
    put(chip, 0x18, 0xaa); // repeating triangle
    start(chip);
    for (let i = 0; i < 15; i++) chip.select(0x18);
    chip.write(0xa0); // queue constant zero, no address pulse
    expect(sample(chip, 1).left * 90).toBeCloseTo(14 * 15 / 16);
    for (let i = 0; i < 15; i++) chip.select(0x18);
    expect(sample(chip, 1).left * 90).toBeCloseTo(14 / 16);
    chip.select(0x18);
    chip.select(0x18);
    expect(sample(chip, 1).left).toBe(0);
  });

  it('returns to zero after an eight-step single rising ramp', () => {
    const chip = new SAA1099();
    put(chip, 2, 0xf0);
    put(chip, 0x18, 0xbc);
    start(chip);
    for (let n = 0; n < 8; n++) {
      expect(sample(chip, 1).right * 90).toBeCloseTo(14 * (2 * n) / 16);
      chip.select(0x18);
    }
    expect(sample(chip, 1).right).toBe(0);
  });

  it('clocks an internal envelope from a masked tone generator', () => {
    const chip = new SAA1099();
    put(chip, 2, 0xf0);
    put(chip, 9, 11);
    put(chip, 16, 0x60);
    put(chip, 0x18, 0x8e);
    start(chip);
    const mean = sample(chip, 64000);
    expect(mean.left).toBe(0);
    expect(mean.right).toBeGreaterThan(0);
  });

  it.each([0, 1, 2, 3])('shares one noise sequence within a group at rate %i', mode => {
    const chip = new SAA1099();
    put(chip, 1, 0x0f);
    put(chip, 2, 0xf0);
    put(chip, 0x15, 6);
    put(chip, 0x16, mode);
    put(chip, 8, 255);
    put(chip, 16, 7);
    start(chip);
    const values = new Set<number>();
    for (let i = 0; i < 200; i++) {
      const s = sample(chip, 256);
      expect(s.left).toBe(s.right);
      values.add(s.left);
    }
    expect(values.size).toBeGreaterThan(1);
  });
});
