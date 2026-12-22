/**
 * Fixed design-coordinate geometry for the XE keyboard, measured from a square-on
 * photograph of a 65XE: fifteen 1U keys to a row with a 9U space bar, and over
 * them a raised band carrying the name in a slanted recess on the left and the
 * five console keys, cut from the band as parallelograms, on the right.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import type { Point } from '@/ui/components/cap-shape.ts';
import { ATARI_XL_KEY_INDEX, type AtariKeyDef } from './layout.ts';

const PITCH = 40;
const GAP = 2;
const X = 48;
const Y = 100;

export interface PlacedXeKey {
  readonly key: AtariKeyDef;
  readonly box: SceneBox;
  /** The outline of a console key, as a CSS clip path. */
  readonly clip?: string;
}

export const XE_SCENE = { width: 2 * X + 15 * PITCH - GAP, height: Y + 5 * PITCH + 18 } as const;

/** The band above the keys, and the slanted recess for the name. */
export const XE_BAND: SceneBox = { x: 0, y: 6, width: XE_SCENE.width, height: 78 };
export const XE_NAMEPLATE: SceneBox = { x: X - 43, y: 13, width: 334, height: 20 };
export const XE_LAMP: SceneBox = { x: X - 36, y: Y + 5 * PITCH + 1, width: 16, height: 4 };

const typing: PlacedXeKey[] = [];

function find(id: string): AtariKeyDef {
  const key = ATARI_XL_KEY_INDEX.get(id);
  if (!key) throw new Error(`Unknown Atari XE key: ${id}`);
  return key;
}

function row(index: number, keys: readonly (readonly [string, number])[], start = 0): void {
  let units = start;
  for (const [id, width] of keys) {
    typing.push({
      key: find(id),
      box: { x: X + units * PITCH, y: Y + index * PITCH, width: width * PITCH - GAP, height: PITCH - GAP },
    });
    units += width;
  }
}

const unit = (ids: string) => ids.split(' ').map((id) => [id, 1] as const);

row(0, unit('esc 1 2 3 4 5 6 7 8 9 0 less greater backspace break'));
row(1, [['tab', 1.5], ...unit('q w e r t y u i o p minus equal'), ['return', 1.5]]);
row(2, [['ctrl', 1.75], ...unit('a s d f g h j k l semicolon plus asterisk'), ['caps', 1.25]]);
row(3, [['shift-left', 2.25], ...unit('z x c v b n m comma period slash'), ['shift-right', 1.75], ['inverse', 1]]);
row(4, [['space', 9]], 3);

export const XE_KEYS: readonly PlacedXeKey[] = typing;

const CONSOLE = { x: X + 7.4 * PITCH, y: 36, pitch: 58.5, slant: 40, height: 41 } as const;

/** The cut between two console keys, bottom to top: upright where it leaves the
 *  foot of the band, then bending over to the right. */
const cut = (x: number): Point[] => Array.from({ length: 9 }, (_, i) => {
  const up = i / 8;
  const along = up < 0.3 ? 0.12 * (up / 0.3) ** 2 : 0.12 + 0.88 * (up - 0.3) / 0.7;
  return [x + along * CONSOLE.slant, (1 - up) * CONSOLE.height] as const;
});

const outline = (left: number, right: number): Point[] => [...cut(left), ...cut(right).reverse()];

const clip = (points: readonly Point[], width: number) =>
  `polygon(${points.map(([x, y]) => `${(x / width * 100).toFixed(2)}% ${(y / CONSOLE.height * 100).toFixed(2)}%`).join(', ')})`;

/** The dark gap round and between the console keys. */
export const XE_CONSOLE_WELL = (() => {
  const width = 5 * CONSOLE.pitch + CONSOLE.slant + 1.6;
  return {
    box: { x: CONSOLE.x - 0.8, y: CONSOLE.y, width, height: CONSOLE.height },
    clip: clip(outline(0, 5 * CONSOLE.pitch + 1.6), width),
  };
})();

export const XE_CONSOLE_KEYS: readonly PlacedXeKey[] =
  ['help', 'start', 'select', 'option', 'reset'].map((id, index) => {
    const width = CONSOLE.pitch + CONSOLE.slant;
    return {
      key: find(id),
      box: { x: CONSOLE.x + index * CONSOLE.pitch, y: CONSOLE.y + 1.2, width, height: CONSOLE.height - 2.2 },
      clip: clip(outline(0.8, CONSOLE.pitch - 0.8), width),
    };
  });
