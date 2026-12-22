/**
 * The Color Computer 2 and 3 on-screen keyboards' caps (ui/keyboard/layout.ts)
 * against the matrix.
 *
 * Every legend must press the cell that keyboard.ts's COCO_CHAR_KEYS (read
 * from Color BASIC's own translation table, an independent table the host
 * keyboard already uses) gives that character, and its shifted legend must be
 * what SHIFT with that cell types. The CoCo has 53 keys. The ROM test types
 * through the caps' cells and reads the screen back.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COCO_CHAR_KEYS, COCO_BREAK, COCO_CLEAR, COCO_ENTER, COCO_SHIFT } from '@/machines/coco/keyboard.ts';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import { COCO3_KEYS, COCO3_KEYS_COLS, COCO_KEYS, COCO_KEYS_COLS, type CocoKeyDef } from '@/machines/coco/ui/keyboard/layout.ts';

const NAMED: Record<string, readonly [number, number]> = {
  ENTER: COCO_ENTER, CLEAR: COCO_CLEAR, BREAK: COCO_BREAK, SHIFT: COCO_SHIFT,
  '\u21e7': [3, 3], '\u21e9': [3, 4], '\u21e6': [3, 5], '\u21e8': [3, 6], '': [3, 7],
};

describe('the Color Computer 2 keyboard', () => {
  it('has 53 keys, two of them SHIFT on one cell', () => {
    expect(COCO_KEYS.length).toBe(53);
    expect(COCO_KEYS.filter((k) => k.main === 'SHIFT').map((k) => k.cell)).toEqual([COCO_SHIFT, COCO_SHIFT]);
  });

  it('presses the matrix cell of every legend, and SHIFT with it types the shifted one', () => {
    for (const key of COCO_KEYS) {
      const ch = key.main === '\u00d8' ? '0' : key.main;
      const expected = NAMED[ch] ?? COCO_CHAR_KEYS[ch]?.cell;
      expect(expected, `no matrix cell for ${key.main}`).toBeDefined();
      expect(key.cell, key.main).toEqual(expected);
      if (key.shift) expect(COCO_CHAR_KEYS[key.shift], key.shift).toEqual({ cell: expected, shift: true });
    }
  });

  it('uses every cell of the matrix the ROM scans', () => {
    const cells = new Set(COCO_KEYS.map((k) => k.cell.join(',')));
    // 7 rows x 8 columns, less the four PA6 cells no key uses (columns 3-6).
    expect(cells.size).toBe(56 - 4);
  });

  it('lays no cap over another, and all of them inside the face', () => {
    expectClear(COCO_KEYS, COCO_KEYS_COLS);
  });
});

function expectClear(keys: readonly CocoKeyDef[], cols: number): void {
  for (let i = 0; i < keys.length; i++) {
    const a = keys[i];
    expect(a.x).toBeGreaterThanOrEqual(0);
    expect(a.x + a.span).toBeLessThanOrEqual(cols + 1e-9);
    for (let j = i + 1; j < keys.length; j++) {
      const b = keys[j];
      const overlapX = a.x < b.x + b.span - 0.01 && b.x < a.x + a.span - 0.01;
      const overlapY = a.row < b.row + 0.99 && b.row < a.row + 0.99;
      expect(overlapX && overlapY, `${a.id} overlaps ${b.id}`).toBe(false);
    }
  }
}

// The legends and places are from a photograph, the cells from the matrix
// table in keyboard.ts's header (Lomont's for the four added keys).
describe('the Color Computer 3 keyboard', () => {
  const find = (main: string) => COCO3_KEYS.find((k) => k.main === main)!;
  const NAMED3: Record<string, readonly [number, number]> = {
    ALT: [6, 3], CTRL: [6, 4], F1: [6, 5], F2: [6, 6], ENTER: [6, 0], CLEAR: [6, 1], BREAK: [6, 2], SHIFT: [6, 7],
    '\u2191': [3, 3], '\u2193': [3, 4], '\u2190': [3, 5], '\u2192': [3, 6], '': [3, 7],
  };

  it('has 57 keys that between them press all 56 cells', () => {
    expect(COCO3_KEYS.length).toBe(57);
    expect(new Set(COCO3_KEYS.map((k) => k.cell.join(','))).size).toBe(56);
  });

  it('presses the matrix cell of every legend, and SHIFT with it types the shifted one', () => {
    for (const key of COCO3_KEYS) {
      const expected = NAMED3[key.main] ?? COCO_CHAR_KEYS[key.main]?.cell;
      expect(expected, `no matrix cell for ${key.main}`).toBeDefined();
      expect(key.cell, key.main).toEqual(expected);
      if (key.shift) expect(COCO_CHAR_KEYS[key.shift], key.shift).toEqual({ cell: expected, shift: true });
    }
  });

  it('sets the arrows in a diamond, and stands BREAK apart from the digits', () => {
    const middle = (main: string) => find(main).x + find(main).span / 2;
    expect(middle('\u2191')).toBe(middle('\u2193'));
    expect(middle('\u2190') + middle('\u2192')).toBe(2 * middle('\u2191'));
    expect(['\u2191', '\u2190', '\u2192', '\u2193'].map((k) => find(k).row)).toEqual([1, 2, 2, 3]);
    expect(find('BREAK').x - (find('-').x + 1)).toBe(1);
  });

  it('lays no cap over another, and all of them inside the face', () => {
    expectClear(COCO3_KEYS, COCO3_KEYS_COLS);
  });
});

const CACHE = join(process.cwd(), 'mcp', '.cache', 'coco');
const romsAvailable = ['extbas11.rom', 'bas12.rom'].every((f) => existsSync(join(CACHE, f)));

describe.skipIf(!romsAvailable)('the keyboard caps on Color BASIC', () => {
  it('types PRINT 6*7 through the caps and gets 42', () => {
    const m = new CocoMachine('coco2', null);
    const sys = new Uint8Array(0x4000);
    sys.set(readFileSync(join(CACHE, 'extbas11.rom')), 0);
    sys.set(readFileSync(join(CACHE, 'bas12.rom')), 0x2000);
    m.loadROM(sys);
    m.reset();
    for (let i = 0; i < 120; i++) m.tick();
    const cap = (main: string) => COCO_KEYS.find((k) => k.main === main)!;
    const tap = (main: string, shifted = false) => {
      if (shifted) m.keyboard.setCell(COCO_SHIFT[0], COCO_SHIFT[1], true);
      const { cell } = cap(main);
      m.keyboard.setCell(cell[0], cell[1], true);
      for (let i = 0; i < 4; i++) m.tick();
      m.keyboard.setCell(cell[0], cell[1], false);
      if (shifted) m.keyboard.setCell(COCO_SHIFT[0], COCO_SHIFT[1], false);
      for (let i = 0; i < 4; i++) m.tick();
    };
    for (const c of 'PRINT') tap(c);
    tap('');
    tap('6');
    tap(':', true); // SHIFT : is *
    tap('7');
    tap('ENTER');
    for (let i = 0; i < 10; i++) m.tick();
    expect(m.ocrScreenForMcp().split('\n').slice(-3)).toEqual(['PRINT 6*7', ' 42', 'OK']);
    m.destroy();
  });
});
