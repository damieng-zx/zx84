import { describe, expect, it } from 'vitest';
import { PETSCII_FRONTS } from '@/machines/shared/ui/cbm-keyboard/petscii-fronts.tsx';
import { CBM_KEYS } from '@/machines/shared/ui/cbm-keyboard/layout.ts';
import { C16_FACE, PLUS4_FACE } from '@/machines/plus4/ui/keyboard/layout.ts';

/** The corners a path of straight lines passes through. */
function extent(d: string) {
  let x = 0, y = 0;
  const xs: number[] = [], ys: number[] = [];
  for (const [, command, body] of d.matchAll(/([MHV])([\d. ]+)/g)) {
    const n = body.trim().split(' ').map(Number);
    if (command === 'H') x = n[0]; else if (command === 'V') y = n[0]; else [x, y] = n;
    xs.push(x); ys.push(y);
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

describe('graphics on the fronts of Commodore caps', () => {
  it('has a pair for each letter and for + - £ @ *, and no others', () => {
    expect(Object.keys(PETSCII_FRONTS).sort()).toEqual([...'abcdefghijklmnopqrstuvwxyz*+-@', 'pound'].sort());
  });

  it('puts them on every Commodore keyboard that has those keys', () => {
    for (const keys of [CBM_KEYS, C16_FACE.keys, PLUS4_FACE.keys]) {
      expect(keys.filter((key) => key.graphics).map((key) => key.id).sort()).toEqual(Object.keys(PETSCII_FRONTS).sort());
    }
  });

  // From the PETSCII chart: what C= gives is a bar along one edge, so many
  // eighths thick, or for B C D F V quarters of the cell.
  it.each([
    ['t', [0, 0, 8, 1]], ['y', [0, 0, 8, 2]], ['u', [0, 0, 8, 3]],
    ['i', [0, 4, 8, 8]], ['o', [0, 5, 8, 8]], ['p', [0, 6, 8, 8]], ['@', [0, 7, 8, 8]],
    ['g', [0, 0, 1, 8]], ['h', [0, 0, 2, 8]], ['j', [0, 0, 3, 8]], ['k', [0, 0, 4, 8]],
    ['l', [5, 0, 8, 8]], ['n', [6, 0, 8, 8]], ['m', [7, 0, 8, 8]],
    ['v', [0, 0, 4, 4]], ['c', [4, 0, 8, 4]], ['f', [0, 4, 4, 8]], ['d', [4, 4, 8, 8]],
  ])('C= %s fills the right part of the cell', (id, box) => {
    expect(extent(PETSCII_FRONTS[id][0].fill!)).toEqual(box);
  });
});
