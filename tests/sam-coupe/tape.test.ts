import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createFrameIndicators } from '@/machines/machine.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { encodeWav16 } from '@/media/tape/wav-writer.ts';
import { expectBasicOutput } from './basic.ts';

// Hand-authored TZX 1.20 fixtures. The timing reference is
// sam-coupe-spec/firmware.md, "Cassette signal path".
function tzx(...body: number[]) {
  return Uint8Array.of(90, 88, 84, 97, 112, 101, 33, 26, 1, 20, ...body);
}
const leader = tzx(0x12, 0x78, 8, 0xff, 0xff); // 65535 pulses at 2168 ticks

async function setup(data: Uint8Array = leader, filename = 'test.tzx') {
  const m = new SamCoupeMachine('sam-coupe', null, 256);
  m.reset();
  const { media, tape, probe } = m.services;
  const mounted = await media.mount(data, filename);
  expect(mounted.target).toBe('tape');
  function ear(t: number, row = 0xff) { return readPort(m, row * 256 + 254, t) & 64; }
  function poll(start: number) {
    for (let i = 0; i < 100; i++) ear(start + i * 48);
  }
  return { m, tape: tape!, probe, ear, poll };
}

describe('SAM cassette pins', () => {
  it('samples EAR on every row without disturbing the low keyboard contacts', async () => {
    const { m, tape, ear } = await setup(tzx(0x13, 3, 7, 0, 14, 0, 7, 0));
    expect(ear(0)).toBe(64); // pull-up
    tape.resume();
    m.keyboard.charDown('a');
    expect(readPort(m, 0xfdfe, 11) & 0x5f).toBe(0x1e);
    expect(readPort(m, 0xfdfe, 12) & 0x5f).toBe(0x5e);
    expect(ear(35)).toBe(64);
    expect(ear(36)).toBe(0);
    expect(ear(48)).toBe(64);
    expect(tape.playing).toBe(false);
  });

  it('applies a 1 ms gap in real time and honors a partial final byte', async () => {
    // One bit (1) of pure data. Two 14-tick pulses followed by a pause.
    const { ear, tape } = await setup(tzx(0x14, 7, 0, 14, 0, 1, 1, 0, 1, 0, 0, 0x80,
      0x13, 2, 7, 0, 7, 0));
    tape.play();
    expect(ear(24)).toBe(64);
    expect(ear(48)).toBe(0);
    expect(ear(6059)).toBe(0);
    expect(ear(6060)).toBe(64);
  });

  it.each(['wav', 'csw'])('plays %s at its capture rate and retains polarity on restart', async format => {
    // A 10 kHz recording, high for ten samples (1 ms), then low for ten.
    const samples = new Int16Array(20).fill(15000, 0, 10).fill(-15000, 10);
    const bytes = format === 'wav' ? encodeWav16(samples, 10000)
      : Uint8Array.of(...Buffer.from('Compressed Square Wave'), 26, 1, 1, 0x10, 0x27, 1, 1, 0, 0, 0, 10, 10);
    const { tape, ear } = await setup(bytes, 'pulse.' + format);
    tape.stop();
    tape.play();
    expect(ear(5999)).toBe(64);
    expect(ear(6000)).toBe(0);
    expect(ear(12000)).toBe(64);
  });

  it('records only MIC transitions, preserving the native clock and starting level', async () => {
    const { m, tape } = await setup();
    writePort(m, 0xfe, 8, 100);
    writePort(m, 0xfe, 0x1f, 120); // speaker and border only
    expect(tape.recordedBytes!()).toBeNull();
    writePort(m, 0xfe, 0x10, 1588);
    writePort(m, 0xfe, 8, 3084);
    writePort(m, 0xfe, 0, 3196);
    const file = tape.recordedBytes!()!;
    expect(file.filename).toMatch(/\.tzx$/);
    expect(file.data).toEqual(tzx(
      0x2b, 1, 0, 0, 0, 1, // signal high
      0x18, 21, 0, 0, 0, 0, 0, 0x80, 0x8d, 0x5b, 1, 3, 0, 0, 0, // CSW, 6 MHz
      0, 0xd0, 5, 0, 0, 0, 0xd8, 5, 0, 0, 112,
    ));
    m.reset();
    expect(tape.recordedBytes!()).toBeNull();
  });
});

describe('SAM transport', () => {
  it('starts on sustained polling, respects Pause and Stop, and re-arms on replacement', async () => {
    const { m, tape, probe, ear, poll } = await setup();
    m.applySettings({ get: (_key, fallback) => fallback });
    for (let row = 0; row < 9; row++) ear(row * 96, 255 ^ (1 << row));
    expect(tape.paused).toBe(true);
    poll(10000);
    expect(tape.paused).toBe(false);
    const out = createFrameIndicators();
    probe.sample(out);
    expect(out.tapeTurbo).toBe(true);
    expect(out.tapeIn).toBe(1);
    tape.pause();
    poll(20000);
    expect(tape.paused).toBe(true);
    probe.sample(out);
    expect(out.tapeTurbo).toBe(false);
    tape.resume();
    tape.stop();
    poll(30000);
    expect(tape.playing).toBe(false);
    await m.services.media.mount(leader, 'new.TZX');
    poll(40000);
    expect(tape.playing && !tape.paused).toBe(true);
  });

  it('preserves the remaining pulse on pause and restarts at the selected block on seek', async () => {
    const { ear, tape } = await setup(tzx(0x12, 7, 0, 50, 0, 0x12, 14, 0, 50, 0));
    tape.play();
    expect(ear(7)).toBe(0);
    tape.pause();
    expect(ear(1007)).toBe(64);
    tape.resume();
    expect(ear(1011)).toBe(0);
    expect(ear(1012)).toBe(64);
    tape.seek(1);
    expect(ear(1035)).toBe(0);
    expect(ear(1036)).toBe(64);
    tape.rewind();
    expect(ear(1048)).toBe(64);
    tape.eject();
    expect(tape.loaded).toBe(false);
    expect(ear(1049)).toBe(64);
  });

  it('requires explicit resume after a TZX stop even when EAR polling continues', async () => {
    const { ear, tape, poll } = await setup(tzx(0x12, 7, 0, 2, 0, 0x20, 0, 0, 0x12, 14, 0, 10, 0));
    tape.play();
    ear(24);
    poll(50);
    expect(tape.position).toBe(2);
    expect(tape.paused).toBe(true);
    tape.resume();
    expect(ear(4825)).toBe(0);
    expect(ear(4826)).toBe(64);
  });

  it('advances an unattended tape, then rewinds only at the host tick', async () => {
    const { m, tape, probe } = await setup(tzx(0x12, 7, 0, 100, 0));
    tape.play();
    m.runUntil(1);
    const out = createFrameIndicators();
    probe.sample(out);
    expect(out.tapeFinished).toBe(true);
    expect(tape.position).toBe(1);
    probe.frameTick!(out);
    expect(tape.position).toBe(0);
    expect(tape.playing).toBe(false);
  });

  it('restores a manually paused tape without letting the loader unpause it', async () => {
    const { tape, poll } = await setup();
    tape.play();
    tape.pause();
    const state = tape.stashState()!;
    tape.eject();
    tape.restoreStash(state, 'held.tzx');
    poll(100);
    expect(tape.paused).toBe(true);
    expect(tape.name).toBe('held.tzx');
    expect(await tape.mountBytes(leader, 'restored.tzx')).toBe(true);
    expect(tape.playing).toBe(false);
    poll(6000);
    expect(tape.playing && !tape.paused).toBe(true);
  });
});

describe('SAM tape headers', () => {
  it('recognizes a native CODE header with a two-page biased length and leaves bad parity untouched', async () => {
    const bytes = new Uint8Array(84);
    bytes.set([82, 0, 1, 19, ...Buffer.from('sample    ')]);
    bytes.set([2, 3, 0x80], 3 + 34);
    bytes[83] = bytes.subarray(2, 83).reduce((xor, b) => xor ^ b, 0);
    const { m, tape } = await setup(bytes, 'code.tap');
    expect(tape.blocks[0]).toMatchObject({ name: 'sample', size: 32771, detail: 'Code · 32771 bytes' });
    bytes[83] ^= 1;
    await m.services.media.mount(bytes, 'bad.tap');
    expect(tape.blocks[0].name).toBeUndefined();
    expect(tape.rawBlocks[0]).toMatchObject({ rawBytes: bytes.slice(2) });
    const result = await m.services.media.mount(bytes.slice(0, -1), 'truncated.tap');
    expect(result.ok).toBe(false);
    expect(tape.name).toBe('bad.tap');
  });
});

const rom = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');
it.skipIf(!existsSync(rom)).each([112, 35])(
  'MGT 3.0 records BASIC at tape speed %i and loads it on a fresh SAM with F7', async speed => {
    function boot() {
      const m = new SamCoupeMachine('sam-coupe', null, 256);
      m.loadROM(new Uint8Array(readFileSync(rom)));
      m.reset();
      m.runUntil(180);
      function key(c: string) {
        expect(m.keyboard.charDown(c)).toBe(true);
        m.runUntil(4);
        m.keyboard.charUp(c);
        m.runUntil(5);
      }
      function enter(line: string) {
        for (const c of line + '\n') key(c);
        m.runUntil(15);
      }
      key(' ');
      m.runUntil(25);
      return { m, enter, key };
    }
    const writer = boot();
    writer.enter('device t' + speed);
    writer.enter('10 print 42');
    writer.enter('save "hello"');
    writer.key(' '); // Start tape and then press a key
    writer.m.runUntil(610);
    const file = writer.m.services.tape!.recordedBytes!()!;
    writer.m.destroy();

    const reader = boot();
    const { m } = reader;
    expect((await m.services.media.mount(file.data, file.filename)).ok).toBe(true);
    m.runUntil(30);
    expect(m.services.tape!.paused).toBe(true); // normal keyboard scan
    reader.key('F7');
    m.runUntil(30);
    expect(m.cassette.loading).toBe(true);
    m.runUntil(610);
    reader.enter('run');
    expectBasicOutput(m, '42');
    m.destroy();
  }, 20000,
);
