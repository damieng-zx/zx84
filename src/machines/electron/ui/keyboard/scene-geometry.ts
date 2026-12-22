/**
 * Fixed design-coordinate geometry for the Acorn Electron on-screen keyboard,
 * measured from photographs. Every cap is one size but for the SHIFTs, RETURN
 * and the space bar, and each row steps in from the one above: the Q row by half
 * a key, the A and Z rows by three quarters. The one lamp, CAPS LOCK's, is set
 * in the case to the left of CTRL.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { ELECTRON_KEY_INDEX, type ElectronKeyDef } from './layout.ts';

const PITCH = 40;
const GAP = 2;
const MARGIN_X = 28;
const MARGIN_Y = 10;
/** The widest row, which both the number row and the Z row reach the end of. */
const WIDTH_UNITS = 15;

export const ELECTRON_SCENE = {
  width: WIDTH_UNITS * PITCH - GAP + MARGIN_X * 2,
  height: 5 * PITCH - GAP + MARGIN_Y * 2,
} as const;

export interface PlacedElectronKey {
  readonly key: ElectronKeyDef;
  readonly box: SceneBox;
}

type Cap = readonly [id: string, units: number];
const one = (...ids: string[]): Cap[] => ids.map((id) => [id, 1] as const);

/** Each row: where it starts, in keys, and its caps from left to right. */
const ROWS: readonly { readonly start: number; readonly caps: readonly Cap[] }[] = [
  { start: 0, caps: one('escape', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'minus', 'left', 'right', 'break') },
  { start: 0.5, caps: one('func', 'q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', 'up', 'down', 'copy') },
  { start: 0.75, caps: [...one('ctrl', 'a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'semicolon', 'colon'), ['return', 1.75]] },
  {
    start: 0.75,
    caps: [
      ['shift-left', 1.5],
      ...one('z', 'x', 'c', 'v', 'b', 'n', 'm', 'comma', 'period', 'slash'),
      ['shift-right', 1.75], ['delete', 1],
    ],
  },
  { start: 4, caps: [['space', 8]] },
];

const placed: readonly PlacedElectronKey[] = ROWS.flatMap(({ start, caps }, row) => {
  let at = start;
  return caps.map(([id, units]) => {
    const key = ELECTRON_KEY_INDEX.get(id);
    if (!key) throw new Error(`Unknown Electron key: ${id}`);
    const box: SceneBox = {
      x: MARGIN_X + at * PITCH,
      y: MARGIN_Y + row * PITCH,
      width: units * PITCH - GAP,
      height: PITCH - GAP,
    };
    at += units;
    return { key, box };
  });
});

/** The CAPS LOCK lamp, in the case beside CTRL. */
export const ELECTRON_LAMP_BOX: SceneBox = {
  x: MARGIN_X + 0.2 * PITCH, y: MARGIN_Y + 2.35 * PITCH, width: 7, height: 7,
};

export function placeElectronKeys(): readonly PlacedElectronKey[] {
  return placed;
}
