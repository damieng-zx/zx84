/**
 * NC100, NC150 and NC200 on-screen keyboard interaction and live highlighting.
 *
 * A pointer has one finger, and the Notepad's menus ask for two keys at once
 * ("press YELLOW & RED"). So Function, Control, Symbol and the Shifts latch: one
 * press holds the key, and the next ordinary key takes it and lets it go. A
 * second press lets it go unused.
 */

import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { NC100_KEY_ROWS, type Nc100Cell } from '../../nc100-keyboard.ts';
import { activeNc100 } from '../active.ts';
import { NC100_MODIFIERS, type Nc100KeyDef, type Nc100KeyId } from './layout.ts';

export interface Nc100KeyboardController {
  isDown(key: Nc100KeyDef): boolean;
  onDown(key: Nc100KeyDef): void;
  onUp(key: Nc100KeyDef): void;
}

export function useNc100Keyboard(): Nc100KeyboardController {
  const live = new Uint8Array(NC100_KEY_ROWS);
  const latched = new Map<Nc100KeyId, Nc100Cell>();
  const matrix = createMatrixKeyboard({
    keyboard: () => activeNc100()?.keyboard ?? null,
    rows: (kb) => {
      for (let row = 0; row < NC100_KEY_ROWS; row++) live[row] = kb.read(row);
      return live;
    },
    setCell: (kb, row, bit, down) => kb.setCell([row, bit], down),
    rowCount: NC100_KEY_ROWS,
    released: 0,
    activeLow: false,
  });

  const unlatch = (id: Nc100KeyId): void => {
    const cell = latched.get(id);
    if (cell && latched.delete(id)) matrix.release(cell[0], cell[1]);
  };

  return {
    isDown: ({ cell }) => matrix.isDown(cell[0], cell[1]),
    onDown: ({ id, cell }) => {
      if (latched.has(id)) { unlatch(id); return; }
      if (NC100_MODIFIERS.has(id)) latched.set(id, cell);
      matrix.press(cell[0], cell[1]);
    },
    onUp: ({ id, cell }) => {
      if (NC100_MODIFIERS.has(id)) return;
      matrix.release(cell[0], cell[1]);
      for (const held of [...latched.keys()]) unlatch(held);
    },
  };
}
