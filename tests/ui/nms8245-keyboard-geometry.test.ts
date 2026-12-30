/**
 * Philips NMS 8245 keyboard, against photographs of the machine: 73 caps, no
 * numeric keypad, two wired-together SHIFT keys and a cursor pad of four wedges.
 */

import { describe, expect, it } from 'vitest';
import {
  NMS8245_KEYS, NMS8245_MARKS, NMS8245_PAD_CENTRE, NMS8245_SCENE,
} from '@/machines/msx/ui/keyboard/nms8245-geometry.ts';
import { msxKeyForModel } from '@/machines/msx/ui/keyboard/layout.ts';
import { clipPoints, type Point } from '@/ui/components/cap-shape.ts';

const placed = (id: string) => NMS8245_KEYS.find(({ key }) => key.id === id)!;
const right = (id: string) => placed(id).box.x + placed(id).box.width;

/** Whether a point of the scene is on a cap, inside its outline. */
function covers(id: string, x: number, y: number): boolean {
  const { box, hitClip } = placed(id);
  const px = x - box.x;
  const py = y - box.y;
  if (px < 0 || py < 0 || px > box.width || py > box.height) return false;
  if (!hitClip) return true;
  const points: Point[] = clipPoints(hitClip, box);
  let inside = false;
  points.forEach(([x1, y1], i) => {
    const [x2, y2] = points[(i + 1) % points.length];
    if ((y1 > py) !== (y2 > py) && px < (x2 - x1) * (py - y1) / (y2 - y1) + x1) inside = !inside;
  });
  return inside;
}

describe('Philips NMS 8245 keyboard', () => {
  it('has 73 caps covering matrix rows 0 to 8, with SHIFT twice', () => {
    expect(new Set(NMS8245_KEYS.map(({ key }) => key.id)).size).toBe(73);
    const cells = new Set(NMS8245_KEYS.map(({ key }) => key.cell[0] * 8 + key.cell[1]));
    expect([...cells].sort((a, b) => a - b)).toEqual(Array.from({ length: 72 }, (_, i) => i));
  });

  it('keeps every cap and all the printing inside the case', () => {
    const boxes = [...NMS8245_KEYS.map(({ box }) => box), ...Object.values(NMS8245_MARKS)];
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(NMS8245_SCENE.width);
      expect(box.y + box.height).toBeLessThanOrEqual(NMS8245_SCENE.height);
    }
  });

  it('gives every point of the deck to one key at most', () => {
    for (let y = 0; y < NMS8245_SCENE.height; y += 3) {
      for (let x = 0; x < NMS8245_SCENE.width; x += 3) {
        const hit = NMS8245_KEYS.filter(({ key }) => covers(key.id, x + 0.5, y + 0.5)).map(({ key }) => key.id);
        expect(hit.length, `${hit.join(' and ')} at ${x},${y}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it('ends the first four rows and the editing keys level', () => {
    const edge = right('bs');
    for (const id of ['return', 'pound', 'del']) expect(right(id), id).toBeCloseTo(edge);
  });

  it('puts four wedges round a square that is not a key', () => {
    const x = NMS8245_PAD_CENTRE.x + NMS8245_PAD_CENTRE.width / 2;
    const y = NMS8245_PAD_CENTRE.y + NMS8245_PAD_CENTRE.height / 2;
    const at = (dx: number, dy: number) =>
      NMS8245_KEYS.filter(({ key }) => covers(key.id, x + dx, y + dy)).map(({ key }) => key.id);
    expect(at(0, 0)).toEqual([]);
    expect(at(0, -40)).toEqual(['cursor-up']);
    expect(at(0, 40)).toEqual(['cursor-down']);
    expect(at(-40, 0)).toEqual(['cursor-left']);
    expect(at(40, 0)).toEqual(['cursor-right']);
  });

  it('prints the words the photographs show', () => {
    const word = (id: string) => msxKeyForModel(placed(id).key, 'nms-8245')!.main;
    expect(word('graph')).toBe('GRPH');
    expect(word('home')).toBe('CLR HOME');
    expect(word('code')).toBe('CODE');
  });
});
