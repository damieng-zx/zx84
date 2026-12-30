/**
 * Fixed design-coordinate geometry for the Colecovision controller's keypad,
 * measured from the straightened photograph named in KeyboardPane.tsx. The keys
 * are on a square pitch, 50 units here; the blank plate between the badge and
 * the keys is shortened.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import type { KeypadKey } from '@/machines/colecovision/colecovision-input.ts';

export const KEYPAD_SCENE = { width: 160, height: 239 } as const;
/** The recess moulded into the plate, and the raised COLECO in it. */
export const KEYPAD_BADGE: SceneBox = { x: 40.5, y: 11, width: 79, height: 15.5 };

export interface PlacedKeypadKey {
  readonly key: KeypadKey;
  /** `*` and `#` are black with white figures; the rest the other way about. */
  readonly tone: 'white' | 'black';
  readonly box: SceneBox;
}

const KEY = { x: 10, y: 42, size: 40, pitch: 50 } as const;

const ROWS: readonly (readonly KeypadKey[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['*', '0', '#'],
];

export function placeKeypadKeys(): readonly PlacedKeypadKey[] {
  return ROWS.flatMap((row, r) => row.map((key, c): PlacedKeypadKey => ({
    key,
    tone: key === '*' || key === '#' ? 'black' : 'white',
    box: { x: KEY.x + c * KEY.pitch, y: KEY.y + r * KEY.pitch, width: KEY.size, height: KEY.size },
  })));
}
