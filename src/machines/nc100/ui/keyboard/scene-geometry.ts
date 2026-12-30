/**
 * Where everything is on the NC100's face, the NC150's and the NC200's, traced
 * from photographs.
 *
 * Every row of keys is 15 units long:
 *
 *   1  15 caps of 1u
 *   2  Tab 1.5u, twelve caps, Return 1.5u
 *   3  Caps Lock 1.75u, twelve caps, Return's foot 1.25u
 *   4  Shift 2.25u, ten caps, Shift 1.75u, Up 1u
 *   5  Function 2u, Control and Symbol 1u, Space 6u, five caps
 *
 * On the case above them is the panel that surrounds the screen. The screen
 * itself is the emulator's display, so the panel closes up over it, and so does
 * the wrist rest between the panel and the keys; what is printed keeps its size
 * and its place from left to right. The NC150 has the same case, with more printed
 * on its panel, which is that much taller here. The NC200's keys are laid out the same way,
 * under a lid whose screen has the name above it and the key guide below, and a
 * hinge with the sounder and the power button.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import { openingsFor } from '@/ui/components/cap-shape.ts';
import type { NcLanguage } from '../../models.ts';
import { NC100_KEY_ROWS_DRAWN, NC200_KEY_ROWS_DRAWN, nc150KeyRowsDrawn, type Nc100KeyDef } from './layout.ts';

export interface PlacedNc100Key {
  readonly key: Nc100KeyDef;
  readonly box: SceneBox;
  /** Set on Return alone. */
  readonly hitClip?: string;
}

const PITCH = 40;
const GAP = 2;
const CAP = PITCH - GAP;
const MARGIN = 16;
const DECK_TOP = 108;

export const NC100_SCENE = {
  width: MARGIN * 2 + 15 * PITCH - GAP,
  height: DECK_TOP + 5 * PITCH + 14,
  /** Docked, the keyboard is nearly as wide as the 480-dot screen, and the
   *  small print on the panel can be read. */
  unit: 2,
} as const;

/** The panel round the screen. Its top edge drops at `step` to clear the
 *  sounder and the power button. */
export const NC100_PANEL = {
  x: 50, y: 7, width: 536, height: 86, step: { x: 254, width: 33, height: 28 },
} as const;
export const NC150_PANEL = { ...NC100_PANEL, y: 5, height: 95, step: { ...NC100_PANEL.step, height: 30 } } as const;
export const NC100_SPEAKER: SceneBox = { x: 482, y: 5, width: 50, height: 26 };
export const NC100_POWER: SceneBox = { x: 556, y: 7, width: 24, height: 21 };

/** The NC200's case, from the name on the lid down to the keys. */
export const NC200_CASE: SceneBox = { x: 0, y: 4, width: NC100_SCENE.width, height: 100 };
/** Its round power button and the words beside it. */
export const NC200_POWER: SceneBox = { x: 112, y: 88, width: 56, height: 16 };

const WIDTHS: Readonly<Partial<Record<Nc100KeyDef['id'], number>>> = {
  Tab: 1.5, Return: 1.5, CapsLock: 1.75, ShiftLeft: 2.25, ShiftRight: 1.75, Function: 2, Space: 6,
};

// Return is an upside-down L, two rows tall, whose foot starts a quarter unit
// further right than its top. Clipping it keeps the missing corner from taking
// presses meant for the # cap.
const RETURN_HEIGHT = PITCH + CAP;
const RETURN_WIDTH = 1.5 * PITCH - GAP;
const pct = (n: number) => `${+(n * 100).toFixed(3)}%`;
const STEP_X = pct(0.25 * PITCH / RETURN_WIDTH);
const STEP_Y = pct(CAP / RETURN_HEIGHT);
const RETURN_CLIP =
  `polygon(0 0, 100% 0, 100% 100%, ${STEP_X} 100%, ${STEP_X} ${STEP_Y}, 0 ${STEP_Y})`;

export const placeNc100Keys = (): PlacedNc100Key[] => place(NC100_KEY_ROWS_DRAWN);
export const placeNc150Keys = (language: NcLanguage): PlacedNc100Key[] => place(nc150KeyRowsDrawn(language));
export const placeNc200Keys = (): PlacedNc100Key[] => place(NC200_KEY_ROWS_DRAWN);

function place(rows: readonly (readonly Nc100KeyDef[])[]): PlacedNc100Key[] {
  return rows.flatMap((row, y) => {
    let x = 0;
    return row.map((key): PlacedNc100Key => {
      const units = WIDTHS[key.id] ?? 1;
      const box = {
        x: MARGIN + x * PITCH,
        y: DECK_TOP + y * PITCH,
        width: units * PITCH - GAP,
        height: key.id === 'Return' ? RETURN_HEIGHT : CAP,
      };
      x += units;
      return key.id === 'Return' ? { key, box, hitClip: RETURN_CLIP } : { key, box };
    });
  });
}

/** The one opening the whole deck comes up through. */
export const NC100_WELL: readonly SceneBox[] = openingsFor([{
  x: MARGIN, y: DECK_TOP, width: 15 * PITCH - GAP, height: 5 * PITCH - GAP,
}]);
