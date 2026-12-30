/**
 * TMS5200 against TI's TMS5220 data manual (June 1981) for the commands, status
 * bits, buffer and frame format, and US patent 4,335,277 for the pitch table.
 *
 * Speech data is written here as the bit fields the manual gives, highest bit
 * first. The vocabulary memory sends a byte from its top bit down, the chip's
 * own buffer from its bottom bit up.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { Tms5200 } from '@/cores/tms5200.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** A frame is 25 ms: 200 samples at 8 kHz. */
const FRAME = 200;
const TALKING = 0x80;
const LOW = 0x40;
const EMPTY = 0x20;
const IDLE = LOW | EMPTY;

const READ_BYTE = 0x10;
const LOAD_ADDRESS = 0x40;
const SPEAK = 0x50;
const SPEAK_EXTERNAL = 0x60;
const RESET = 0x70;

const STOP = '1111';
const SILENT = '0000';
const bin = (value: number, bits: number): string => value.toString(2).padStart(bits, '0');
/** The coefficients' widths: 5, 5, 4, 4, 4, 4, 4, 3, 3, 3 bits. */
const K_ALL = '10000 10000 1000 1000 1000 1000 1000 100 100 100'.replace(/ /g, '');
const K_UNVOICED = '10000 10000 1000 1000'.replace(/ /g, '');
const voiced = (energy: number, pitch: number, k = K_ALL): string => bin(energy, 4) + '0' + bin(pitch, 6) + k;
const unvoiced = (energy: number): string => bin(energy, 4) + '0' + '000000' + K_UNVOICED;
const repeat = (energy: number, pitch: number): string => bin(energy, 4) + '1' + bin(pitch, 6);

const bytes = (bits: string, lowFirst: boolean): number[] =>
  (bits.match(/.{1,8}/g) ?? []).map(b => parseInt(lowFirst ? [...b.padEnd(8, '0')].reverse().join('') : b.padEnd(8, '0'), 2));

let chip: Tms5200;
beforeEach(() => {
  chip = new Tms5200();
  chip.reset();
});

function setAddress(address: number): void {
  for (let i = 0; i < 5; i++) chip.write(LOAD_ADDRESS | ((address >> (4 * i)) & 0x0F));
}
function readByte(): number {
  chip.write(READ_BYTE);
  return chip.read();
}
function run(samples: number): number[] { return Array.from({ length: samples }, () => chip.nextSample()); }
/** Speak `bits` from the vocabulary at address 0; the samples until it is over. */
function speak(bits: string): number[] {
  chip.rom.data = Uint8Array.from([...bytes(bits, false), ...new Array<number>(64).fill(0xFF)]);
  setAddress(0);
  chip.write(SPEAK);
  const out: number[] = [];
  while (chip.talking && out.length < 100 * FRAME) out.push(chip.nextSample());
  return out;
}

describe('commands', () => {
  it('an idle chip has an empty buffer and is not talking', () => {
    expect(chip.read()).toBe(IDLE);
  });

  it('Load Address takes the lowest four bits first, and Read Byte moves on', () => {
    chip.rom.data = new Uint8Array(0x8000);
    chip.rom.data.set([0xAA, 0x35], 0x1234);
    setAddress(0x1234);
    expect([readByte(), readByte()]).toEqual([0xAA, 0x35]);
  });

  it('the byte fetched is read once; the status follows', () => {
    chip.rom.data = Uint8Array.of(0x5A);
    setAddress(0);
    chip.write(READ_BYTE);
    expect([chip.read(), chip.read()]).toEqual([0x5A, IDLE]);
  });

  it('does not fetch a byte while talking', () => {
    chip.rom.data = new Uint8Array(64);
    setAddress(0);
    chip.write(SPEAK);
    chip.write(READ_BYTE);
    expect(chip.read()).toBe(TALKING | IDLE);
  });

  it('a Load Address made while talking waits, and holds up the next write', () => {
    chip.rom.data = Uint8Array.from(bytes(SILENT + SILENT + STOP, false));
    setAddress(0);
    chip.write(SPEAK);
    run(1);
    chip.write(LOAD_ADDRESS | 5);
    expect(chip.ready).toBe(false);
    run(4 * FRAME);
    expect([chip.talking, chip.ready, chip.rom.address & 0x0F]).toEqual([false, true, 5]);
  });

  it('Reset stops speech at once', () => {
    chip.rom.data = new Uint8Array(64);
    setAddress(0);
    chip.write(SPEAK);
    run(300);
    chip.write(RESET);
    expect(chip.read()).toBe(IDLE);
  });
});

describe('Speak External', () => {
  it('starts to talk at the ninth byte, when the buffer is no longer low', () => {
    chip.write(SPEAK_EXTERNAL);
    for (let i = 0; i < 8; i++) chip.write(0);
    expect(chip.status).toBe(LOW);
    chip.write(0);
    expect(chip.status).toBe(TALKING);
  });

  it('holds sixteen bytes, and takes the next once a frame has used one', () => {
    chip.write(SPEAK_EXTERNAL);
    for (let i = 0; i < 15; i++) chip.write(0);
    expect(chip.ready).toBe(true);
    chip.write(0);
    expect(chip.ready).toBe(false);
    // Two silent frames of four bits are a byte.
    run(FRAME * 2);
    expect(chip.ready).toBe(true);
  });

  it('takes every byte as data, commands too', () => {
    chip.write(SPEAK_EXTERNAL);
    for (let i = 0; i < 9; i++) chip.write(RESET);
    expect([chip.talking, chip.fifoCount]).toEqual([true, 9]);
  });

  it('sends the lowest bit of a byte first', () => {
    // Low half 1111: the first frame is the end. High half: the second.
    for (const [byte, frames] of [[0x0F, 1], [0xF0, 2]]) {
      chip.write(SPEAK_EXTERNAL);
      for (let i = 0; i < 9; i++) chip.write(byte);
      let n = 0;
      while (chip.talking && n < 10 * FRAME) { chip.nextSample(); n++; }
      // The frame the end is read in is played out, and the next begins with it.
      expect(Math.floor((n - 1) / FRAME), `>${byte.toString(16)}`).toBe(frames);
      chip = new Tms5200();
    }
  });

  it('a buffer that runs dry ends speech, and the chip takes commands again', () => {
    chip.write(SPEAK_EXTERNAL);
    for (let i = 0; i < 9; i++) chip.write(0);
    run(17 * FRAME);
    expect(chip.talking).toBe(true);
    run(2 * FRAME);
    expect(chip.status).toBe(IDLE);
    chip.rom.data = Uint8Array.of(0x77);
    setAddress(0);
    expect(readByte()).toBe(0x77);
  });

  it('throws away what an earlier phrase left in the buffer', () => {
    chip.write(SPEAK_EXTERNAL);
    for (let i = 0; i < 16; i++) chip.write(0xFF);
    run(3 * FRAME);
    expect(chip.talking).toBe(false);
    expect(chip.fifoCount).toBeGreaterThan(0);
    chip.write(SPEAK_EXTERNAL);
    expect(chip.fifoCount).toBe(0);
  });
});

describe('frames', () => {
  // 4 bits of energy; a repeat bit and 6 of pitch; then 39 bits for ten
  // coefficients or 18 for four.
  it.each([
    ['voiced', voiced(8, 20), 50],
    ['unvoiced', unvoiced(8), 29],
    ['repeated', repeat(8, 20), 11],
    ['silent', SILENT, 4],
  ])('a %s frame has the length the manual gives', (_name, frame, bits) => {
    expect(frame.length).toBe(bits);
    const times = 8;
    const samples = speak(frame.repeat(times) + STOP);
    // One frame of delay before the stop frame takes effect.
    expect(Math.round(samples.length / FRAME)).toBe(times + 1);
    expect(chip.rom.address).toBe(Math.floor((bits * times + STOP.length) / 8));
  });

  it('the same data ends at the same place whatever the words before it', () => {
    const phrase = voiced(5, 9) + repeat(6, 10) + unvoiced(3) + SILENT + repeat(2, 0) + voiced(1, 63) + STOP;
    speak(phrase);
    expect(chip.rom.address).toBe(Math.floor(phrase.length / 8));
  });
});

describe('sound', () => {
  /** A phrase of `frames` like frames: the last few samples before it ends. */
  const steady = (frame: string, frames = 8): number[] => speak(frame.repeat(frames) + STOP).slice(-3 * FRAME, -FRAME);

  // Pitch codes 1, 20 and 63 are periods of 14, 34 and 211 samples.
  it.each([[1, 14], [20, 34], [40, 81]])('voiced sound with pitch code %i repeats every %i samples', (code, period) => {
    const out = steady(voiced(10, code));
    expect(Math.max(...out.map(Math.abs))).toBeGreaterThan(4);
    const drift = out.slice(period).map((v, i) => Math.abs(v - out[i]));
    expect(Math.max(...drift)).toBeLessThanOrEqual(1);
    const half = Math.floor(period / 2);
    expect(Math.max(...out.slice(half).map((v, i) => Math.abs(v - out[i])))).toBeGreaterThan(4);
  });

  it('unvoiced sound does not repeat', () => {
    const out = steady(unvoiced(12));
    for (let lag = 1; lag < 120; lag++) {
      expect(out.slice(lag).some((v, i) => Math.abs(v - out[i]) > 2), `lag ${lag}`).toBe(true);
    }
  });

  it('more energy is louder, and none is silence', () => {
    const power = (energy: number): number => steady(voiced(energy, 20)).reduce((sum, v) => sum + v * v, 0);
    expect(power(12)).toBeGreaterThan(power(8) * 2);
    expect(steady(voiced(10, 20) + SILENT.repeat(4), 1).every(v => v === 0)).toBe(true);
  });

  it('is silent when nobody speaks', () => {
    expect(run(500).every(v => v === 0)).toBe(true);
  });
});

it('a saved chip carries on in the middle of a word', () => {
  chip.rom.data = Uint8Array.from([...bytes(voiced(9, 20) + unvoiced(9) + voiced(12, 5) + repeat(7, 9) + STOP, false), 0xFF]);
  setAddress(0);
  chip.write(SPEAK);
  run(333);
  const w = new StateWriter();
  chip.saveState(w);
  const other = new Tms5200();
  other.rom.data = chip.rom.data;
  other.loadState(new StateReader(w.finish()));
  expect(Array.from({ length: 1200 }, () => other.nextSample())).toEqual(run(1200));
  expect([other.talking, other.spoken]).toEqual([false, 1]);
});
