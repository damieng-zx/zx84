/**
 * Acorn Electron on-screen keyboard interaction, live highlighting and lamp.
 */

import { createSignal } from 'solid-js';
import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { ELECTRON_KEYBOARD_COLUMNS } from '../../electron-keyboard.ts';
import { activeElectron } from '../active.ts';
import type { ElectronKeyDef } from './layout.ts';

export interface ElectronKeyboardController {
  isDown(key: ElectronKeyDef): boolean;
  onDown(key: ElectronKeyDef): void;
  onUp(key: ElectronKeyDef): void;
  /** Whether the CAPS LOCK lamp, the machine's only one, is lit. */
  capsLockOn(): boolean;
}

export function useElectronKeyboard(): ElectronKeyboardController {
  const [capsLockOn, setCapsLed] = createSignal(false);

  const matrix = createMatrixKeyboard({
    keyboard: () => activeElectron()?.keyboard ?? null,
    rows: (kb) => kb.columns,
    setCell: (kb, column, row, down) => kb.setCell(column, row, down),
    rowCount: ELECTRON_KEYBOARD_COLUMNS,
    released: 0,
    activeLow: false,
    onFrame: () => { setCapsLed(activeElectron()?.ula.capsLock ?? false); },
  });

  return {
    isDown: ({ cell }) => cell !== null && matrix.isDown(cell[0], cell[1]),
    onDown: ({ cell }) => { if (cell) matrix.press(cell[0], cell[1]); },
    onUp: ({ cell }) => { if (cell) matrix.release(cell[0], cell[1]); },
    capsLockOn,
  };
}
