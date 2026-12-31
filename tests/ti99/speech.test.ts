/**
 * The speech synthesizer on the TI-99/4A: its two ports, how it holds up the
 * CPU, its vocabulary ROM, and its samples on their way to the mixer.
 */

import { describe, expect, it } from 'vitest';
import type { SettingsView } from '@/machines/machine.ts';
import { ti99Entry } from '@/machines/ti99/descriptor.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';

const createTi99 = await ti99Entry.load();

const READ = 0x9000;
const WRITE = 0x9400;
const SPEAK = 0x50;
const SPEAK_EXTERNAL = 0x60;
/** 3 MHz over 8 kHz. */
const SAMPLE = 375;
const IDLE = 0x60;

function console99(speech = true): Ti99Machine {
  const m = createTi99('ti99-4a', null) as Ti99Machine;
  const image = new Uint8Array(0x8000);
  image.set([0x83, 0xE0, 0x01, 0x00]);
  image.set([0x10, 0xFF], 0x100);
  m.loadROM(image);
  m.reset();
  m.setSpeech(speech);
  return m;
}
const write = (m: Ti99Machine, value: number): void => m.cpu.writeWord(WRITE, value << 8);
const read = (m: Ti99Machine): number => m.cpu.readWord(READ) >> 8;
function readRom(m: Ti99Machine, address: number): number {
  for (let i = 0; i < 5; i++) write(m, 0x40 | ((address >> (4 * i)) & 0x0F));
  write(m, 0x10);
  return read(m);
}
const view = (settings: Record<string, unknown>): SettingsView =>
  ({ get: <T,>(key: string, fallback: T): T => (settings[key] ?? fallback) as T });
function vocabulary(): Uint8Array {
  const image = new Uint8Array(0x8000).fill(0xFF);
  image[0] = 0xAA;
  image[0x4000] = 0x5C;
  return image;
}

describe('the ports', () => {
  it('nothing answers when it is not fitted', () => {
    const m = console99(false);
    expect([read(m), readRom(m, 0)]).toEqual([0, 0]);
  });

  it('a program finds it by the >AA its vocabulary opens with', () => {
    const m = console99();
    expect(read(m)).toBe(IDLE);
    expect(readRom(m, 0)).toBe(0xAA);
  });

  it('a write with the buffer full holds the CPU until the chip has room', () => {
    const m = console99();
    write(m, SPEAK_EXTERNAL);
    // Silent frames, two to a byte: 25 ms each.
    for (let i = 0; i < 16; i++) write(m, 0);
    const before = m.cpu.tStates;
    write(m, 0);
    const held = (m.cpu.tStates - before) / SAMPLE;
    expect(held).toBeGreaterThan(200);
    expect(held).toBeLessThanOrEqual(401);
    expect(m.speech.chip.fifoCount).toBe(16);
  });

  it('speaks in real time however far apart the CPU looks', () => {
    const m = console99();
    write(m, SPEAK_EXTERNAL);
    for (let i = 0; i < 9; i++) write(m, 0);
    // Nine bytes of silence: 18 frames, then nothing left.
    m.cpu.tStates += 17 * 200 * SAMPLE;
    expect(read(m) & 0x80).toBe(0x80);
    m.cpu.tStates += 2 * 200 * SAMPLE;
    expect(read(m)).toBe(IDLE);
  });
});

describe('the vocabulary', () => {
  it('is asked for only when the synthesizer is wanted and has none', () => {
    const m = console99(false);
    expect(m.prepare(view({ 'ti99-speech': false }))).toEqual([]);
    const [request] = m.prepare(view({ 'ti99-speech': true }));
    expect(request.expectedBytes).toBe(0x8000);
    request.apply(vocabulary());
    m.setSpeech(true);
    expect(readRom(m, 0x4000)).toBe(0x5C);
    expect(m.prepare(view({ 'ti99-speech': true }))).toEqual([]);
  });

  it('a file that is not one is left out', () => {
    const m = console99();
    m.speech.loadVocabulary(new Uint8Array(0x8000));
    expect([m.speech.vocabulary, readRom(m, 0)]).toEqual([false, 0xAA]);
  });

  it('without it, a word looked up is not there and nothing speaks for ever', () => {
    const m = console99();
    // The root of the word tree: no letters, and no words to either side.
    expect([1, 2, 3, 4, 5].map(a => readRom(m, a))).toEqual([0, 0, 0, 0, 0]);
    for (let i = 0; i < 5; i++) write(m, 0x40 | [0, 0, 1, 0, 0][i]);
    write(m, SPEAK);
    m.cpu.tStates += 3 * 200 * SAMPLE;
    expect(read(m) & 0x80).toBe(0);
  });
});

describe('fitting it', () => {
  it('switches the console off and on, and only when it changes', () => {
    const m = console99();
    m.memory.writeByte(0x8300, 1);
    m.applySettings(view({ 'ti99-speech': true }));
    expect(m.cpu.tStates).toBe(0);
    m.stepInstruction();
    m.applySettings(view({ 'ti99-speech': true }));
    expect(m.cpu.tStates).toBeGreaterThan(0);
    m.applySettings(view({ 'ti99-speech': false }));
    expect([m.cpu.tStates, m.speech.fitted]).toEqual([0, false]);
  });
});

describe('the way to the mixer', () => {
  /** Speak with the chip's samples replaced by a count, to tell them apart. */
  function counted(): Ti99Machine {
    const m = console99();
    let n = 0;
    m.speech.chip.nextSample = () => ++n;
    return m;
  }

  it('plays every sample made during a long wait, in order', () => {
    const m = counted();
    m.mixer.init(8000); // one output sample to each of the chip's
    m.cpu.tStates += 100 * SAMPLE;
    m.speech.sync();
    const out = Array.from({ length: 100 }, () => m.speech.generateSampleMono());
    expect(out.every((v, i) => i === 0 || v > out[i - 1])).toBe(true);
  });

  it('keeps no lasting delay once the mixer has caught up, nor after running without sound', () => {
    const m = counted();
    m.mixer.init(8000);
    for (const forget of [() => m.speech.settle(), () => m.speech.discard()]) {
      m.cpu.tStates += 500 * SAMPLE;
      m.speech.sync();
      forget();
      let heard = 0;
      for (let i = 0; i < 50; i++) {
        m.cpu.tStates += SAMPLE;
        m.speech.sync();
        heard = m.speech.generateSampleMono();
      }
      // The chip's 128 is full scale; at most a few samples behind.
      expect(m.speech.chip.nextSample() - heard * 128).toBeLessThan(10);
    }
  });
});
