/**
 * Fixed design-coordinate geometry for the Atari 800: the 400's keys as
 * moulded caps, in an opening that steps in at both ends of the lower rows,
 * with the console keys stacked in a slot of their own to the right.
 *
 * Read off a photograph taken at an angle (Wikimedia Commons, "Atari 800
 * Computer FL"), so the quarter-unit steps are the least sure part. The
 * console keys and the power lamp's block line up with the five rows.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { ATARI800_KEY_INDEX, type AtariKeyDef } from './layout.ts';

const PITCH = 40;
const GAP = 2;
const CAP = PITCH - GAP;
const X = 22;
const Y = 14;
const CONSOLE_X = X + 15 * PITCH + 30;
/** A lip of the case covers the front of SYSTEM RESET, so it is not struck by
 *  accident when reaching for OPTION. */
const GUARD = 9;

export interface PlacedAtari800Key {
  readonly key: AtariKeyDef;
  readonly box: SceneBox;
}

export const ATARI800_SCENE = {
  width: CONSOLE_X + CAP + X,
  height: Y + 5 * PITCH - GAP + 18,
  unit: 1,
} as const;

const placed: PlacedAtari800Key[] = [];

function put(id: string, box: SceneBox): void {
  const key = ATARI800_KEY_INDEX.get(id);
  if (!key) throw new Error(`Unknown Atari 800 key: ${id}`);
  placed.push({ key, box });
}

/** A row from `start` units in; each entry is an id and its width in units. */
function row(index: number, start: number, keys: readonly (readonly [string, number])[]): void {
  let units = start;
  for (const [id, width] of keys) {
    put(id, { x: X + units * PITCH, y: Y + index * PITCH, width: width * PITCH - GAP, height: CAP });
    units += width;
  }
}

const unit = (ids: readonly string[]) => ids.map((id) => [id, 1] as const);

row(0, 0, unit([
  'esc', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'less', 'greater', 'backspace', 'break',
]));
row(1, 0, [
  ['tab', 1.5],
  ...unit(['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'minus', 'equal']),
  ['return', 1.5],
]);
row(2, 0.25, [
  ['ctrl', 1.5],
  ...unit(['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'semicolon', 'plus', 'asterisk', 'caps']),
]);
row(3, 0.25, [
  ['shift-left', 2],
  ...unit(['z', 'x', 'c', 'v', 'b', 'n', 'm', 'comma', 'period', 'slash', 'inverse']),
  ['shift-right', 1.5],
]);
row(4, 3, [['space', 9]]);

(['reset', 'option', 'select', 'start'] as const).forEach((id, index) => put(id, {
  x: CONSOLE_X,
  y: Y + index * PITCH,
  width: CAP,
  height: CAP,
}));

export const ATARI800_GUARD: SceneBox = {
  x: CONSOLE_X, y: Y + CAP - GUARD, width: CAP, height: GUARD + GAP,
};
/** The beige block at the foot of the console keys, with the lamp in a slot. */
export const ATARI800_LAMP: SceneBox = {
  x: CONSOLE_X, y: Y + 4 * PITCH, width: CAP, height: CAP,
};

/** The one slot the console keys and the lamp's block share. */
export const ATARI800_CONSOLE_SLOT: SceneBox = {
  x: CONSOLE_X, y: Y, width: CAP, height: 5 * PITCH - GAP,
};

export function placeAtari800Keys(): readonly PlacedAtari800Key[] {
  return placed;
}
