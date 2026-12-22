import { describe, expect, it } from 'vitest';
import { ELECTRON_KEYS } from '@/machines/electron/ui/keyboard/layout.ts';
import {
  ELECTRON_LAMP_BOX, ELECTRON_SCENE, placeElectronKeys,
} from '@/machines/electron/ui/keyboard/scene-geometry.ts';

const placed = placeElectronKeys();
const box = (id: string) => {
  const found = placed.find((p) => p.key.id === id);
  if (!found) throw new Error(`not placed: ${id}`);
  return found.box;
};
const right = (id: string) => box(id).x + box(id).width;

// Expectations come from photographs of an Acorn Electron.
describe('Electron on-screen keyboard', () => {
  it('has the 56 keys of the real machine, each placed once', () => {
    expect(ELECTRON_KEYS).toHaveLength(56);
    expect(placed.map((p) => p.key.id).sort()).toEqual(ELECTRON_KEYS.map((k) => k.id).sort());
  });

  it('has 15, 14, 13, 13 keys and a space bar in its rows', () => {
    const rows = new Map<number, number>();
    for (const { box: b } of placed) rows.set(b.y, (rows.get(b.y) ?? 0) + 1);
    expect([...rows.entries()].sort((a, b) => a[0] - b[0]).map(([, n]) => n)).toEqual([15, 14, 13, 13, 1]);
  });

  it('only BREAK is outside the key matrix', () => {
    expect(ELECTRON_KEYS.filter((k) => !k.cell).map((k) => k.id)).toEqual(['break']);
  });

  it('gives no two keys the same matrix cell but the two SHIFTs', () => {
    const byCell = new Map<string, string[]>();
    for (const k of ELECTRON_KEYS) {
      if (k.cell) byCell.set(k.cell.join(), [...(byCell.get(k.cell.join()) ?? []), k.id]);
    }
    expect([...byCell.values()].filter((ids) => ids.length > 1)).toEqual([['shift-left', 'shift-right']]);
  });

  it('ends the number row and the DELETE row together', () => {
    expect(right('delete')).toBe(right('break'));
  });

  it('keeps every key apart and on the case', () => {
    for (const [i, { box: a, key }] of placed.entries()) {
      expect(a.x >= 0 && a.y >= 0 && a.x + a.width <= ELECTRON_SCENE.width
        && a.y + a.height <= ELECTRON_SCENE.height, key.id).toBe(true);
      for (const { box: b, key: other } of placed.slice(i + 1)) {
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x
          || a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(apart, `${key.id} / ${other.id}`).toBe(true);
      }
    }
  });

  it('sets the lamp beside CTRL, clear of the key', () => {
    const ctrl = box('ctrl');
    expect(ELECTRON_LAMP_BOX.x + ELECTRON_LAMP_BOX.width).toBeLessThan(ctrl.x);
    expect(ELECTRON_LAMP_BOX.y).toBeGreaterThan(ctrl.y);
    expect(ELECTRON_LAMP_BOX.y + ELECTRON_LAMP_BOX.height).toBeLessThan(ctrl.y + ctrl.height);
  });
});
