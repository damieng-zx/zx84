/**
 * The PET's on-screen keyboards, against photographs of each and, where the
 * ROMs are here, against what the machine types.
 */

import { describe, expect, it } from 'vitest';
import type { PetModel } from '@/machines/pet/models.ts';
import { PET_FACES, petGraphic, type PetFaceName, type PetKeyDef } from '@/machines/pet/ui/keyboard/layout.ts';
import { PetKeyboard } from '@/machines/pet/keyboard.ts';
import { CbmOnScreenKeys } from '@/machines/shared/ui/cbm-keyboard/pad.ts';
import { machine, realRom, runTo, screenText } from './firmware.ts';

const FACES: readonly [PetFaceName, PetModel, boolean, number[]][] = [
  // Keys in each row, counted on the photographs, with the number pad's.
  ['small', 'pet2001', false, [15, 15, 15, 14, 14]],
  ['graphics', 'pet3032', false, [18, 18, 17, 16, 5]],
  ['business', 'pet8032', true, [19, 18, 18, 17, 1]],
];

describe.each(FACES)('the %s keyboard', (name, _model, business, rows) => {
  const { keys } = PET_FACES[name];

  it('has the photographed number of keys in each row', () => {
    const counts = new Map<number, number>();
    for (const key of keys) counts.set(key.box.y, (counts.get(key.box.y) ?? 0) + 1);
    expect([...counts].sort((a, b) => a[0] - b[0]).map(([, n]) => n)).toEqual(rows);
  });

  it('has no two keys in the same place', () => {
    for (const a of keys) for (const b of keys) {
      if (a === b) continue;
      const apart = a.box.x + a.box.width <= b.box.x || b.box.x + b.box.width <= a.box.x
        || a.box.y + a.box.height <= b.box.y || b.box.y + b.box.height <= a.box.y;
      expect(apart, `${a.id} and ${b.id}`).toBe(true);
    }
  });

  it('gives each cap a matrix position of its own', () => {
    const positions = keys.filter((k) => k.action !== 'shift-lock').map((k) => {
      const kb = new PetKeyboard(business);
      new CbmOnScreenKeys(kb).press(k);
      const down = Array.from({ length: 10 }, (_, row) => kb.rowKeys(row) ^ 0xFF);
      expect(down.filter((v) => v !== 0), k.id).toHaveLength(1);
      return down.join();
    });
    // The business keyboard has one left SHIFT and one right.
    expect(new Set(positions).size).toBe(positions.length);
  });
});

describe('the graphics on the caps', () => {
  /** The corners of a graphic that is one filled box. */
  const box = (key: string): number[] => {
    let x = 0, y = 0;
    const xs: number[] = [], ys: number[] = [];
    for (const [, c, body] of petGraphic(key)!.fill!.matchAll(/([MHV])([\d. ]+)/g)) {
      const n = body.trim().split(' ').map(Number);
      if (c === 'H') x = n[0]; else if (c === 'V') y = n[0]; else [x, y] = n;
      xs.push(x); ys.push(y);
    }
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };

  // Read off the photograph of a 4032: which edge, and how thick.
  it.each([
    ['!', [0, 0, 4, 8]], ['"', [0, 4, 8, 8]], ['#', [0, 0, 8, 1]], ['$', [0, 7, 8, 8]], ['%', [0, 0, 1, 8]],
    ['\'', [7, 0, 8, 8]], ['7', [0, 0, 8, 2]], ['8', [0, 0, 8, 3]], ['9', [0, 5, 8, 8]], ['/', [0, 6, 8, 8]],
    ['4', [0, 0, 2, 8]], ['5', [0, 0, 3, 8]], ['6', [5, 0, 8, 8]], ['*', [6, 0, 8, 8]],
    [',', [4, 4, 8, 8]], [';', [0, 4, 4, 8]], ['<', [4, 0, 8, 4]], ['>', [0, 0, 4, 4]],
  ])('%s has its block in the right place', (key, corners) => { expect(box(key)).toEqual(corners); });

  it('is on every key that types a character but ↑, whose front has π', () => {
    for (const name of ['small', 'graphics'] as const) {
      const bare = PET_FACES[name].keys.filter((k) => !k.graphic).map((k) => k.id).sort();
      expect(bare.filter((id) => id !== 'shift-lock')).toEqual(
        ['arrow-up', 'crsr-lr', 'crsr-ud', 'del', 'home', 'lshift', 'return', 'rshift', 'rvs', 'space', 'stop']);
    }
  });
});

describe.each(FACES)('on the real machine the %s keyboard', (name, model) => {
  const rom = realRom(model);
  const caps = PET_FACES[name].keys.filter((k) => k.action === 'key' && !k.word && !k.id.startsWith('crsr'));

  /** What pressing each of `keys` in turn puts on the screen, after a quote. */
  function typed(keys: readonly PetKeyDef[], shift: boolean): string {
    const m = machine(model, rom!);
    expect(runTo(m, /READY\./i, 200)).toBe(true);
    const pad = new CbmOnScreenKeys(m.keyboard);
    const quote = PET_FACES[name].keys.find((k) => k.id === (name === 'business' ? '2' : '"'))!;
    const lock = { ...PET_FACES.graphics.keys.find((k) => k.id === 'shift-lock')! };
    const press = (k: PetKeyDef): void => { pad.press(k); m.runUntil(3); pad.release(k); m.runUntil(3); };
    if (name === 'business') { pad.press(lock); press(quote); pad.press(lock); } else press(quote);
    if (shift) pad.press(lock);
    for (const key of keys) press(key);
    return screenText(m).split('\n').slice(5).join('').slice(1);
  }

  it.skipIf(!rom)('types what is on its caps', () => {
    // The text reader gives the two arrows as the ASCII characters with their codes.
    const plain: Record<string, string> = { 'Ø': '0', '←': '_', '↑': '^' };
    const want = caps.map((k) => plain[k.main] ?? (name === 'business' ? k.main.toLowerCase() : k.main));
    expect(typed(caps, false)).toBe(want.join(''));
  });

  it.skipIf(!rom || name !== 'business')('types the upper legends with SHIFT', () => {
    const two = caps.filter((k) => k.shift);
    expect(typed(two, true)).toBe(two.map((k) => k.shift).join(''));
  });
});
