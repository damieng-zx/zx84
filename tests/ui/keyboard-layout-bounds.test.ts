/**
 * Every key the real machine has is on its face once, and inside its case.
 * The counts are the machines' own: 67 keys on the Einstein TC-01, 69 on the
 * Einstein 256, 79 on the Memotech MTX (59 main, 12 keypad and 8 function), and
 * 49 on the Videopac (48 in its matrix, and RESET), and 61 on the G7400.
 */

import { describe, expect, it } from 'vitest';
import {
  E256_SCENE,
  TC01_SCENE,
  placeE256Keys,
  placeTc01Keys,
} from '@/machines/einstein/ui/keyboard/scene-geometry.ts';
import { cellOfChar } from '@/machines/videopac/keyboard.ts';
import { placeVideopacKeys, VIDEOPAC_SCENE } from '@/machines/videopac/ui/keyboard/scene-geometry.ts';
import { placePlusKeys, PLUS_SCENE } from '@/machines/videopac/ui/keyboard/plus-geometry.ts';
import { MTX_SCENE, placeMtxKeys } from '@/machines/mtx/ui/keyboard/scene-geometry.ts';

const FACES = [
  { name: 'Einstein TC-01', count: 67, scene: TC01_SCENE, placed: placeTc01Keys() },
  { name: 'Einstein 256', count: 69, scene: E256_SCENE, placed: placeE256Keys() },
  { name: 'Memotech MTX', count: 79, scene: MTX_SCENE, placed: placeMtxKeys() },
  { name: 'Videopac', count: 49, scene: VIDEOPAC_SCENE, placed: placeVideopacKeys() },
  { name: 'Videopac+ G7400', count: 61, scene: PLUS_SCENE, placed: placePlusKeys() },
];

describe.each(FACES)('$name keyboard layout', ({ count, scene, placed }) => {
  it('has every key once', () => {
    expect(placed).toHaveLength(count);
    expect(new Set(placed.map(({ key }) => key.id)).size).toBe(count);
  });

  it('keeps every key inside the case', () => {
    for (const { key, box } of placed) {
      expect(box.x, `${key.id} left`).toBeGreaterThanOrEqual(0);
      expect(box.y, `${key.id} top`).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, `${key.id} right`).toBeLessThanOrEqual(scene.width);
      expect(box.y + box.height, `${key.id} bottom`).toBeLessThanOrEqual(scene.height);
    }
  });
});

describe('Videopac keyboard', () => {
  it('reaches all 46 contacts of the matrix, YES and NO being Y and N', () => {
    const cells = placeVideopacKeys().filter(({ key }) => key.id !== 'reset').map(({ key }) => cellOfChar(key.char)?.join());
    expect(cells).not.toContain(undefined);
    expect(new Set(cells).size).toBe(46);
  });

  it('reaches all 58 contacts on the G7400', () => {
    const cells = placePlusKeys().filter(({ key }) => key.id !== 'RESET').map(({ key }) => cellOfChar(key.char, true)?.join());
    expect(cells).not.toContain(undefined);
    expect(new Set(cells).size).toBe(58);
  });
});
