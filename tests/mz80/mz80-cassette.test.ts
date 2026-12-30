/**
 * The MZ-80K's cassette deck as the 8255 sees it: PC3 rising turns the motor
 * over, PC4 says it runs, PC5 is the tape. No ROM.
 */

import { describe, expect, it } from 'vitest';
import { mzfBlocks, parseMzfFiles } from '@/media/tape/sharp-mzf.ts';
import { Mz80Machine } from '@/machines/mz80/mz80-machine.ts';

const SENSE = 0x10;
const DATA = 0x20;

function image(type = 1, start = 0x1200): Uint8Array {
  const b = new Uint8Array(129);
  b[0] = type;
  b.fill(0x0D, 1, 18);
  b[1] = 0x41;
  b.set([1, 0, 0x00, 0x12, start & 0xFF, start >> 8], 0x12);
  return b;
}

/** Spinning in RAM at 1200, the 8255 set up, and on for a frame. */
function machine(): Mz80Machine {
  const m = new Mz80Machine('mz80k');
  m.loadROM(new Uint8Array(0x1000));
  m.reset();
  m.memory.writeByte(0x1200, 0x18);
  m.memory.writeByte(0x1201, 0xFE);
  m.cpu.pc = 0x1200;
  m.runUntil(1);
  m.board.write(0xE003, 0x8A);
  return m;
}
const portC = (m: Mz80Machine): number => m.board.read(0xE002);
/** 06 then 07 to the control port: PC3 low, then high. */
const pulse = (m: Mz80Machine): void => { m.board.write(0xE003, 0x06); m.board.write(0xE003, 0x07); };
const mount = (m: Mz80Machine): void => m.services.tape.mountBlocks(mzfBlocks(parseMzfFiles(image())), 'a.mzf');

describe('MZ-80K cassette motor', () => {
  it('turns over on each rise of PC3 and not on the fall', () => {
    const m = machine();
    const seen = [portC(m) & SENSE];
    for (const v of [0x06, 0x07, 0x07, 0x06, 0x07]) { m.board.write(0xE003, v); seen.push(portC(m) & SENSE); }
    expect(seen).toEqual([0, 0, SENSE, SENSE, SENSE, 0]);
  });

  it('is not started by the monitor setting PC3 as it powers up', () => {
    const m = new Mz80Machine('mz80k');
    m.loadROM(new Uint8Array(0x1000));
    m.reset();
    m.board.write(0xE003, 0x8A);
    pulse(m);
    expect(portC(m) & SENSE).toBe(0);
  });

  it('cannot run with PLAY up, and starts when it is pressed', () => {
    const m = machine();
    mount(m);
    m.services.tape.stop();
    pulse(m);
    expect(portC(m) & SENSE).toBe(0);
    m.services.tape.play();
    expect(portC(m) & SENSE).toBe(SENSE);
  });

  it('moves the tape only while it runs', () => {
    const m = machine();
    mount(m);
    m.runUntil(30);
    expect(m.cassette.deck.seconds).toBe(0);
    pulse(m);
    m.runUntil(60);
    // 60 frames of 16.64 ms
    expect(m.cassette.deck.seconds).toBeCloseTo(0.998, 1);
    pulse(m);
    const at = m.cassette.deck.seconds;
    m.runUntil(30);
    expect(m.cassette.deck.seconds).toBe(at);
  });

  it('puts the tape on PC5, high for 240 µs and low for 277 in the leader', () => {
    const m = machine();
    mount(m);
    pulse(m);
    const start = m.cpu.tStates;
    const at = (us: number): number => { m.cassette.advanceTo(start + us * 2); return m.cassette.level ? DATA : 0; };
    expect([at(120), at(380), at(517 + 120), at(517 + 380)]).toEqual([DATA, 0, DATA, 0]);
  });
});

describe('MZ-80K tape turbo', () => {
  /** 1200: LD A,(E002) ; JR 1200, which is what a loader spends its time on. */
  const reading = (): Mz80Machine => {
    const m = machine();
    [0x3A, 0x02, 0xE0, 0x18, 0xFB].forEach((b, i) => m.memory.writeByte(0x1200 + i, b));
    m.cpu.pc = 0x1200;
    mount(m);
    return m;
  };
  const settings = (turbo: boolean) => ({
    get: <T,>(key: string, fallback: T): T => (key === 'tape-turbo-load' ? turbo as T : fallback),
  });

  it('comes on while a program reads a moving tape, and goes off after it stops', () => {
    const m = reading();
    m.runUntil(5);
    expect(m.tapeTurboActive).toBe(false);
    pulse(m);
    m.runUntil(2);
    expect(m.tapeTurboActive).toBe(true);
    pulse(m);
    m.runUntil(30);
    expect(m.tapeTurboActive).toBe(false);
  });

  it('stays off when the user has turned it off', () => {
    const m = reading();
    m.applySettings(settings(false));
    pulse(m);
    m.runUntil(10);
    expect(m.tapeTurboActive).toBe(false);
  });
});

describe('MZ-80K cassette recording', () => {
  it('records PC1 with the motor on, and holds the mounted tape still', () => {
    const m = machine();
    mount(m);
    const edge = (high: boolean, t: number): void => m.cassette.write(high, t);
    edge(true, 1000); edge(false, 1480);
    expect(m.cassette.recorder.count).toBe(0);
    pulse(m);
    const t = m.cpu.tStates;
    const before = m.cassette.deck.seconds;
    for (let i = 0; i < 100; i++) { edge(true, t + i * 1034); edge(false, t + i * 1034 + 480); }
    m.cassette.advanceTo(t + 200_000);
    expect(m.cassette.recorder.count).toBeGreaterThan(190);
    expect(m.cassette.deck.seconds).toBe(before);
  });

  it('keeps a mounted tape and its place in a saved snapshot', async () => {
    const m = machine();
    mount(m);
    pulse(m);
    m.runUntil(20);
    const saved = await m.services.snapshots.save('.mz80state');
    const copy = machine();
    const r = await copy.services.media.mount(saved, 'x.mz80state');
    expect(r.ok, r.ok ? '' : r.message).toBe(true);
    copy.cassette.advanceTo(m.cpu.tStates);
    expect([copy.cassette.motor, copy.cassette.deck.blocks.length, copy.cassette.deck.seconds])
      .toEqual([true, 1, m.cassette.deck.seconds]);
  });
});

describe('MZ-80K tapes dropped on it', () => {
  const message = async (data: Uint8Array, name = 'a.mzf'): Promise<string> => {
    const m = machine();
    return (await m.services.media.mount(data, name)).message ?? '';
  };

  it('says what is needed when it cannot start one', async () => {
    expect(await message(image(1))).toContain('reset to run it');
    expect(await message(image(2))).toContain('when Sharp BASIC has been fetched');
    expect(await message(image(5))).toContain('MZ-700');
  });

  it('takes data that is not a program without promising to run it', async () => {
    expect(await message(image(1, 0x0000))).toBe('Tape loaded: a.mzf');
  });

  it('accepts exactly the extensions the picker offers', () => {
    const m = machine();
    const tape = m.services.media.accepts().filter(a => a.target === 'tape').map(a => a.ext);
    expect(tape).toEqual(['.mzf', '.m12', '.mzt', '.wav']);
  });
});
