/**
 * Fixed design-coordinate geometry for the BBC Master Compact on-screen keyboard:
 * the Master's keys, with more of the panel showing above them, the lamps and the
 * owl below them beside the space bar, and the badge under the keypad. Measured in
 * key pitches from a photograph, allowing for its rows being foreshortened.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { MASTER_ROWS, MASTER_SCENE, masterRows, mu, PAD, PITCH } from './master-geometry.ts';
import type { PlacedBbcKey } from './scene-geometry.ts';

/** Black panel above the function keys. */
const TOP = 24;
const BELOW = TOP + MASTER_ROWS;

export const COMPACT_SCENE = { width: MASTER_SCENE.width, height: BELOW + 62 } as const;

/** The case above the panel, ribbed as far as `ribs`, and the lip of it below. */
export const COMPACT_CASE = { top: 74, ribs: 48, bottom: 12 } as const;

/** The three lamps over their names. */
export const COMPACT_LED_BOX: SceneBox = { x: mu(1.16) - 48, y: BELOW + 18, width: 96, height: 34 };
export const COMPACT_OWL_BOX: SceneBox = { x: mu(2.72) - 10.5, y: BELOW + 15, width: 21, height: 22.5 };
/** The BREAK key's lock, to the left of it. */
export const COMPACT_LOCK_BOX: SceneBox = { x: mu(12.44) - 4, y: TOP + 0.7 * PITCH, width: 8, height: 8 };
export const COMPACT_BADGE_BOX: SceneBox = { x: mu(PAD + 0.45), y: BELOW + 3, width: 126, height: 56 };

const PLACED = masterRows(TOP, 'compact-0', 'code');

export function placeCompactKeys(): readonly PlacedBbcKey[] {
  return PLACED;
}
