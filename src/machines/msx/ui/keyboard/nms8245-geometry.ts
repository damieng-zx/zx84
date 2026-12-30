/**
 * Fixed design-coordinate geometry of the Philips NMS 8245's keyboard, measured
 * from a photograph taken from above: fifteen 1U keys to a row, and a cursor pad
 * three rows high beside it, cut into four wedges round a plain square.
 *
 * The case top is compressed: the ridges, the disk slot and the RESET key are
 * left out, and the names and lamps moved down to the keys, each still in its
 * own place across the case.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import type { PlacedHx10Key } from './scene-geometry.ts';
import { HX10_KEY_INDEX } from './layout.ts';

const PITCH = 40;
const GAP = 2;
const X = 28;
const WIDTH = 15 * PITCH - GAP;
const FUNCTION_Y = 52;
const Y = 97;

/** The cursor pad, as high as the three rows it stands beside. */
const PAD = { x: X + 632, y: Y + PITCH, size: 3 * PITCH - GAP } as const;

export const NMS8245_SCENE = {
  width: PAD.x + PAD.size + X,
  height: Y + 5 * PITCH + 12,
  unit: 1,
} as const;

const placed: PlacedHx10Key[] = [];

function put(id: string, box: SceneBox, hitClip?: string): void {
  const key = HX10_KEY_INDEX.get(id);
  if (!key) throw new Error(`Unknown MSX key: ${id}`);
  placed.push({ key, box, hitClip });
}

function row(index: number, start: number, keys: readonly (readonly [string, number])[]): void {
  let units = start;
  for (const [id, width] of keys) {
    put(id, { x: X + units * PITCH, y: Y + index * PITCH, width: width * PITCH - GAP, height: PITCH - GAP });
    units += width;
  }
}

const unit = (ids: string) => ids.split(' ').map((id) => [id, 1] as const);

// Five wide function keys that touch, then five separate ones ending level with BS.
const FUNCTION_PITCH = 54.4;
const FUNCTION_HEIGHT = 27;
const EDIT_PITCH = 53;
const EDIT_WIDTH = 44;
['f1', 'f2', 'f3', 'f4', 'f5'].forEach((id, i) => {
  put(id, { x: X + i * FUNCTION_PITCH, y: FUNCTION_Y, width: FUNCTION_PITCH - 1, height: FUNCTION_HEIGHT });
});
['select', 'stop', 'home', 'ins', 'del'].forEach((id, i) => {
  put(id, {
    x: X + WIDTH - EDIT_WIDTH - (4 - i) * EDIT_PITCH, y: FUNCTION_Y, width: EDIT_WIDTH, height: FUNCTION_HEIGHT,
  });
});

row(0, 0, unit('esc 1 2 3 4 5 6 7 8 9 0 minus equal backslash bs'));
row(1, 0, [['tab', 1.5], ...unit('q w e r t y u i o p open-bracket close-bracket')]);
row(2, 0, [['ctrl', 1.75], ...unit('a s d f g h j k l semicolon quote backquote')]);
row(3, 0, [['shift-left', 2.25], ...unit('z x c v b n m comma dot slash'), ['shift-right', 1.75], ['pound', 1]]);
row(4, 2.25, [['caps', 1], ['graph', 1], ['space', 8], ['code', 1]]);

// RETURN is 1.5U wide beside the Q row and 1.25U beside the A row.
const RETURN: SceneBox = { x: X + 13.5 * PITCH, y: Y + PITCH, width: 1.5 * PITCH - GAP, height: 2 * PITCH - GAP };
const STEP = 0.25 * PITCH;
const pct = (value: number, of: number) => `${(value / of * 100).toFixed(2)}%`;
{
  const x = pct(STEP, RETURN.width);
  const y = pct(PITCH - GAP, RETURN.height);
  put('return', RETURN, `polygon(0 0, 100% 0, 100% 100%, ${x} 100%, ${x} ${y}, 0 ${y})`);
}

/** Half the gap left along the pad's diagonals, and how deep each wedge is. */
const CUT = 2.5;
const DEPTH = 37.5;
const LONG = PAD.size - 2 * CUT;
{
  const near = pct(DEPTH, LONG);
  const far = pct(LONG - DEPTH, LONG);
  const end = PAD.size - DEPTH;
  put('cursor-up', { x: PAD.x + CUT, y: PAD.y, width: LONG, height: DEPTH },
    `polygon(0 0, 100% 0, ${far} 100%, ${near} 100%)`);
  put('cursor-down', { x: PAD.x + CUT, y: PAD.y + end, width: LONG, height: DEPTH },
    `polygon(${near} 0, ${far} 0, 100% 100%, 0 100%)`);
  put('cursor-left', { x: PAD.x, y: PAD.y + CUT, width: DEPTH, height: LONG },
    `polygon(0 0, 100% ${near}, 100% ${far}, 0 100%)`);
  put('cursor-right', { x: PAD.x + end, y: PAD.y + CUT, width: DEPTH, height: LONG },
    `polygon(0 ${near}, 100% 0, 100% 100%, 0 ${far})`);
}

/** The square in the middle of the pad: part of the case, not a key. */
export const NMS8245_PAD_CENTRE: SceneBox = {
  x: PAD.x + DEPTH + 2, y: PAD.y + DEPTH + 2, width: PAD.size - 2 * DEPTH - 4, height: PAD.size - 2 * DEPTH - 4,
};

/** Where the printing and the lamps go on the case. */
export const NMS8245_MARKS = {
  philips: { x: X + 14, y: 11, width: 58, height: 11.6 },
  lamps: { x: X + 42, y: 28, width: 82, height: 17 },
  model: { x: X + 665, y: 11, width: 85, height: 45.5 },
  newMedia: { x: X + 675, y: Y + 1, width: 75, height: 27 },
} as const satisfies Record<string, SceneBox>;

/** The holes to cut in the case: each cap's own, but RETURN's in two, and one
 *  for the whole cursor pad. */
export const NMS8245_OPENINGS: readonly SceneBox[] = [
  ...placed.filter(({ key }) => key.region !== 'cursor' && key.id !== 'return').map(({ box }) => box),
  { ...RETURN, height: PITCH - GAP },
  { x: RETURN.x + STEP, y: RETURN.y + PITCH, width: RETURN.width - STEP, height: PITCH - GAP },
  { x: PAD.x, y: PAD.y, width: PAD.size, height: PAD.size },
];

export const NMS8245_KEYS: readonly PlacedHx10Key[] = placed;
