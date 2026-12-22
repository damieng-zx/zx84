import { describe, expect, it } from 'vitest';
import { ATARI800_KEYS } from '@/machines/atari/ui/keyboard/layout.ts';
import {
  ATARI800_LAMP, ATARI800_SCENE, placeAtari800Keys,
} from '@/machines/atari/ui/keyboard/a800-geometry.ts';

const placed = placeAtari800Keys();
const box = (id: string) => {
  const found = placed.find((p) => p.key.id === id);
  if (!found) throw new Error(`not placed: ${id}`);
  return found.box;
};
const right = (id: string) => box(id).x + box(id).width;

// Expectations come from photographs of an Atari 800.
describe('Atari 800 on-screen keyboard', () => {
  it('has the 61 keys of the real machine, each placed once', () => {
    // 57 on the keyboard, and SYSTEM RESET, OPTION, SELECT and START beside it.
    expect(placed).toHaveLength(61);
    expect(placed.map((p) => p.key.id).sort()).toEqual(ATARI800_KEYS.map((k) => k.id).sort());
  });

  it('moulds every key: none is printed on a membrane', () => {
    expect(new Set(ATARI800_KEYS.map((k) => k.tone))).toEqual(new Set(['cap', 'console']));
  });

  it('stacks the console keys top to bottom over the power lamp', () => {
    const column = ['reset', 'option', 'select', 'start'].map(box);
    expect(new Set(column.map((b) => b.x)).size).toBe(1);
    const tops = [...column, ATARI800_LAMP].map((b) => b.y);
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(box('reset').x).toBeGreaterThan(right('break'));
  });

  it('steps the lower rows in at both ends', () => {
    expect(right('return')).toBe(right('break'));
    expect(right('caps')).toBeLessThan(right('return'));
    expect(right('shift-right')).toBe(right('caps'));
    expect(box('ctrl').x).toBeGreaterThan(box('tab').x);
    expect(box('shift-left').x).toBe(box('ctrl').x);
  });

  it('keeps every key inside the case and clear of the others', () => {
    for (const { key, box: b } of placed) {
      expect(b.x + b.width, key.id).toBeLessThanOrEqual(ATARI800_SCENE.width);
      expect(b.y + b.height, key.id).toBeLessThanOrEqual(ATARI800_SCENE.height);
      for (const other of placed) {
        if (other.key.id === key.id) continue;
        const o = other.box;
        const apart = o.x >= b.x + b.width || b.x >= o.x + o.width
          || o.y >= b.y + b.height || b.y >= o.y + o.height;
        expect(apart, `${key.id} and ${other.key.id}`).toBe(true);
      }
    }
  });
});
