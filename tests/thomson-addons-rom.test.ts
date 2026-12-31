/**
 * The Thomson joysticks and light pen as the machines' own ROMs and BASIC read
 * them. Skipped where the ROMs are not in `mcp/.cache/thomson/`: they are Thomson's
 * and Microsoft's, and not ours to keep in the repository.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';
import { screenText } from './thomson-support.ts';

const file = (name: string) => join(process.cwd(), 'mcp', '.cache', 'thomson', name);
const ROMS = ['mo5.rom', 'to770.rom', 'to7-basic.rom'].map(file);
const read = (path: string) => new Uint8Array(readFileSync(path));

describe.skipIf(!ROMS.every((rom) => existsSync(rom)))('with the real ROMs', () => {
  let m: Mo5Machine | To770Machine;
  afterEach(() => m.destroy());

  /** Hold the pen's tip over a pixel counted from the top left of the picture. */
  const point = (x: number, y: number) => m.services.input.lightSensor!.aim({ x: (44 + x + 0.5) / 416, y: (41 + y + 0.5) / 287 });
  function click(x: number, y: number): void {
    point(x, y);
    m.runUntil(5);
    m.services.input.lightSensor!.trigger(true); m.services.input.lightSensor!.trigger(false);
    m.runUntil(60);
  }

  describe.each(['MO5', 'TO7/70'])('%s BASIC', (name) => {
    const screen = () => screenText(m.memory.shapes, m.memory.rom.subarray(name === 'MO5' ? 0x3C9E : 0x45));
    function type(text: string, frames: number): void {
      m.typeText(text);
      for (let i = 0; m.pasteRemaining > 0 && i < 10_000; i++) m.tick();
      m.runUntil(frames);
    }
    const numbers = () => (screen()[0] ?? '').trim().split(/\s+/).map(Number);

    beforeEach(() => {
      if (name === 'MO5') {
        m = new Mo5Machine();
        m.loadROM(read(ROMS[0]));
        m.reset();
        m.runUntil(100);
      } else {
        m = new To770Machine();
        m.loadROM(read(ROMS[1]));
        m.insertCartridge(read(ROMS[2]), '');
        m.runUntil(100);
        type('1', 100);
      }
    });

    it('reads the light pen to the pixel, and -1 away from the screen', () => {
      type('10 CLS\n20 INPEN X,Y\n30 LOCATE 0,0:PRINT X;Y;"    ":GOTO 20\nRUN\n', 30);
      // On the last line the ROMs take 64,000 and up for a miss: 302 plus the TO7/70's 17 is the last under it.
      const places = [[0, 3], [7, 50], [8, 51], [63, 90], [64, 91], [255, 99], [256, 100], [319, 120], [302, 199], [100, 198]];
      const got = places.map(([x, y]) => { point(x, y); m.runUntil(14); return numbers(); });
      expect(got).toEqual(places);
      // The nearest place in the picture for one in either border.
      point(-3, 60); m.runUntil(14);
      expect(numbers()).toEqual([0, 60]);
      point(340, 60); m.runUntil(14);
      expect(numbers()).toEqual([319, 60]);
      m.services.input.lightSensor!.aim(null); m.runUntil(14);
      expect(numbers()).toEqual([-1, -1]);
    });

    it('reads both joysticks: 1 up and on clockwise to 8, and -1 for a button', () => {
      type('10 CLS\n20 LOCATE 0,0:PRINT STICK(0);STICK(1);STRIG(0);STRIG(1);"   ":GOTO 20\nRUN\n', 30);
      const held = (player: number, ...dirs: string[]) => {
        for (const d of dirs) m.services.input.joystick!.press(d, true, '', player);
        m.runUntil(15);
        const got = numbers();
        for (const d of dirs) m.services.input.joystick!.press(d, false, '', player);
        return got;
      };
      expect(held(0)).toEqual([0, 0, 0, 0]);
      expect(held(0, 'up')).toEqual([1, 0, 0, 0]);
      expect(held(0, 'up', 'right')).toEqual([2, 0, 0, 0]);
      expect(held(0, 'down')).toEqual([5, 0, 0, 0]);
      expect(held(1, 'left')).toEqual([0, 7, 0, 0]);
      expect(held(0, 'fire')).toEqual([0, 0, -1, 0]);
      expect(held(1, 'fire')).toEqual([0, 0, 0, -1]);
    });
  });

  it('lets the TO7/70 menu and its light pen adjustment be worked with the pen', () => {
    m = new To770Machine();
    m.loadROM(read(ROMS[1]));
    m.insertCartridge(read(ROMS[2]), '');
    m.runUntil(100);
    const correction = () => m.memory.peekByte(0x60D2);
    expect(correction()).toBe(17);
    // The third entry's box, then the mark at x = 158 on the lines 96 to 103.
    click(3, 140);
    click(158, 60);
    expect(correction()).toBe(0);
    click(158, 100);
    expect(correction()).toBe(17);
    // The first entry is BASIC.
    click(3, 76);
    m.runUntil(60);
    expect(screenText(m.memory.shapes, m.memory.rom.subarray(0x45))[0]).toBe('BASIC Version 1.0');
  });
});
