/**
 * Turbo does not draw the frames nobody sees. What a program can read back must
 * be the same as if they had been drawn: the collision registers and their
 * interrupt flags (Bauer, "The MOS 6567/6569 video controller", 3.8.2 and
 * 3.9), which follow from the border flip-flops as much as from the pixels.
 */

import { describe, it, expect } from 'vitest';
import { C64Machine } from '@/machines/c64/c64-machine.ts';

const SPRITE_SPRITE = 0x04, SPRITE_GRAPHICS = 0x02;

/** The CPU spins in RAM over a screen of solid characters, sprites 0 and 1 on. */
function scene(sprite1X: number, control = 0x1B): C64Machine {
  const m = new C64Machine('c64', null);
  m.reset();
  m.memory.ram.set([0x4C, 0x00, 0xC0], 0xC000);      // JMP $C000
  m.cpu.pc = 0xC000;
  m.memory.ram.fill(0xFF, 0x2000, 0x2100);           // character 0, a solid block
  m.memory.ram.fill(0xFF, 0x3000, 0x3080);           // two opaque sprites
  m.memory.ram[0x07F8] = 0xC0;
  m.memory.ram[0x07F9] = 0xC1;
  m.memory.writeByte(0xD018, 0x18);
  m.memory.writeByte(0xD011, control);
  m.memory.writeByte(0xD000, 100); m.memory.writeByte(0xD001, 100);
  m.memory.writeByte(0xD002, sprite1X); m.memory.writeByte(0xD003, 100);
  m.memory.writeByte(0xD015, 0x03);
  return m;
}

function readable(m: C64Machine, drawing: boolean): number[] {
  m.vic.drawing = drawing;
  for (let f = 0; f < 3; f++) m.tick();
  return [m.vic.peek(0xD019) & 0x0F, m.vic.peek(0xD01E), m.vic.peek(0xD01F)];
}

describe('VIC-II frames that are not drawn', () => {
  it('still finds sprite-sprite and sprite-graphics collisions', () => {
    expect(readable(scene(100), false)).toEqual([
      expect.any(Number), 0x03, 0x03,
    ]);
    const flags = readable(scene(100), false)[0];
    expect(flags & (SPRITE_SPRITE | SPRITE_GRAPHICS)).toBe(SPRITE_SPRITE | SPRITE_GRAPHICS);
  });

  it('keeps the vertical border: a blanked screen has no graphics to hit', () => {
    // DEN off: the flip-flop is never reset.
    const [, ss, sb] = readable(scene(100, 0x0B), false);
    expect([ss, sb]).toEqual([0x03, 0x00]);
  });

  it('writes no pixels, and draws the whole picture again when asked', () => {
    const skipped = scene(200);
    const before = skipped.vic.pixels.slice();
    readable(skipped, false);
    expect(skipped.vic.pixels).toEqual(before);
    skipped.vic.drawing = true;
    skipped.tick();
    const drawn = scene(200);
    for (let f = 0; f < 4; f++) drawn.tick();
    expect(skipped.vic.pixels).toEqual(drawn.vic.pixels);
  });

  it('a turbo burst ends on a drawn picture', () => {
    const m = scene(200);
    const blank = m.vic.pixels.slice();
    (m as unknown as { runTurboBurst(ms: number): void }).runTurboBurst(1);
    const drawn = scene(200);
    drawn.tick(); drawn.tick();
    expect(m.vic.pixels).not.toEqual(blank);
    expect(m.vic.pixels).toEqual(drawn.vic.pixels);
    expect(m.vic.drawing).toBe(true);
  });
});
