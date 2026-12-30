/**
 * MSX on-screen keyboard interaction, live highlighting and lamps.
 */

import { createSignal } from 'solid-js';
import { createMatrixKeyboard } from '@/ui/components/matrix-keyboard.ts';
import { activeMsx } from '@/machines/msx/ui/active.ts';
import type { Hx10Cell } from './layout.ts';

export interface Hx10KeyboardController {
  isDown(cell: Hx10Cell): boolean;
  onDown(cell: Hx10Cell): void;
  onUp(cell: Hx10Cell): void;
  /** The CAPS lamp: bit 6 of the PPI's port C, lit when low. */
  capsLamp(): boolean;
  /** The built-in disk drive's lamp: bit 6 of the interface's drive latch. */
  driveLamp(): boolean;
}

export function useHx10Keyboard(): Hx10KeyboardController {
  const [capsLamp, setCapsLamp] = createSignal(false);
  const [driveLamp, setDriveLamp] = createSignal(false);
  const matrix = createMatrixKeyboard({
    keyboard: () => activeMsx()?.keyboard ?? null,
    rows: (kb) => kb.rows,
    setCell: (kb, row, bit, down) => kb.setKey(row, bit, down),
    rowCount: 11,
    released: 0xff,
    onFrame: () => {
      const m = activeMsx();
      setCapsLamp(m !== null && (m.ppi.readC() & 0x40) === 0);
      setDriveLamp(m !== null && (m.diskIf.controlLatch & 0x40) !== 0);
    },
  });

  return {
    isDown: ([row, bit]) => matrix.isDown(row, bit),
    onDown: ([row, bit]) => matrix.press(row, bit),
    onUp: ([row, bit]) => matrix.release(row, bit),
    capsLamp,
    driveLamp,
  };
}
