/**
 * Every key the real machine has is on its face once, and inside its case.
 * The counts are the machines' own: 67 keys on the Einstein TC-01, 69 on the
 * Einstein 256 and 79 on the Memotech MTX (59 main, 12 keypad and 8 function).
 */

import { describe, expect, it } from 'vitest';
import {
  E256_SCENE,
  TC01_SCENE,
  placeE256Keys,
  placeTc01Keys,
} from '@/machines/einstein/ui/keyboard/scene-geometry.ts';
import { MTX_SCENE, placeMtxKeys } from '@/machines/mtx/ui/keyboard/scene-geometry.ts';

const FACES = [
  { name: 'Einstein TC-01', count: 67, scene: TC01_SCENE, placed: placeTc01Keys() },
  { name: 'Einstein 256', count: 69, scene: E256_SCENE, placed: placeE256Keys() },
  { name: 'Memotech MTX', count: 79, scene: MTX_SCENE, placed: placeMtxKeys() },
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
