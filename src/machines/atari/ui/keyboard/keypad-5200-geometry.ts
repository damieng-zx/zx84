/**
 * Fixed design-coordinate geometry for the Atari 5200 controller's keypad, in
 * the proportions of the photographs named in Controller5200.tsx. The stick's
 * part of the case, between the strip and the nameplate, is left out.
 */

import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import type { Keypad5200Key } from '@/machines/atari/controllers-5200.ts';

export const KEYPAD_5200_SCENE = { width: 172, height: 236 } as const;
export const KEYPAD_5200_STRIP: SceneBox = { x: 6, y: 4, width: 160, height: 36 };
export const KEYPAD_5200_PLATE: SceneBox = { x: 0, y: 48, width: 172, height: 27 };

export type Keypad5200Tone = 'start' | 'pause' | 'reset' | 'figure';

export interface PlacedKeypad5200Key {
  readonly key: Keypad5200Key;
  readonly legend: string;
  readonly tone: Keypad5200Tone;
  readonly box: SceneBox;
}

const WINDOW = { x: 11, y: 9, width: 46, height: 26, pitch: 52 } as const;
const KEY = { x: 21, y: 88, width: 34, height: 25, pitchX: 48, pitchY: 36 } as const;

const FIGURES: readonly (readonly Keypad5200Key[])[] = [
  ['1', '2', '3'],
  ['4', '5', '6'],
  ['7', '8', '9'],
  ['*', '0', '#'],
];

export function placeKeypad5200(): readonly PlacedKeypad5200Key[] {
  const windows = (['start', 'pause', 'reset'] as const).map((key, i): PlacedKeypad5200Key => ({
    key, legend: key.toUpperCase(), tone: key,
    box: { x: WINDOW.x + i * WINDOW.pitch, y: WINDOW.y, width: WINDOW.width, height: WINDOW.height },
  }));
  const figures = FIGURES.flatMap((row, r) => row.map((key, c): PlacedKeypad5200Key => ({
    key, legend: key, tone: 'figure',
    box: { x: KEY.x + c * KEY.pitchX, y: KEY.y + r * KEY.pitchY, width: KEY.width, height: KEY.height },
  })));
  return [...windows, ...figures];
}
