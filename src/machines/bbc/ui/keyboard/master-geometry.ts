/**
 * Fixed design-coordinate geometry for the BBC Master 128 on-screen keyboard,
 * measured in key pitches from photographs taken from straight above.
 *
 * The main block is the BBC Micro's. The function keys start half way over the
 * 1, with the lamps to their left; the cursor keys have a cluster of their own
 * around the end of the number row, and BREAK stands apart. The keypad starts
 * three quarters of a key to the right of COPY. The Compact has the same keys in
 * the same places (`masterRows`).
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { placeKey, type PlacedBbcKey } from './scene-geometry.ts';

export const PITCH = 40;
/** Black panel to the left and right of the keys. */
const MARGIN = 32;
const TOP = 12;

/** Key pitches from the left edge of SHIFT LOCK to scene units. */
export const mu = (n: number): number => MARGIN + n * PITCH;

/** The bottom of the last full row, from the top of the first. */
export const MASTER_ROWS = 5 * PITCH;
/** The space bar stands clear of the row above and its shadow. */
const SPACE_GAP = 4;
/** Where the keypad starts, and the four keys it is across. */
export const PAD = 16.75;

export const MASTER_SCENE = {
  width: mu(PAD + 4) + MARGIN,
  height: TOP + MASTER_ROWS + SPACE_GAP + PITCH + 14,
} as const;

/** The case above the black panel, and the lip of it below. */
export const MASTER_CASE = { top: 76, bottom: 9, card: mu(12.6) } as const;

/** The lamps' places are the centres of their names. */
export const MASTER_LED_BOX: SceneBox = { x: mu(-0.6), y: TOP + 8, width: 2.4 * PITCH, height: 24 };
/** The owl, and the machine's name under the keypad. */
export const MASTER_OWL_BOX: SceneBox = { x: mu(0) - 4, y: TOP + MASTER_ROWS + 17, width: 21, height: 22.5 };
export const MASTER_BADGE_BOX: SceneBox = { x: mu(PAD + 0.45), y: TOP + MASTER_ROWS + 5, width: 126, height: 48 };

function row(ids: readonly string[], start: number, y: number): PlacedBbcKey[] {
  return ids.map((id, i) => placeKey(id, mu(start + i), y, PITCH));
}

/** Every key, with the function keys at `top`. `zero` and `at` are the caps on the
 *  0 key and the one to the right of P. */
export function masterRows(top: number, zero = '0', at = 'at'): readonly PlacedBbcKey[] {
  const [FUNC_Y, NUM_Y, Q_Y, A_Y, Z_Y] = [0, 1, 2, 3, 4].map(n => top + n * PITCH);
  const SPACE_Y = top + MASTER_ROWS + SPACE_GAP;
  return [
    ...row(['f0', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9'], 1.75, FUNC_Y),
    ...row(['break'], 12.75, FUNC_Y),
    ...row(['up'], 14.75, FUNC_Y),

    ...row(['escape', '1', '2', '3', '4', '5', '6', '7', '8', '9', zero, 'minus', 'caret', 'backslash', 'left', 'right'], 0.25, NUM_Y),

    placeKey('tab', mu(0.25), Q_Y, 1.5 * PITCH),
    ...row(['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', at, 'bracket-left', 'pound', 'down'], 1.75, Q_Y),

    ...row(['caps', 'ctrl', 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'semicolon', 'colon', 'bracket-right'], 0, A_Y),
    placeKey('return', mu(14), A_Y, 2 * PITCH),

    ...row(['shift-lock'], 0, Z_Y),
    placeKey('shift-left', mu(1), Z_Y, 1.5 * PITCH),
    ...row(['z', 'x', 'c', 'v', 'b', 'n', 'm', 'comma', 'period', 'slash'], 2.5, Z_Y),
    placeKey('shift-right', mu(12.5), Z_Y, 1.5 * PITCH),
    ...row(['delete', 'copy'], 14, Z_Y),

    placeKey('space', mu(3.5), SPACE_Y, 8 * PITCH),

    ...row(['pad-plus', 'pad-minus', 'pad-divide', 'pad-multiply'], PAD, FUNC_Y),
    ...row(['pad-7', 'pad-8', 'pad-9', 'pad-hash'], PAD, NUM_Y),
    ...row(['pad-4', 'pad-5', 'pad-6', 'pad-delete'], PAD, Q_Y),
    ...row(['pad-1', 'pad-2', 'pad-3', 'pad-comma'], PAD, A_Y),
    ...row(['pad-0', 'pad-point'], PAD, Z_Y),
    placeKey('pad-return', mu(PAD + 2), Z_Y, 2 * PITCH),
  ];
}

const PLACED = masterRows(TOP);

export function placeMasterKeys(): readonly PlacedBbcKey[] {
  return PLACED;
}
