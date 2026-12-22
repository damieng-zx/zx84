/**
 * Fixed design-coordinate geometry traced from the UK Toshiba HX-10P.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import {
  HX10_KEY_INDEX,
  type Hx10KeyDef,
} from './layout.ts';

export const HX10_SCENE = {
  width: 738,
  height: 270,
  unit: 1,
} as const;

export interface PlacedHx10Key {
  readonly key: Hx10KeyDef;
  readonly box: SceneBox;
  readonly hitClip?: string;
}

const placed: PlacedHx10Key[] = [];

function put(
  id: string,
  x: number,
  y: number,
  width: number,
  height = 38,
  hitClip?: string,
): void {
  const definition = HX10_KEY_INDEX.get(id);
  if (!definition) throw new Error(`Unknown HX-10 key: ${id}`);
  placed.push({
    key: definition,
    box: { x, y, width, height },
    hitClip,
  });
}

const PITCH = 40;
const ROW_TOP = 58;
const ROW_PITCH = 40;

// Five physical function caps, each with an MSX SHIFT function above it.
for (let index = 0; index < 5; index++) {
  put(`f${index + 1}`, 54 + index * 80, 14, 78);
}
put('stop', 528, 14, 84);

// Editing block.
put('ins', 624, 14, 40);
put('del', 666, 14, 40);
put('select', 624, 54, 40);
put('home', 666, 54, 40);

// Number row.
put('esc', 14, ROW_TOP, 38);
[
  '1', '2', '3', '4', '5', '6', '7',
  '8', '9', '0', 'minus', 'equal', 'backslash',
].forEach((id, index) => put(id, 54 + index * PITCH, ROW_TOP, 38));
put('bs', 574, ROW_TOP, 38);

// Q row and the upper bar of RETURN, whose narrow lower stem is inset on both
// sides so it sits directly over the pound cap two rows below.
put('tab', 23, ROW_TOP + ROW_PITCH, 49);
[
  'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p',
  'open-bracket', 'close-bracket',
].forEach((id, index) => put(id, 74 + index * PITCH, ROW_TOP + ROW_PITCH, 38));
put(
  'return',
  554,
  ROW_TOP + ROW_PITCH,
  58,
  78,
  'polygon(0 0, 100% 0, 100% 48.7%, 82.8% 48.7%, 82.8% 100%, 17.2% 100%, 17.2% 48.7%, 0 48.7%)',
);

// A row.
put('ctrl', 31, ROW_TOP + ROW_PITCH * 2, 51);
[
  'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l',
  'semicolon', 'quote', 'backquote',
].forEach((id, index) => put(id, 84 + index * PITCH, ROW_TOP + ROW_PITCH * 2, 38));

// Z row.
put('shift-left', 41, ROW_TOP + ROW_PITCH * 3, 61);
[
  'z', 'x', 'c', 'v', 'b', 'n', 'm', 'comma', 'dot', 'slash',
].forEach((id, index) => put(id, 104 + index * PITCH, ROW_TOP + ROW_PITCH * 3, 38));
put('shift-right', 504, ROW_TOP + ROW_PITCH * 3, 58);
put('pound', 564, ROW_TOP + ROW_PITCH * 3, 38);

// Bottom modifier row.
put('caps', 104, 218, 38);
put('graph', 144, 218, 38);
put('space', 184, 218, 278);
put('code', 464, 218, 38);

// Detached blue cursor cross.
put('cursor-up', 651, 132, 48, 40);
put('cursor-left', 625, 174, 49, 38);
put('cursor-right', 676, 174, 48, 38);
put('cursor-down', 651, 214, 48, 40);

/** The holes to cut in the case: the caps' boxes, but RETURN's in two, since the
 *  case steps in beside its stem. */
export function hx10Openings(boxes: readonly { readonly id: string; readonly box: SceneBox }[]): SceneBox[] {
  return boxes.flatMap(({ id, box }) => id !== 'return' ? [box] : [
    { ...box, height: 38 },
    { x: box.x + 10, y: box.y + ROW_PITCH, width: 38, height: 38 },
  ]);
}

export function placeHx10Keys(): readonly PlacedHx10Key[] {
  return placed;
}
