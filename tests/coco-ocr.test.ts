/**
 * Color Computer screen OCR (src/ocr/coco.ts) and the TEXT overlay.
 *
 * The codes follow the MC6847 datasheet's internal character set: bits 0-5
 * the glyph, bit 6 INV, bit 7 a semigraphic block. Color BASIC writes upper
 * case with INV set, so its screen is dark characters on green; the ROM test
 * checks the overlay takes that ink off the picture and blanks the cell to its
 * green paper.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import { COCO_BORDER_LEFT, COCO_BORDER_TOP, COCO_SCREEN_WIDTH } from '@/machines/coco/constants.ts';
import { cocoScreenCells, cocoScreenText } from '@/ocr/coco.ts';

describe('the text screen', () => {
  it('reads 32 x 16 codes, blocks as unmasked spaces, and trims the end', () => {
    const ram = new Uint8Array(0x10000).fill(0x60); // INV space
    ram.set([0x48, 0x49, 0x80, 0x09], 0x0400); // H I block i
    ram.set([0x70, 0x6E, 0x71], 0x0400 + 32); // 0 . 1
    const cells = cocoScreenCells(ram, 0x0400);
    expect(cells.chars.length).toBe(512);
    expect(cells.chars.slice(0, 4).join('')).toBe('HI i');
    expect(cells.mask.slice(0, 4)).toEqual([true, true, false, true]);
    expect(cocoScreenText(ram, 0x0400)).toBe('HI i\n0.1');
  });

  it('reads from the SAM offset, wrapping at 64K', () => {
    const ram = new Uint8Array(0x10000).fill(0x60);
    ram[0xFFFF] = 0x41;
    ram[0x0000] = 0x42;
    expect(cocoScreenText(ram, 0xFFFF)).toBe('AB');
  });
});

const CACHE = join(process.cwd(), 'mcp', '.cache', 'coco');
const romsAvailable = ['extbas11.rom', 'bas12.rom'].every((f) => existsSync(join(CACHE, f)));

describe.skipIf(!romsAvailable)('the TEXT overlay on Color BASIC', () => {
  function boot(): CocoMachine {
    const m = new CocoMachine('coco2', null);
    const sys = new Uint8Array(0x4000);
    sys.set(readFileSync(join(CACHE, 'extbas11.rom')), 0);
    sys.set(readFileSync(join(CACHE, 'bas12.rom')), 0x2000);
    m.loadROM(sys);
    m.reset();
    for (let i = 0; i < 120; i++) m.tick();
    return m;
  }

  it('takes each character\'s ink off the picture and blanks the cell to its paper', () => {
    const m = boot();
    try {
      const result = m.ocrScreenStyled();
      expect(result.text.split('\n')[0].trimEnd()).toBe('EXTENDED COLOR BASIC 1.1');
      expect(result.grid).toBe('32x16');
      const px = m.video.pixels32;
      const paper = px[COCO_BORDER_TOP * COCO_SCREEN_WIDTH + COCO_BORDER_LEFT];
      // The E is drawn in one other colour, the dark green ink.
      const inks = new Set<number>();
      for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 8; x++) inks.add(px[(COCO_BORDER_TOP + y) * COCO_SCREEN_WIDTH + COCO_BORDER_LEFT + x]);
      }
      inks.delete(paper);
      expect(inks.size).toBe(1);
      const ink = [...inks][0];
      const css = `#${[ink & 0xFF, (ink >>> 8) & 0xFF, (ink >>> 16) & 0xFF].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      expect(result.html.startsWith(`<span style="color:${css}">EXTENDED`)).toBe(true);

      m.blankTextCells(result);
      for (let y = 0; y < 12; y++) {
        for (let x = 0; x < 8 * 24; x++) {
          expect(px[(COCO_BORDER_TOP + y) * COCO_SCREEN_WIDTH + COCO_BORDER_LEFT + x]).toBe(paper);
        }
      }
    } finally {
      m.destroy();
    }
  });

  it('masks nothing in a graphics mode', () => {
    const m = boot();
    try {
      m.typeText('10 PMODE 4,1:SCREEN 1,1\n20 GOTO 20\nRUN\n');
      for (let i = 0; i < 4000 && m.pasteRemaining > 0; i++) m.tick();
      for (let i = 0; i < 30; i++) m.tick();
      expect(m.vdg.graphics).toBe(true);
      expect(m.ocrScreenStyled().mask.some(Boolean)).toBe(false);
      expect(m.ocrScreenForMcp()).toBe('');
    } finally {
      m.destroy();
    }
  });
});
