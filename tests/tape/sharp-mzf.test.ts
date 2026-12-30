/**
 * Sharp MZ cassettes. The block layout is the SP-1002 monitor's SAVE: leader,
 * mark, then each byte as a 1 and eight bits, a checksum that counts 1 bits,
 * a 1, 256 zeros and the whole again. Its pulses are 240 and 277 µs for a 0,
 * 470 and 500 for a 1; everything here is worked out from those.
 */

import { describe, expect, it } from 'vitest';
import {
  decodeMzfRecording, encodeMzf, mzfBlocks, mzfChecksum, mzfName, mzfPulses, parseMzfFiles,
} from '@/media/tape/sharp-mzf.ts';

/** A header: type 1, load and start at 1200, the name as ASCII. */
function image(name: string, data: readonly number[], type = 1): Uint8Array {
  const b = new Uint8Array(128 + data.length);
  b[0] = type;
  b.fill(0x0D, 1, 18);
  [...name].forEach((ch, i) => { b[1 + i] = ch.charCodeAt(0); });
  b.set([data.length & 0xFF, data.length >> 8, 0x00, 0x12, 0x00, 0x12], 0x12);
  b.set(data, 128);
  return b;
}

const join = (...parts: readonly Uint8Array[]): Uint8Array => Uint8Array.from(parts.flatMap(p => [...p]));

/** Bits from pulses: 355 µs is 1243 of the deck's 3.5 MHz units. */
const bits = (p: Uint32Array, from: number, count: number): string =>
  Array.from({ length: count }, (_, i) => (p[(from + i) * 2] > 1243 ? '1' : '0')).join('');

const HEADER_CYCLES = 22_000 + 40 + 40 + 1 + (130 * 9 + 1) * 2 + 256;

describe('Sharp MZ tape images', () => {
  it('reads the name in Sharp\'s own codes, up to the 0D', () => {
    // "Mz-a b": small letters are not in order.  E3 is a graphic.
    expect(mzfName(Uint8Array.of(0x4D, 0xA2, 0x2D, 0xA1, 0x20, 0x9A, 0xE3, 0x0D, 0x41))).toBe('Mz-a b?');
  });

  it('splits a tape of two files and drops the padding after them', () => {
    const files = parseMzfFiles(join(image('ONE', [1, 2, 3]), image('TWO', [4], 2), new Uint8Array(200)));
    expect(files.map(f => [f.name, f.type, [...f.data]])).toEqual([['ONE', 1, [1, 2, 3]], ['TWO', 2, [4]]]);
  });

  it('takes a last file cut short as padding, but refuses an only file cut short', () => {
    const whole = image('ONE', [1]);
    const cut = image('TWO', new Array(100).fill(7)).subarray(0, 150);
    expect(parseMzfFiles(join(whole, cut)).map(f => f.name)).toEqual(['ONE']);
    expect(() => parseMzfFiles(cut)).toThrow('cut short: 22 of 100 bytes');
  });

  it('fills in a byte lost from the end', () => {
    expect([...parseMzfFiles(image('X', [9, 8, 7]).subarray(0, 130))[0].data]).toEqual([9, 8, 0]);
  });

  it('takes a name that fills its field on a first file only', () => {
    const full = image('SEVENTEEN LETTERS', [1]);
    expect(parseMzfFiles(full)[0].name).toBe('SEVENTEEN LETTERS');
    expect(parseMzfFiles(join(image('A', [1]), full))).toHaveLength(1);
  });

  it('refuses what is not one', () => {
    expect(() => parseMzfFiles(new Uint8Array(500))).toThrow('not a Sharp MZ tape');
    expect(() => parseMzfFiles(new Uint8Array(127).fill(1))).toThrow('not a Sharp MZ tape');
  });

  it('counts 1 bits for the checksum', () => {
    expect(mzfChecksum(Uint8Array.of(0xFF, 0x00, 0x81, 0x10))).toBe(11);
    expect(mzfChecksum(new Uint8Array(0x2000).fill(0xFF))).toBe(0);     // 65,536
  });
});

describe('Sharp MZ tape signal', () => {
  it('lays the data block out as the monitor does', () => {
    const p = mzfPulses(parseMzfFiles(image('A', [0x81]))[0]);
    // 11,000 leader, 20 + 20 + 1, two copies of three bytes and a 1, 256 between
    expect(p.length / 2).toBe(HEADER_CYCLES + 11_000 + 41 + 28 * 2 + 256);
    const at = HEADER_CYCLES + 11_000;
    expect(bits(p, at - 1, 42)).toBe(`0${'1'.repeat(20)}${'0'.repeat(20)}1`);
    const copy = '110000001' + '100000000' + '100000010' + '1';         // 81, then 0002
    expect(bits(p, at + 41, 28)).toBe(copy);
    expect(bits(p, at + 41 + 28 + 256, 28)).toBe(copy);
  });

  it('has no data block for a file of no length', () => {
    expect(mzfPulses(parseMzfFiles(image('A', []))[0]).length / 2).toBe(HEADER_CYCLES);
  });

  it('gives each cycle the monitor\'s own widths, high first', () => {
    const p = mzfPulses(parseMzfFiles(image('A', []))[0]);
    const us = (i: number): number => p[i] / 3.5;
    expect(us(0)).toBeCloseTo(240, 0);
    expect(us(1)).toBeCloseTo(277, 0);
    expect(us(22_000 * 2)).toBeCloseTo(470, 0);
    expect(us(22_000 * 2 + 1)).toBeCloseTo(500, 0);
    expect(mzfBlocks(parseMzfFiles(image('A', [])))[0]).toMatchObject({ kind: 'csw', startLevel: 1 });
  });

  it('describes each file for the tape list', () => {
    const [code, basic] = mzfBlocks(parseMzfFiles(join(image('GAME', [1, 2]), image('LIST', [3], 2))));
    expect(code).toMatchObject({ label: 'GAME', detail: 'CODE · 2 bytes at 1200' });
    expect(basic).toMatchObject({ label: 'LIST', detail: 'BASIC · 1 bytes' });
  });
});

describe('Reading a Sharp MZ recording', () => {
  const two = join(image('ONE', [0x00, 0xFF, 0x5A]), image('TWO', [], 2), image('THREE', [0x33], 3));
  const recorded = (): number[] => parseMzfFiles(two).flatMap(f => [...mzfPulses(f)]);

  it('gives back every file, data or none', () => {
    expect([...encodeMzf(decodeMzfRecording(recorded(), 3_500_000))]).toEqual([...two]);
  });

  it('starts with the first high half when the recording begins low', () => {
    expect(decodeMzfRecording([5000, ...recorded()], 3_500_000, 0).map(f => f.name)).toEqual(['ONE', 'TWO', 'THREE']);
  });

  it('uses the second copy when the first is damaged, and drops a file with both bad', () => {
    const file = parseMzfFiles(image('A', [0x81]))[0];
    const pulses = [...mzfPulses(file)];
    const firstBit = (HEADER_CYCLES + 11_000 + 41 + 1) * 2;             // bit 7 of 81
    pulses[firstBit] = 840;
    expect([...decodeMzfRecording(pulses, 3_500_000)[0].data]).toEqual([0x81]);
    pulses[firstBit + (28 + 256) * 2] = 840;
    expect(decodeMzfRecording(pulses, 3_500_000)).toEqual([]);
  });
});
