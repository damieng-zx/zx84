/**
 * The Commodore 16's and Plus/4's on-screen keyboards, against photographs of the
 * machines, and what their keys do, against the KERNAL's own decode tables.
 */

import { describe, expect, it } from 'vitest';
import type { HostKeyEvent } from '@/machines/machine.ts';
import { PLUS4_MATRIX, Plus4Keyboard } from '@/machines/plus4/keyboard.ts';
import { C16_FACE, PLUS4_FACE } from '@/machines/plus4/ui/keyboard/layout.ts';
import type { CbmFace } from '@/machines/shared/ui/cbm-keyboard/layout.ts';
import { CbmOnScreenKeys } from '@/machines/shared/ui/cbm-keyboard/pad.ts';

// The 64 bytes at $E026 (plain) and $E067 (SHIFT) of the KERNAL, as PETSCII, line
// by line of PIO 2 and bit by bit of the TED's register; 01 is SHIFT itself.
const PLAIN = `14 0D 5C 8C 85 89 86 40 33 57 41 34 5A 53 45 01 35 52 44 36 43 46 54 58
  37 59 47 38 42 48 55 56 39 49 4A 30 4D 4B 4F 4E 11 50 4C 91 2E 3A 2D 2C
  9D 2A 3B 1D 1B 3D 2B 2F 31 13 04 32 20 02 51 03`.trim().split(/\s+/);
const SHIFTED = `94 8D A9 88 8A 87 8B BA 23 D7 C1 24 DA D3 C5 01 25 D2 C4 26 C3 C6 D4 D8
  27 D9 C7 28 C2 C8 D5 D6 29 C9 CA 5E CD CB CF CE 11 D0 CC 91 3E 5B DD 3C
  9D C0 5D 1D 1B 5F DB 3F 21 93 04 22 A0 02 D1 83`.trim().split(/\s+/);

/** The code the KERNAL would read off the keys that are down. */
function decode(keyboard: Plus4Keyboard): string {
  let shift = false;
  const codes: number[] = [];
  for (let line = 0; line < 8; line++) {
    const read = keyboard.columnsForSelectedLines(0xFF & ~(1 << line));
    for (let bit = 0; bit < 8; bit++) {
      if ((read >> bit) & 1) continue;
      if (PLAIN[line * 8 + bit] === '01') shift = true; else codes.push(line * 8 + bit);
    }
  }
  return codes.map((at) => (shift ? SHIFTED : PLAIN)[at]).join(' ');
}

const FACES: readonly [string, CbmFace, number[]][] = [
  // Keys from top to bottom of the photo; the 16's function keys stand beside its rows.
  ['Commodore 16', C16_FACE, [17, 16, 16, 16, 1]],
  ['Plus/4', PLUS4_FACE, [4, 16, 15, 14, 13, 1]],
];

describe.each(FACES)('%s keyboard', (_name, face, rows) => {
  it('has the photographed number of keys in each row', () => {
    const counts = new Map<number, number>();
    for (const key of face.keys) {
      if (!key.clip) counts.set(key.box.y, (counts.get(key.box.y) ?? 0) + 1);
    }
    expect([...counts].sort((a, b) => a[0] - b[0]).map(([, n]) => n)).toEqual(rows);
  });

  it('reaches every key in the matrix, and only those', () => {
    const names = face.keys.filter((key) => key.action !== 'shift-lock').map((key) => key.name);
    expect(new Set(names)).toEqual(new Set(PLUS4_MATRIX.flat()));
  });

  it('has only SHIFT and CONTROL twice', () => {
    const seen = new Set<string>();
    const twice = face.keys.flatMap(({ name }) => {
      if (!name) return [];
      if (seen.has(name)) return [name];
      seen.add(name);
      return [];
    });
    expect(twice.sort()).toEqual(face === PLUS4_FACE ? ['ctrl', 'lshift'] : ['lshift']);
    expect(new Set(face.keys.map((key) => key.id)).size).toBe(face.keys.length);
  });

  it('keeps every key on the case and clear of the others', () => {
    for (const [i, { id, box: a, clip }] of face.keys.entries()) {
      expect(a.x >= 0 && a.y >= 0 && a.x + a.width <= face.scene.width
        && a.y + a.height <= face.scene.height, id).toBe(true);
      for (const { id: other, box: b, clip: otherClip } of face.keys.slice(i + 1)) {
        if (clip && otherClip) continue;   // the arrows nest, outline to outline
        const apart = a.x + a.width <= b.x || b.x + b.width <= a.x
          || a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(apart, `${id} / ${other}`).toBe(true);
      }
    }
  });

  it.each([
    ['esc', '1B'], ['f1', '85'], ['f2', '89'], ['f3', '86'], ['help', '8C'],
    ['up', '91'], ['down', '11'], ['left', '9D'], ['right', '1D'], ['home', '13'], ['0', '30'],
  ])('%s types $%s', (id, code) => {
    const keyboard = new Plus4Keyboard();
    new CbmOnScreenKeys(keyboard).press(face.keys.find((key) => key.id === id)!);
    expect(decode(keyboard)).toBe(code);
  });

  it('lets either SHIFT reach the second half of the next key', () => {
    for (const shift of ['lshift', 'rshift']) {
      const keyboard = new Plus4Keyboard();
      const pad = new CbmOnScreenKeys(keyboard);
      pad.press(face.keys.find((key) => key.id === shift)!);
      pad.press(face.keys.find((key) => key.id === 'help')!);
      expect(decode(keyboard), shift).toBe('88');
    }
  });

  it('can say whether each of its keys is down', () => {
    const pad = new CbmOnScreenKeys(new Plus4Keyboard());
    expect(face.keys.filter((key) => pad.lit(key))).toEqual([]);
  });
});

describe('host keys on the Plus/4', () => {
  const event = (code: string, key = code): HostKeyEvent => ({ code, key } as HostKeyEvent);

  it.each([
    ['F1', '85'], ['F2', '89'], ['F3', '86'], ['F4', '8A'], ['F5', '87'], ['F6', '8B'], ['F7', '88'],
    ['F9', '8C'],
  ])('%s types $%s', (code, petscii) => {
    const keyboard = new Plus4Keyboard();
    expect(keyboard.handleEvent(event(code), true)).toBe(true);
    expect(decode(keyboard)).toBe(petscii);
    keyboard.handleEvent(event(code), false);
    expect(decode(keyboard)).toBe('');
  });

  it('types ^ as the up-arrow on 0, not as cursor up', () => {
    const keyboard = new Plus4Keyboard();
    keyboard.handleEvent(event('Digit6', '^'), true);
    expect(decode(keyboard)).toBe('5E');
  });
});
