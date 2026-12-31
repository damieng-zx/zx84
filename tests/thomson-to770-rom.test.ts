/**
 * The Thomson TO7/70 running its real monitor, and Microsoft BASIC 1.0 from its
 * cartridge. Skipped where the ROMs are not in `mcp/.cache/thomson/`: they are
 * Thomson's and Microsoft's, and not ours to keep in the repository.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';
import { screenText } from './thomson-support.ts';

const file = (name: string) => join(process.cwd(), 'mcp', '.cache', 'thomson', name);
const MONITOR = file('to770.rom'), BASIC = file('to7-basic.rom');
const FONT = 0xE845;

describe.skipIf(!existsSync(MONITOR) || !existsSync(BASIC))('TO7/70 with its own ROMs', () => {
  let m: To770Machine;
  const read = (path: string) => new Uint8Array(readFileSync(path));
  const screen = () => screenText(m.memory.shapes, m.memory.rom.subarray(FONT - 0xE800));

  /** The menu's numbered lines; the machine's name above and below is drawn. */
  const menu = () => screen().map((row) => row.trim()).filter((row) => /^\d/.test(row));

  function type(text: string, frames: number): void {
    m.typeText(text);
    for (let i = 0; m.pasteRemaining > 0 && i < 10_000; i++) m.tick();
    m.runUntil(frames);
  }
  const press = (code: string, key: string, held: { shift?: boolean; ctrl?: boolean } = {}) =>
    m.services.input.keyDown({ code, key, shift: false, ctrl: false, alt: false, ...held });

  beforeEach(() => {
    m = new To770Machine();
    m.loadROM(read(MONITOR));
    m.reset();
  });
  afterEach(() => m.destroy());

  it('shows its menu with only the light pen adjustment when the slot is empty', () => {
    m.runUntil(100);
    expect(menu()).toEqual(['1']);
    const GREY = 0xFFAAAAAA;
    expect([m.gate.pixels32[0], m.gate.pixels32[41 * 416 + 44]]).toEqual([GREY, GREY]);
  });

  it('lists the BASIC cartridge first when it is fitted', () => {
    m.insertCartridge(read(BASIC), '');
    m.runUntil(100);
    // Then a drawn cassette, as a recorder is plugged in, and a drawn light pen.
    expect(menu()).toEqual(['1 BASIC MICROSOFT 1.0', '2', '3']);
  });

  it('is not taken for a cartridge by a running MO5', async () => {
    const mo5 = new Mo5Machine();
    const result = await mo5.services.media.mount(read(MONITOR), 'to770.rom');
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('TO7/70') });
    expect(mo5.memory.cartridge.fitted).toBe(false);
    mo5.destroy();
  });

  describe('in BASIC', () => {
    beforeEach(() => {
      m.insertCartridge(read(BASIC), '');
      m.runUntil(100);
      type('1', 100);
    });

    it('starts from the menu, in blue on cyan', () => {
      expect(screen()).toEqual(['BASIC Version 1.0', '(c) Microsoft 1982', 'OK']);
      // Full strength both: ink 4 in bits 3-5, paper 6 in bits 0-2.
      expect(m.memory.colours[0]).toBe(0xE6);
    });

    it('types every plain character and does sums', () => {
      type('PRINT "0123456789!#$%&\'()=-;:+*/?<>,.@"\nPRINT 2+2\n', 30);
      const s = screen();
      expect(s).toContain('0123456789!#$%&\'()=-;:+*/?<>,.@');
      expect(s.slice(-3)).toEqual(['PRINT 2+2', ' 4', 'OK']);
    });

    it('draws a box in the colour BASIC numbers', () => {
      type('BOXF(80,80)-(159,119),1\n', 60);
      const pixel = (x: number, y: number) => m.gate.pixels32[(41 + y) * 416 + 44 + x];
      const RED = 0xFF5555FF, CYAN = 0xFFFFFF55;
      expect([pixel(79, 80), pixel(80, 80), pixel(159, 119), pixel(160, 119), pixel(80, 120)])
        .toEqual([CYAN, RED, RED, CYAN, CYAN]);
    });

    it('lights the lamp and types small letters after SHIFT and space', () => {
      expect(m.smallLettersLamp).toBe(false);
      press('ShiftLeft', 'Shift', { shift: true });
      press('Space', ' ', { shift: true });
      m.runUntil(6);
      m.services.input.releaseAll();
      m.runUntil(6);
      expect(m.smallLettersLamp).toBe(true);
      type('rem Abc', 10);
      expect(screen().at(-1)).toBe('rem Abc');
    });

    it('stops a program on CTRL and C', () => {
      type('10 GOTO 10\nRUN\n', 10);
      press('ControlLeft', 'Control', { ctrl: true });
      press('KeyC', 'c', { ctrl: true });
      m.runUntil(10);
      expect(screen().slice(-2)).toEqual(['Break In 10', 'OK']);
    });

    it('finds the recorder and waits for a tape on LOAD', () => {
      type('LOAD\n', 200);
      expect(screen().slice(-2)).toEqual(['LOAD', 'Searching']);
      expect(m.cassette.motor).toBe(true);
    });

    it('repeats a held key by the MC6846 timer, and not at once', () => {
      press('KeyX', 'x');
      m.runUntil(10);
      expect(screen().at(-1)).toBe('X');
      m.runUntil(100);
      expect(screen().at(-1)).toMatch(/^XXXX+$/);
    });

    it('keeps the program through a reset and the menu', () => {
      type('10 REM KEPT\n', 10);
      m.reset();
      m.runUntil(100);
      type('1', 100);
      type('LIST\n', 30);
      expect(screen()).toEqual(['OK', 'LIST', '10 REM KEPT', 'OK']);
    });
  });
});
