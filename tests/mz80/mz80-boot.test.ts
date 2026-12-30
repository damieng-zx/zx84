/**
 * The real SP-1002 monitor on the MZ-80K. Runs with the ROMs in ZX84_ROM_DIR
 * (default mcp/.cache), and is skipped without them.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { mzfBlocks, mzfPulses, parseMzfFiles } from '@/media/tape/sharp-mzf.ts';
import { mzScreenText } from '@/ocr/sharp-mz.ts';
import { Mz80Machine } from '@/machines/mz80/mz80-machine.ts';

const DIR = process.env.ZX84_ROM_DIR ?? resolve('mcp/.cache');
const FILES = ['mz80/sp1002.rom', 'mz80/mz80k-chargen.rom'].map(f => resolve(DIR, f));
const BASIC = resolve(DIR, 'mz80/sp5025.mzf');
const haveRoms = FILES.every(f => existsSync(f));

function boot(): Mz80Machine {
  const m = new Mz80Machine('mz80k');
  m.loadROM(new Uint8Array(Buffer.concat(FILES.map(f => readFileSync(f)))));
  m.reset();
  m.runUntil(30);
  return m;
}

const screen = (m: Mz80Machine): string => mzScreenText(m.memory.getVram());

function type(m: Mz80Machine, text: string): void {
  for (const ch of text) {
    expect(m.keyboard.charDown(ch), `a key for ${ch}`).toBe(true);
    m.runUntil(5);
    m.keyboard.charUp(ch);
    m.runUntil(5);
  }
}

/** Run until the tape has stopped for half a second, longer than between a
 *  header and its data, and autostart has nothing left to do. */
function finishTape(m: Mz80Machine): void {
  m.runUntil(60);
  for (let f = 0, still = 0; f < 9000 && still < 30; f += 5) {
    m.runUntil(5);
    still = m.cassette.motor || m.autostart.pending ? 0 : still + 5;
  }
}

/** Machine code at 1200 that puts A (code 01) at the top left and stops. */
function codeTape(name = 'TEST'): Uint8Array {
  const code = [0x3E, 0x01, 0x32, 0x00, 0xD0, 0x18, 0xFE];
  const b = new Uint8Array(128 + code.length);
  b[0] = 1;
  b.fill(0x0D, 1, 18);
  [...name].forEach((ch, i) => { b[1 + i] = ch.charCodeAt(0); });
  b.set([code.length, 0, 0x00, 0x12, 0x00, 0x12], 0x12);
  b.set(code, 128);
  return b;
}

describe.skipIf(!haveRoms)('MZ-80K loading from tape', () => {
  it('types LOAD for a machine-code tape, which runs', async () => {
    const m = boot();
    expect((await m.services.media.mount(codeTape(), 'test.mzf')).message).toBe('Tape loaded: test.mzf');
    finishTape(m);
    expect(screen(m)).toContain('LOADING TEST');
    expect([m.memory.getVram()[0], m.cpu.pc]).toEqual([0x01, 0x1205]);
    expect(m.cassette.motor).toBe(false);
  });

  it('reads the second copy when the first is damaged', () => {
    const m = boot();
    const [file] = parseMzfFiles(codeTape());
    const [block] = mzfBlocks([file]);
    const pulses = mzfPulses(file);
    // Bit 7 of the header's first byte, and of the data's, from 0 to 1.
    const header = 22_000 + 81;
    const data = header + (130 * 9 + 1) * 2 + 256 + 11_000 + 41;
    for (const cycle of [header + 1, data + 1]) pulses[cycle * 2] = 1645;
    m.services.tape.mountBlocks([{ ...block, pulses } as typeof block], 'x');
    type(m, 'LOAD\n');
    finishTape(m);
    expect([m.memory.getVram()[0], m.cpu.pc]).toEqual([0x01, 0x1205]);
  });

  it('finds the file asked for by name, further along the tape', () => {
    const m = boot();
    const tape = Uint8Array.from([...codeTape('FIRST'), ...codeTape('SECOND')]);
    m.services.tape.mountBlocks(mzfBlocks(parseMzfFiles(tape)), 'x');
    type(m, 'LOADSECOND\n');
    finishTape(m);
    expect(screen(m)).toContain('FOUND FIRST');
    expect(screen(m)).toContain('LOADING SECOND');
  });

  it('asks for PLAY when it is up, and goes on when it is pressed', () => {
    const m = boot();
    m.services.tape.mountBlocks(mzfBlocks(parseMzfFiles(codeTape())), 'x');
    m.services.tape.stop();
    type(m, 'LOAD\n');
    m.runUntil(60);
    expect(screen(m)).toContain('PLAY');
    m.services.tape.play();
    finishTape(m);
    expect(m.memory.getVram()[0]).toBe(0x01);
  });
});

// Minutes of tape: seconds here, and more when the computer is busy.
describe.skipIf(!haveRoms || !existsSync(BASIC))('MZ-80K with SP-5025 BASIC', { timeout: 30_000 }, () => {
  function inBasic(): Mz80Machine {
    const m = boot();
    m.autostart.basic = parseMzfFiles(new Uint8Array(readFileSync(BASIC)))[0];
    m.autostart.startInBasic = true;
    m.reset();
    m.runUntil(150);
    return m;
  }
  const line = (m: Mz80Machine, text: string): void => { type(m, `${text}\n`); m.runUntil(25); };

  it('starts in BASIC as its tape would', () => {
    expect(screen(inBasic())).toContain('34680 BYTES\nREADY');
  });

  it('saves a program to an .mzf that starts itself on another machine', async () => {
    const m = inBasic();
    line(m, '10 PRINT 6*7');
    line(m, 'SAVE "SUM"');
    finishTape(m);
    const saved = m.services.tape.recordedBytes();
    expect(saved?.filename).toBe('SUM.mzf');
    const [file] = parseMzfFiles(saved!.data);
    expect([file.type, file.name]).toEqual([2, 'SUM']);

    const other = boot();
    other.autostart.basic = m.autostart.basic;
    await other.services.media.mount(saved!.data, 'SUM.mzf');
    finishTape(other);
    expect(screen(other).split('\n').slice(-4)).toEqual(['READY', 'RUN', ' 42', 'READY']);
  });

  /** 10 PRINT 7 as SP-5025 saves it (85 is PRINT), called SEVEN. */
  function seven(): Uint8Array {
    const b = new Uint8Array(128 + 10);
    b[0] = 2;
    b.fill(0x0D, 1, 18);
    [...'SEVEN'].forEach((ch, i) => { b[1 + i] = ch.charCodeAt(0); });
    b.set([10, 0, 0x06, 0x48], 0x12);
    b.set([8, 0, 10, 0, 0x85, 0x20, 0x37, 0x0D, 0, 0], 128);
    return b;
  }

  it('hurries from the drop to the RUN without a break, and then stops', async () => {
    const m = boot();
    m.autostart.basic = parseMzfFiles(new Uint8Array(readFileSync(BASIC)))[0];
    await m.services.media.mount(seven(), 'x.mzf');
    let changes = 0;
    for (let f = 0, was = false; f < 1700; f++) {
      m.runUntil(1);
      if (m.tapeTurboActive !== was) { changes++; was = !was; }
    }
    expect([changes, m.tapeTurboActive]).toEqual([2, false]);
    expect(screen(m).split('\n').slice(-3)).toEqual(['RUN', ' 7', 'READY']);
  });

  it('still types RUN for a name with no end, which BASIC takes seconds to print', async () => {
    const tape = seven();
    tape.fill(0x00, 6, 0x12);                       // no 0D in the name field
    tape.fill(0x00, 0x18, 0x80);
    const m = boot();
    m.autostart.basic = parseMzfFiles(new Uint8Array(readFileSync(BASIC)))[0];
    await m.services.media.mount(tape, 'x.mzf');
    finishTape(m);
    expect(screen(m).split('\n').slice(-3)).toEqual(['RUN', ' 7', 'READY']);
  });

  it('starts a program dropped before the BASIC has been fetched', async () => {
    const m = boot();
    await m.services.media.mount(seven(), 'x.mzf');
    m.runUntil(100);
    expect(m.tapeTurboActive).toBe(false);
    m.autostart.basic = parseMzfFiles(new Uint8Array(readFileSync(BASIC)))[0];
    finishTape(m);
    expect(screen(m).split('\n').slice(-3)).toEqual(['RUN', ' 7', 'READY']);
  });

  it('gives up, and lets go of turbo, on a tape with nothing BASIC wants', async () => {
    const m = inBasic();
    const tape = seven();
    tape[0] = 2;
    await m.services.media.mount(tape, 'x.mzf');
    // The same tape as a data file, which LOAD passes over.
    const data = seven();
    data[0] = 3;
    m.services.tape.mountBlocks(mzfBlocks(parseMzfFiles(data)), 'x');
    m.runUntil(3000);
    expect([m.cassette.motor, m.tapeTurboActive]).toEqual([true, false]);
  });

  it('does not load over a program that is there', async () => {
    const m = inBasic();
    line(m, '10 REM MINE');
    const tape = codeTape();
    tape[0] = 2;
    expect((await m.services.media.mount(tape, 'x.mzf')).message).toContain('type LOAD, then RUN');
    expect(m.autostart.pending).toBe(false);
  });

  it('plays MUSIC at concert pitch', () => {
    const m = inBasic();
    line(m, '10 MUSIC "A"');
    const divisors: number[] = [];
    const write = m.board.write.bind(m.board);
    m.board.write = (addr, val) => { if ((addr & 0xFFFF) === 0xE004) divisors.push(val); write(addr, val); };
    line(m, 'RUN');
    m.runUntil(30);
    // 1 MHz over the count, low byte first
    expect(Math.abs(1_000_000 / (divisors[0] | (divisors[1] << 8)) - 440)).toBeLessThan(1);
  });
});

describe.skipIf(!haveRoms)('MZ-80K with the SP-1002 monitor', () => {
  it('comes up at the monitor\'s prompt with the picture on', () => {
    const m = boot();
    expect(screen(m)).toBe('**  MONITOR SP-1002  **\n*');
    expect(m.board.pictureOn).toBe(true);
  });

  it('types every symbol the keyboard has', () => {
    const m = boot();
    const line = 'AZ09!"#$%&\'()+-=*;:,./<>[]\\?^@£';
    type(m, line);
    expect(screen(m).split('\n')[1]).toBe(`*${line}`);
  });

  it('switches to small letters with SML/CAP, and the lamp with it', () => {
    const m = boot();
    const { input } = m.services;
    const event = (code: string) => ({ code, key: code, shift: false, ctrl: false, alt: false });
    const pressCaps = (): void => {
      input.keyDown(event('CapsLock')); m.runUntil(5);
      input.keyUp(event('CapsLock')); m.runUntil(5);
    };
    input.keyDown(event('ShiftLeft')); m.runUntil(1);
    pressCaps();
    input.keyUp(event('ShiftLeft'));
    type(m, 'abc');
    expect([screen(m).split('\n')[1], m.board.capitals]).toEqual(['*abc', false]);
    pressCaps();
    type(m, 'd');
    expect([screen(m).split('\n')[1], m.board.capitals]).toEqual(['*abcD', true]);
  });

  it('flashes the cursor', () => {
    const m = boot();
    const seen = new Set<boolean>();
    for (let f = 0; f < 80; f++) { m.runUntil(1); seen.add(m.memory.getVram().includes(0xEF)); }
    expect([...seen].sort()).toEqual([false, true]);
  });

  it('beeps at each key after SG and not after SS', () => {
    const m = boot();
    const beeps = (): boolean => {
      m.keyboard.charDown('A');
      let heard = false;
      for (let f = 0; f < 12; f++) { m.runUntil(1); heard ||= m.activity.soundToggled; }
      m.keyboard.charUp('A');
      m.runUntil(12);
      return heard;
    };
    type(m, 'SG\n');
    m.runUntil(12);
    expect(beeps()).toBe(true);
    m.keyboard.charDown('\n'); m.runUntil(12); m.keyboard.charUp('\n'); m.runUntil(12);
    for (const ch of 'SS\n') { m.keyboard.charDown(ch); m.runUntil(12); m.keyboard.charUp(ch); m.runUntil(12); }
    expect(beeps()).toBe(false);
  });

  it('keeps the time through noon with the monitor\'s own clock routines', () => {
    const m = boot();
    // LD DE,43198 ; XOR A ; CALL 0033 ; JR $   set 11:59:58 a.m.
    [0x11, 0xBE, 0xA8, 0xAF, 0xCD, 0x33, 0x00, 0x18, 0xFE].forEach((b, i) => m.memory.writeByte(0x2000 + i, b));
    m.cpu.pc = 0x2000;
    m.runUntil(60 * 5);
    // CALL 003B ; JR $                         read it back: DE seconds, A p.m.
    [0xCD, 0x3B, 0x00, 0x18, 0xFE].forEach((b, i) => m.memory.writeByte(0x2100 + i, b));
    m.cpu.pc = 0x2100;
    m.runUntil(2);
    expect(m.cpu.a).toBe(1);
    const seconds = (m.cpu.d << 8) | m.cpu.e;
    expect(seconds).toBeGreaterThanOrEqual(2);
    expect(seconds).toBeLessThanOrEqual(3);
  });

  it('carries on exactly from a saved state', async () => {
    const m = boot();
    type(m, 'GOTO');
    const saved = await m.services.snapshots.save('.mz80state');
    const copy = new Mz80Machine('mz80k');
    copy.loadROM(new Uint8Array(Buffer.concat(FILES.map(f => readFileSync(f)))));
    copy.reset();
    const r = await copy.services.media.mount(saved, 'x.mz80state');
    expect(r.ok, r.ok ? '' : r.message).toBe(true);
    for (const x of [m, copy]) { x.runUntil(100); type(x, '$1200'); }
    expect(copy.memory.snapshot()).toEqual(m.memory.snapshot());
    expect(copy.cpu.tStates).toBe(m.cpu.tStates);
  });
});
