import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { entryForModel } from '@/machines/registry.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';

// Populate the same cache as the headless host with
// pnpm exec tsx tools/machine-images.ts screen sam-coupe
const path = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');

describe.skipIf(!existsSync(path))('MGT 3.0 cold boot', () => {
  for (const [model, screenPage] of [['sam-coupe-256', 14], ['sam-coupe-512', 30]] as const) {
    it(model + ' sizes RAM, scans the matrix and evaluates PRINT in BASIC', () => {
      const m = entryForModel(model).create(model, null);
      m.services.roms.installSystemRom(new Uint8Array(readFileSync(path)));
      m.reset();
      m.runUntil(200);
      // The ROM allocates a two-page mode 4 screen at the top of installed RAM.
      expect(m).toBeInstanceOf(SamCoupeMachine);
      expect((m as SamCoupeMachine).asic.vmpr).toBe(0x60 | screenPage);
      const counter = m.memory.readByte(0x5c78);
      m.runUntil(5);
      expect(m.memory.readByte(0x5c78)).toBe((counter + 5) & 255);

      // Space dismisses the startup stripes. Correct a deliberate typo.
      const input = m.services.input;
      for (const key of ' PRINT 2+23\b\n') {
        const backspace = { code: 'Backspace', key: 'Backspace', shift: false, ctrl: false, alt: false };
        const pressed = key === '\b' ? input.keyDown(backspace) : input.charDown!(key);
        expect(pressed).toBe(true);
        m.runUntil(4);
        if (key === '\b') input.keyUp(backspace);
        else input.charUp!(key);
        m.runUntil(4);
      }
      m.runUntil(15);

      // Compare the visible result with the firmware's live character '4'.
      // Check each of the two output dots, independent of palette brightness.
      const glyph = m.memory.readBlock(0x5190 + ('4'.charCodeAt(0) - 32) * 8, 8);
      expect(glyph.some(Boolean)).toBe(true);
      const pixels = new Uint32Array(m.pixels.buffer);
      const paper = pixels[48 * 624 + 56];
      for (let y = 0; y < 8; y++) {
        const start = (48 + y) * 624 + 56;
        for (let x = 0; x < 16; x++) {
          expect(pixels[start + x] !== paper, `dot ${x}, row ${y}`).toBe(!!(glyph[y] & (128 >> (x >> 1))));
        }
      }
      m.destroy();
    }, 15_000);
  }
});

it('runs a synthetic ROM through both sockets and a frame interrupt', () => {
  const m = new SamCoupeMachine('sam-coupe-256');
  const rom = new Uint8Array(32768);
  rom.set([
    0x31, 0x00, 0x80, // LD SP,8000
    0x3e, 0x40, 0xd3, 0xfa, // page ROM1 into D
    0xc3, 0x00, 0xc0, // JP C000
  ]);
  rom.set([0xed, 0x56, 0xfb, 0x76, 0x18, 0xfd], 0x4000); // IM 1, EI, HALT loop
  rom.set([0x21, 0x00, 0x40, 0x34, 0x06, 0x10, 0x10, 0xfe, 0xfb, 0xc9], 0x38); // increment (4000), wait past INT, EI, RET
  m.loadROM(rom);
  m.reset();
  m.runUntil(3);
  expect(m.memory.readByte(0x4000)).toBe(3);
  expect(m.cpu.tStates).toBeGreaterThanOrEqual(359424);
  expect(m.cpu.tStates).toBeLessThan(359428);
});
