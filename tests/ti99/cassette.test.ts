/**
 * The TI-99/4A's cassette port: CRU bit 22 the motor, 25 the sound out, 27 the
 * sound in. The console writes a tape as half-waves of 17 counts of its timer
 * (1088 clocks) for the higher tone and twice that for the lower, and reads it
 * by how far apart the changes are.
 */

import { describe, expect, it } from 'vitest';
import { ti99Entry } from '@/machines/ti99/descriptor.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';
import { encodeWav16 } from '@/media/tape/wav-writer.ts';

const createTi99 = await ti99Entry.load();

const MOTOR = 22;
const OUT = 25;
const IN = 27;
const SHORT = 1088;
const LONG = 2176;
const SECOND = 3_000_000;

function console99(): Ti99Machine {
  const m = createTi99('ti99-4a', null) as Ti99Machine;
  const image = new Uint8Array(0x8000);
  image.set([0x83, 0xE0, 0x01, 0x00]);
  image.set([0x10, 0xFF], 0x100);
  m.loadROM(image);
  m.reset();
  return m;
}
/** Eight bits' worth of each tone, over and over. */
const PULSES = Array.from({ length: 400 }, (_, i) => ((i >> 3) & 1 ? SHORT : LONG));

function record(m: Ti99Machine): void {
  let level = 0;
  for (const pulse of PULSES) {
    m.cpu.cruOut(OUT, level ^= 1);
    m.cpu.tStates += pulse;
  }
  m.cpu.cruOut(OUT, level ^ 1);
}
/** Clocks between changes of the input, looking every 32 of them. */
function changes(m: Ti99Machine, clocks: number): number[] {
  const at: number[] = [];
  let level = m.cpu.cruIn(IN);
  for (const end = m.cpu.tStates + clocks; m.cpu.tStates < end; m.cpu.tStates += 32) {
    const now = m.cpu.cruIn(IN);
    if (now !== level) at.push(m.cpu.tStates);
    level = now;
  }
  return at.slice(1).map((t, i) => t - at[i]);
}
/** A second of a 500 Hz square wave. */
const tone = (): Uint8Array => encodeWav16(Int16Array.from({ length: 8000 }, (_, i) => ((i >> 3) & 1 ? 9000 : -9000)), 8000);

describe('a recording', () => {
  it('is a WAV file that plays back with the same timing', async () => {
    const a = console99();
    record(a);
    const saved = a.services.tape.recordedBytes()!;
    expect(saved.filename).toMatch(/\.wav$/);

    const b = console99();
    const r = await b.services.media.mount(saved.data, saved.filename);
    expect([r.ok, r.target]).toEqual([true, 'tape']);
    b.services.tape.play();
    const heard = changes(b, SECOND * 0.4);
    // The console tells the tones apart at three quarters of the longer.
    const tones = heard.slice(0, 380).map(t => (t < LONG * 0.75 ? 's' : 'L')).join('');
    expect(PULSES.map(p => (p === SHORT ? 's' : 'L')).join('')).toContain(tones);
    expect(tones).toHaveLength(380);
  });

  it('is not made of a stray change or two, nor of the ports being set up', () => {
    const m = console99();
    expect(m.services.tape.recordedBytes()).toBeNull();
    m.cpu.cruOut(OUT, 1);
    m.cpu.cruOut(OUT, 0);
    for (let i = 0; i < 1000; i++) m.cpu.cruOut(18, i & 1);
    expect([m.cassette.recorder.count, m.services.tape.recordedBytes()]).toEqual([1, null]);
  });

  it('does not keep minutes of silence between two saves', () => {
    const m = console99();
    record(m);
    m.cpu.tStates += 60 * SECOND;
    record(m);
    // 16-bit samples at 44.1 kHz.
    expect(m.services.tape.recordedBytes()!.data.length / 88_200).toBeLessThan(3);
  });
});

describe('the tape turns', () => {
  it('only with Play down and the motor on', async () => {
    const m = console99();
    await m.services.media.mount(tone(), 'tone.wav');
    m.cpu.cruOut(MOTOR, 1);
    expect(changes(m, SECOND / 10), 'Play not down').toEqual([]);
    m.services.tape.play();
    m.cpu.cruOut(MOTOR, 0);
    expect(changes(m, SECOND / 10), 'motor off').toEqual([]);
    expect(m.services.tape.seconds).toBeLessThan(0.001);
    m.cpu.cruOut(MOTOR, 1);
    expect(changes(m, SECOND / 10).length).toBeGreaterThan(80);
    expect(m.services.tape.seconds).toBeCloseTo(0.1, 2);
  });

  it('stops where it was when the motor does', async () => {
    const m = console99();
    await m.services.media.mount(tone(), 'tone.wav');
    m.services.tape.play();
    m.cpu.tStates += SECOND / 4;
    m.cpu.cruOut(MOTOR, 0);
    m.cpu.tStates += SECOND;
    m.cpu.cruOut(MOTOR, 1);
    expect(m.services.tape.seconds).toBeCloseTo(0.25, 3);
  });

  it('a file that is not a recording is refused', async () => {
    const r = await console99().services.media.mount(new Uint8Array(100), 'x.wav');
    expect(r.ok).toBe(false);
  });
});

describe('turbo while loading', () => {
  async function playing(): Promise<Ti99Machine> {
    const m = console99();
    await m.services.media.mount(tone(), 'tone.wav');
    m.services.tape.play();
    return m;
  }
  const frame = (m: Ti99Machine, reads: number): void => {
    for (let i = 0; i < reads; i++) m.cpu.cruIn(IN);
    m.cassette.frame(m.cpu.tStates);
  };

  it('needs a program that reads the tape, not just one that lets it run', async () => {
    const m = await playing();
    frame(m, 0);
    expect(m.cassette.turbo).toBe(false);
    frame(m, 100);
    expect(m.cassette.turbo).toBe(true);
  });

  it('ends with the tape, with Stop, and half a second after the last read', async () => {
    const m = await playing();
    frame(m, 100);
    m.services.tape.stop();
    expect(m.cassette.turbo).toBe(false);
    m.services.tape.play();
    expect(m.cassette.turbo).toBe(true);
    for (let i = 0; i < 25; i++) frame(m, 0);
    expect(m.cassette.turbo).toBe(false);
    frame(m, 100);
    m.cpu.tStates += 2 * SECOND;
    frame(m, 100);
    expect(m.cassette.turbo).toBe(false);
  });

  it('can be turned off', async () => {
    const m = await playing();
    m.applySettings({ get: <T,>(key: string, fallback: T): T => (key === 'tape-turbo-load' ? false : fallback) as T });
    frame(m, 100);
    expect(m.cassette.turbo).toBe(false);
  });
});
