/**
 * Currah µSpeech in a running 48K Spectrum: the ROM pages itself in on the frame
 * interrupt, sets up BASIC's RAMTOP, and `LET s$="…"` is spoken through the SP0256.
 *
 * Needs three images under mcp/.cache/ (none are redistributable), skipped without
 * them: 48.rom, currah-uspeech.rom and sp0256-al2.rom.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { blankTrdDisk } from '@/media/floppy/trd-image.ts';

const CACHE = resolve(__dirname, '../../../mcp/.cache');
const NAMES = ['48.rom', 'currah-uspeech.rom', 'sp0256-al2.rom'];
const have = NAMES.every((n) => existsSync(resolve(CACHE, n)));
const img = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, n)));

function boot(fitted: boolean): { s: Spectrum; out: number[] } {
  const s = new Spectrum('zx48k', null);
  s.loadROM(img('48.rom'));
  s.currah.enabled = fitted;
  s.currah.loadROM(img('currah-uspeech.rom'));
  s.currah.loadSpeechROM(img('sp0256-al2.rom'));
  s.reset();
  const out: number[] = [];
  (s.audio as unknown as { pushSample(l: number, r: number): void }).pushSample = (l) => { out.push(l); };
  return { s, out };
}

function frames(s: Spectrum, n: number): void { for (let i = 0; i < n; i++) s.tick(); }

function tap(s: Spectrum, code: string, key?: string, mods: string[] = []): void {
  for (const m of mods) s.keyboard.handleKeyEvent(m, true);
  s.keyboard.handleKeyEvent(code, true, key);
  frames(s, 3);
  s.keyboard.handleKeyEvent(code, false, key);
  for (const m of mods) s.keyboard.handleKeyEvent(m, false);
  frames(s, 3);
}

/** LET s$="HELLO" */
function sayHello(s: Spectrum): void {
  tap(s, 'KeyL');
  tap(s, 'KeyS');
  tap(s, 'Digit4', undefined, ['ShiftRight']);
  tap(s, 'Equal', '=');
  tap(s, 'Quote', '"');
  for (const ch of 'HELLO') tap(s, `Key${ch}`);
  tap(s, 'Quote', '"');
  tap(s, 'Enter');
}

const ramtop = (s: Spectrum): number => s.memory.readByte(0x5CB2) | (s.memory.readByte(0x5CB3) << 8);

describe.skipIf(!have)('Currah µSpeech in a 48K Spectrum', () => {
  it('leaves a stock 48K untouched when not fitted', () => {
    const { s } = boot(false);
    frames(s, 150);
    expect(s.currah.pagedIn).toBe(false);
    expect(ramtop(s)).toBe(0xFF57);     // stock RAMTOP, just below the UDGs
  });

  it('pages its ROM in on the first interrupt and reserves the top of RAM', () => {
    const { s } = boot(true);
    frames(s, 150);
    // The ROM claims the top page of RAM for its speech buffer by lowering RAMTOP 256 bytes.
    expect(ramtop(s)).toBe(0xFE57);
    // It is out again by the time the interrupt routine has returned to BASIC.
    expect(s.currah.pagedIn).toBe(false);
    expect(s.memory.flat[0x0038]).toBe(0xF5);      // the Spectrum ROM's PUSH AF is back
    expect(s.memory.flat[0x0100]).toBe(img('48.rom')[0x0100]);
  });

  it('speaks LET s$="HELLO" through the SP0256 and keeps BASIC running', () => {
    const { s, out } = boot(true);
    frames(s, 150);
    sayHello(s);
    const start = out.length;
    frames(s, 150);
    const speech = out.slice(start);
    expect(speech.length).toBeGreaterThan(0);
    // Silence would mean nothing was sent to the chip; the beeper is idle in BASIC.
    expect(Math.max(...speech.map(Math.abs))).toBeGreaterThan(0.02);
    expect(s.currah.chip.ready).toBe(true);
  });

  it('is silent with the same input when not fitted', () => {
    const { s, out } = boot(false);
    frames(s, 150);
    sayHello(s);
    const start = out.length;
    frames(s, 150);
    expect(Math.max(0, ...out.slice(start).map(Math.abs))).toBeLessThan(0.02);
  });
});

/** A tape block: flag, data and the XOR checksum LD-BYTES tests, after its length. */
function tapBlock(flag: number, data: number[]): number[] {
  const b = [flag, ...data];
  b.push(b.reduce((x, y) => x ^ y, 0));
  return [b.length & 0xFF, b.length >> 8, ...b];
}

/** A tape holding `10 POKE 30000,77`, saved with LINE 10 so it runs itself. */
function pokeTape(): Uint8Array {
  const num = (v: number, text: string): number[] =>
    [...text].map((c) => c.charCodeAt(0)).concat([0x0E, 0, 0, v & 0xFF, v >> 8, 0]);
  const line = [0xF4, ...num(30000, '30000'), 0x2C, ...num(77, '77'), 0x0D];
  const prog = [0, 10, line.length, 0, ...line];
  const name = [...'poke      '].map((c) => c.charCodeAt(0));
  return Uint8Array.from([
    ...tapBlock(0x00, [0, ...name, prog.length, 0, 10, 0, prog.length, 0]),
    ...tapBlock(0xFF, prog),
  ]);
}

const have128 = have && ['128-0.rom', '128-1.rom'].every((n) => existsSync(resolve(CACHE, n)));
const haveTrdos = have128 && existsSync(resolve(CACHE, 'sinclair/trdos.rom'));

function fitted(model: 'zx16k' | 'zx48k' | 'zx128k'): Spectrum {
  const s = new Spectrum(model, null);
  if (model === 'zx128k') {
    const rom = new Uint8Array(0x8000);
    rom.set(img('128-0.rom'), 0);
    rom.set(img('128-1.rom'), 0x4000);
    s.loadROM(rom);
  } else s.loadROM(img('48.rom'));
  s.currah.enabled = true;
  s.currah.loadROM(img('currah-uspeech.rom'));
  s.currah.loadSpeechROM(img('sp0256-al2.rom'));
  return s;
}

/* The unit restarts BASIC five interrupts after it comes up, wiping anything
 * typed before that; on a 128K it leaves the menu for the 48K editor. */
describe('auto-loading a tape with the µSpeech fitted', () => {
  for (const [model, kind, ramtopAfter] of [
    ['zx16k', 'rom48k', 0x7E57], ['zx48k', 'rom48k', 0xFE57], ['zx128k', 'menu', 0xFE57],
  ] as const) {
    it.skipIf(!(model === 'zx128k' ? have128 : have))(`${model}: LOAD "" runs the tape once the unit has set itself up`, () => {
      const s = fitted(model);
      s.tape.blocks = s.tape.parseTAP(pokeTape());
      s.tape.position = 0;
      s.tape.paused = true;
      s.reset();
      s.armBootTrap(kind);
      for (let f = 0; f < 400 && s.memory.readByte(30000) !== 77; f++) s.tick();
      expect(s.memory.readByte(30000)).toBe(77);
      expect(ramtop(s)).toBe(ramtopAfter);          // its 256-byte buffer is reserved
      expect(s.memory.pagingLocked).toBe(false);    // a 128K game can still page
    });
  }
});

describe.skipIf(!haveTrdos)('starting a TR-DOS disk on a 128K with the µSpeech fitted', () => {
  it('reaches TR-DOS and types RUN', () => {
    const s = fitted('zx128k');
    s.betaDisk.loadROM(img('sinclair/trdos.rom'));
    s.betaDisk.enabled = true;
    s.loadBetaDiskDisk(blankTrdDisk(80, 2), 0);
    s.reset();
    s.armBootTrap('trdos');
    frames(s, 500);
    expect(s.bootTrapKind).toBe('trdos-ready');
    expect(s.bootTrapPc).toBe(-1);
  });
});

const havePlusD = have128 && existsSync(resolve(CACHE, 'sinclair/plus-d.rom'));

/** A +D machine after the disk auto-start has typed RUN with drive 1 empty. */
function plusD(model: 'zx48k' | 'zx128k', uspeech: boolean): Spectrum {
  const s = fitted(model);
  s.currah.enabled = uspeech;
  s.mgtPlusD.loadROM(img('sinclair/plus-d.rom'));
  s.mgtPlusD.enabled = true;
  s.reset();
  s.armBootTrap('plusd');
  frames(s, 700);
  return s;
}

describe.skipIf(!havePlusD)('the µSpeech and a +D fitted together', () => {
  for (const model of ['zx48k', 'zx128k'] as const) {
    it(`${model}: G+DOS runs as it does alone, and speech still works`, () => {
      const alone = plusD(model, false);
      const s = plusD(model, true);
      expect(s.bootTrapPc).toBe(-1);                              // RUN was typed
      const report = (m: Spectrum): number => m.memory.readByte(0x5C3A);
      expect(report(alone)).not.toBe(0xFF);                       // G+DOS complained of the empty drive
      expect(report(s)).toBe(report(alone));
      expect(ramtop(s)).toBe(0xFE57);                             // the µSpeech set itself up too

      tap(s, 'Enter');                                            // clear the report
      sayHello(s);
      // Allophones 0-4 are pauses, which the unit sends even when idle.
      const sounds = new Set<number>();
      for (let f = 0; f < 150; f++) { s.tick(); if (s.currah.lastCommand > 4) sounds.add(s.currah.lastCommand); }
      expect(sounds.size).toBeGreaterThanOrEqual(3);              // H, E, L, O
    });
  }
});
