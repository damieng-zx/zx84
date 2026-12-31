/**
 * The Thomson MO5 running its real ROM. Skipped where the ROM is not in
 * `mcp/.cache/thomson/mo5.rom`: it is Thomson's and Microsoft's, and not ours to
 * keep in the repository.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { screenText } from './thomson-support.ts';

const ROM = join(process.cwd(), 'mcp', '.cache', 'thomson', 'mo5.rom');

/** The ROM's characters, eight bytes each from the space on, bottom row first. */
const FONT = 0xFC9E;

describe.skipIf(!existsSync(ROM))('MO5 with its own ROM', () => {
  let m: Mo5Machine;

  beforeEach(() => {
    m = new Mo5Machine();
    m.loadROM(new Uint8Array(readFileSync(ROM)));
    m.reset();
    m.runUntil(100);
  });
  afterEach(() => m.destroy());

  const screen = () => screenText(m.memory.shapes, m.memory.rom.subarray(FONT - 0xC000));

  function type(text: string, frames: number): void {
    m.typeText(text);
    for (let i = 0; m.pasteRemaining > 0 && i < 10_000; i++) m.tick();
    m.runUntil(frames);
  }

  it('starts BASIC, in blue on cyan', () => {
    expect(screen()).toEqual(['MO5 BASIC 1.0', '(c) Microsoft 1984', 'OK']);
    expect(m.memory.colours[0]).toBe(0x46);
  });

  it('types every plain character and does sums', () => {
    type('PRINT "0123456789!#$%&\'()=-;:+*/?<>,.@"\nPRINT 2+2\n', 30);
    const s = screen();
    expect(s).toContain('0123456789!#$%&\'()=-;:+*/?<>,.@');
    expect(s.slice(-3)).toEqual(['PRINT 2+2', ' 4', 'OK']);
  });

  it('draws in the colours BASIC numbers, inside the border it sets', () => {
    type('SCREEN 7,0,4:CLS:BOXF(80,80)-(159,119),9\n', 60);
    const pixel = (x: number, y: number) => m.gate.pixels32[(41 + y) * 416 + 44 + x];
    const PINK = 0xFFAAAAFF, BLACK = 0xFF000000, BLUE = 0xFFFF5555;
    expect([pixel(79, 80), pixel(80, 80), pixel(159, 119), pixel(160, 119), pixel(80, 120)])
      .toEqual([BLACK, PINK, PINK, BLACK, BLACK]);
    expect(pixel(-1, 0)).toBe(BLUE);
  });

  it('plays LA at concert pitch', () => {
    const rises: number[] = [];
    let last = 0;
    const { io } = m.memory;
    m.memory.io = { ...io, write: (at, value) => {
      io.write(at, value);
      const level = m.pia.outputPins(1) & 1;
      if (level > last) rises.push(m.cpu.tStates);
      last = level;
    } };
    type('PLAY"O4L48LA"\n', 0);
    // Past the key click of ENTER, into the note.
    m.runUntil(15);
    rises.length = 0;
    m.runUntil(10);
    expect(rises.length).toBeGreaterThan(50);
    const hz = 1e6 * (rises.length - 1) / (rises[rises.length - 1] - rises[0]);
    expect(hz).toBeGreaterThan(440 * 0.99);
    expect(hz).toBeLessThan(440 * 1.01);
  });

  it('stops a program on CTRL and C', () => {
    type('10 GOTO 10\nRUN\n', 10);
    const key = (code: string, k: string) => ({ code, key: k, shift: false, ctrl: true, alt: false });
    m.services.input.keyDown(key('ControlLeft', 'Control'));
    m.services.input.keyDown(key('KeyC', 'c'));
    m.runUntil(10);
    expect(screen().slice(-2)).toEqual(['Break in 10', 'OK']);
  });

  it('finds the recorder and waits for a tape on LOAD', () => {
    type('LOAD\n', 100);
    expect(screen().slice(-2)).toEqual(['LOAD', 'Searching']);
    expect(m.cassette.motor).toBe(true);
  });

  it('starts again when it is reset during its memory test, at any point', () => {
    // The ROM marks BASIC as started before the test, at frame 2, and a real MO5
    // reset from then to frame 43 crashes until it is switched off.
    for (const frame of [1, 3, 5, 20, 41, 43, 46]) {
      const other = new Mo5Machine();
      other.loadROM(m.memory.rom);
      other.reset();
      other.runUntil(frame);
      other.reset();
      other.runUntil(100);
      const text = screenText(other.memory.shapes, other.memory.rom.subarray(FONT - 0xC000));
      other.destroy();
      expect(text[text.length - 1], `reset at frame ${frame}`).toBe('OK');
    }
  });

  it('recovers with one reset where it was already crashing', () => {
    // As a page reload brings back: the mark is there and the rest is not.
    m.memory.ram.fill(0);
    m.memory.ram[0x4000 + 0x2200 - 0x2000] = 0xA5;
    m.memory.ram[0x4000 + 0xFE] = 0xA5;
    m.memory.ram[0x4000 + 0xFF] = 0x5A;
    m.reset();
    m.runUntil(100);
    expect(screen()).toEqual(['MO5 BASIC 1.0', '(c) Microsoft 1984', 'OK']);
  });

  it('keeps the program through a reset', () => {
    type('10 REM KEPT\n', 10);
    m.reset();
    m.runUntil(100);
    type('LIST\n', 30);
    expect(screen()).toEqual(['OK', 'LIST', '10 REM KEPT', 'OK']);
  });
});
