/**
 * The on-screen keyboards' caps (ui/keyboard/layout.ts) against the matrix.
 *
 * Every legend must press the cell the TRS-80 Technical Reference Handbook's
 * matrix gives that character (keyboard.ts's TRS80_CHAR_KEYS, an independent
 * table the host keyboard already uses), and its shifted legend must be what
 * SHIFT with that cell types. The Model I has 53 keys plus the 12-key pad;
 * the Model III the same and RESET. The ROM tests press the Model III's
 * RESET (an NMI the ROM restarts on, E4 bit 5 reading 0) and its right SHIFT,
 * which has its own cell (row 7 bit 1).
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TRS80_CHAR_KEYS } from '@/machines/trs80/keyboard.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { trs80Deck } from '@/machines/trs80/ui/keyboard/layout.ts';
import { trs80ScreenText } from '@/ocr/trs80.ts';

const NAMED: Record<string, readonly [number, number]> = {
  ENTER: [6, 0], CLEAR: [6, 1], BREAK: [6, 2],
  '↑': [6, 3], '↓': [6, 4], '←': [6, 5], '→': [6, 6], '': [6, 7],
};

for (const model of ['trs80m1', 'trs80m3'] as const) {
  describe(`the ${model} deck`, () => {
    const deck = trs80Deck(model);

    it('has 53 keys, the 12-key pad and, on the Model III, RESET', () => {
      expect(deck.keys.length).toBe(model === 'trs80m3' ? 66 : 65);
    });

    it('presses the matrix cell of every legend, and SHIFT with it types the shifted one', () => {
      for (const key of deck.keys) {
        if (key.main === 'SHIFT' || key.region === 'reset') continue;
        const ch = key.main === 'Ø' ? '0' : key.main;
        const expected = NAMED[ch] ?? TRS80_CHAR_KEYS[ch]?.cell;
        expect(expected, `no matrix cell for ${key.main}`).toBeDefined();
        expect(key.cell, key.main).toEqual(expected);
        if (key.shift) {
          expect(TRS80_CHAR_KEYS[key.shift], key.shift).toEqual({ cell: expected, shift: true });
        }
      }
    });

    it('wires the right SHIFT to bit 1 on the Model III and with the left on the Model I', () => {
      const shifts = deck.keys.filter(k => k.main === 'SHIFT').map(k => k.cell);
      expect(shifts).toEqual(model === 'trs80m3' ? [[7, 0], [7, 1]] : [[7, 0], [7, 0]]);
    });

    it('ends the space bar under the right edge of the . (>) cap', () => {
      const space = deck.keys.find(k => k.region === 'space')!;
      const dot = deck.keys.find(k => k.main === '.' && k.row === 3)!;
      expect(space.x + space.span).toBeCloseTo(dot.x + dot.span, 6);
    });

    it('lays no cap over another', () => {
      const keys = deck.keys;
      for (let i = 0; i < keys.length; i++) {
        for (let j = i + 1; j < keys.length; j++) {
          const a = keys[i], b = keys[j];
          const overlapX = a.x < b.x + b.span - 0.01 && b.x < a.x + a.span - 0.01;
          const overlapY = a.row < b.row + 0.99 && b.row < a.row + 0.99;
          expect(overlapX && overlapY, `${a.id} overlaps ${b.id}`).toBe(false);
        }
      }
    });
  });
}

const CACHE = join(import.meta.dirname, '../../mcp/.cache/trs80');
const M3_ROM = join(CACHE, 'model3.rom');

describe.skipIf(!existsSync(M3_ROM))('the Model III ROM', () => {
  function ready(): Trs80Machine {
    const m = new Trs80Machine('trs80m3', null);
    m.loadROM(new Uint8Array(readFileSync(M3_ROM)));
    m.reset();
    m.runUntil(30);
    tap(m, 6, 0);
    m.runUntil(20);
    tap(m, 6, 0);
    m.runUntil(160);
    expect(screen(m)).toMatch(/READY\s*\n>/);
    return m;
  }
  const screen = (m: Trs80Machine) => trs80ScreenText(m.memory.getVram(), m.wideMode);
  function tap(m: Trs80Machine, row: number, bit: number): void {
    m.keyboard.setCell(row, bit, true);
    m.runUntil(4);
    m.keyboard.setCell(row, bit, false);
    m.runUntil(4);
  }

  it('restarts at Cass? when RESET is pressed, keeping the program', () => {
    const m = ready();
    for (const ch of '10 REM KEEP\n') { m.keyboard.charDown(ch); m.runUntil(3); m.keyboard.charUp(ch); m.runUntil(3); }
    m.runUntil(20);
    m.setResetButton(true);
    m.runUntil(3);
    m.setResetButton(false);
    m.runUntil(30);
    expect(screen(m)).toContain('Cass?');
    // Memory survives a RESET: line 10 is still at the start of the program.
    expect(Array.from(m.memory.readBlock(0x43EB, 2))).toEqual([10, 0]);
  });

  it('types ! with the right SHIFT and 1', () => {
    const m = ready();
    m.keyboard.setCell(7, 1, true);
    tap(m, 4, 1);
    m.keyboard.setCell(7, 1, false);
    m.runUntil(5);
    expect(screen(m)).toMatch(/>!/);
  });
});
