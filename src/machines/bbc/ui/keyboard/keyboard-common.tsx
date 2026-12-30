/**
 * BBC Micro on-screen keyboard interaction, live highlighting and lamps.
 */

import { createSignal } from 'solid-js';
import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { BBC_KEYBOARD_COLUMNS } from '../../bbc-keyboard.ts';
import { activeBbc } from '../active.ts';
import type { BbcKeyDef } from './layout.ts';

export type BbcLed = 'motor' | 'caps' | 'shift' | 'power';

export interface BbcKeyboardController {
  isDown(key: BbcKeyDef): boolean;
  onDown(key: BbcKeyDef): void;
  onUp(key: BbcKeyDef): void;
  /** Whether an indicator lamp (cassette motor / CAPS LOCK / SHIFT LOCK, and the
   *  Master's POWER ON) is lit. */
  ledOn(led: BbcLed): boolean;
}

export function useBbcKeyboard(): BbcKeyboardController {
  const [capsLed, setCapsLed] = createSignal(false);
  const [shiftLed, setShiftLed] = createSignal(false);
  const [motorLed, setMotorLed] = createSignal(false);

  const matrix = createMatrixKeyboard({
    keyboard: () => activeBbc()?.keyboard ?? null,
    rows: (kb) => kb.columns,
    setCell: (kb, column, row, down) => {
      kb.setCell(column, row, down);
      // Raise the keyboard interrupt (CA2) as a host key press does — the MOS
      // only scans the matrix after it, so without this clicks go unseen.
      activeBbc()?.keyboardActivity();
    },
    rowCount: BBC_KEYBOARD_COLUMNS,
    released: 0,
    activeLow: false,
    onFrame: () => {
      const bbc = activeBbc();
      setCapsLed(bbc?.ic32.capsLock ?? false);
      setShiftLed(bbc?.ic32.shiftLock ?? false);
      // Serial ULA control bit 7 switches the cassette motor relay (and lamp).
      setMotorLed(((bbc?.serialUlaControl ?? 0) & 0x80) !== 0);
    },
  });

  return {
    isDown: ({ cell }) => cell !== null && matrix.isDown(cell[0], cell[1]),
    onDown: ({ cell }) => { if (cell) matrix.press(cell[0], cell[1]); },
    onUp: ({ cell }) => { if (cell) matrix.release(cell[0], cell[1]); },
    ledOn: (led) => {
      switch (led) {
        case 'caps': return capsLed();
        case 'shift': return shiftLed();
        case 'motor': return motorLed();
        case 'power': return true;
      }
    },
  };
}
