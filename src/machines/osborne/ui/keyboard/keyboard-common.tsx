/**
 * What the Osborne 1's on-screen keys do, and which show as down.
 *
 * A pointer has one finger, so SHIFT and CTRL stay down until the next key has
 * been pressed. CAPS LOCK is a latching switch on the real keyboard too.
 */

import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { activeOsborne } from '../active.ts';
import type { OsborneKeyDef } from './layout.ts';

export interface OsborneKeyboardController {
  isDown(key: OsborneKeyDef): boolean;
  onDown(key: OsborneKeyDef): void;
  onUp(key: OsborneKeyDef): void;
}

export function useOsborneKeyboard(): OsborneKeyboardController {
  const keyboard = () => activeOsborne()?.keyboard ?? null;
  const held = new Map<string, OsborneKeyDef>();
  const matrix = createMatrixKeyboard({
    keyboard,
    rows: (kb) => kb.rows,
    setCell: (kb, row, bit, down) => kb.setCell(row, bit, down),
    rowCount: 8,
    released: 0,
    activeLow: false,
  });
  const letGo = (id: string): void => {
    const key = held.get(id);
    if (key && held.delete(id)) matrix.release(...key.cell);
  };
  return {
    isDown: ({ cell }) => matrix.isDown(...cell),
    onDown: (key) => {
      if (key.action === 'lock') {
        const kb = keyboard();
        if (kb) kb.alphaLock = !kb.alphaLock;
        return;
      }
      if (key.action === 'hold') {
        // The two SHIFTs are one cell, so either lets go of the other.
        const same = [...held.values()].find(k => k.cell.join() === key.cell.join());
        if (same) { letGo(same.id); return; }
        held.set(key.id, key);
      }
      matrix.press(...key.cell);
    },
    onUp: (key) => {
      if (key.action) return;
      matrix.release(...key.cell);
      for (const id of [...held.keys()]) letGo(id);
    },
  };
}
