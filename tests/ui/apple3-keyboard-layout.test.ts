/** The Apple III's keyboards against photographs of them, which show 74 keys
 *  (61 and a pad of 13) on the original and 75 on the Plus. */
import { describe, expect, it } from 'vitest';
import { APPLE3_KEYS } from '@/machines/apple3/apple3-keyboard.ts';
import { APPLE3_CAPS, APPLE3_PLUS_CAPS, APPLE3_SCENE } from '@/machines/apple3/ui/keyboard/layout.ts';

const MODIFIERS = ['ShiftLeft', 'ShiftRight', 'ControlLeft', 'AltLeft', 'AltRight', 'CapsLock'];

describe.each([['Apple III', APPLE3_CAPS, 74], ['Apple III Plus', APPLE3_PLUS_CAPS, 75]] as const)('%s keyboard', (_, caps, count) => {
  const keys = caps.filter(k => k.region !== 'reset');

  it('has each key once, and each is one the encoder knows', () => {
    expect(keys.length).toBe(count);
    expect(new Set(keys.map(k => k.code)).size).toBe(count);
    expect(keys.filter(k => !(k.code in APPLE3_KEYS) && !MODIFIERS.includes(k.code))).toEqual([]);
  });

  it('has a flush right edge to its main block, and no cap over another', () => {
    const pad = Math.min(...keys.filter(k => k.code.startsWith('Numpad')).map(k => k.box.x));
    const right = [12, 52, 92, 132, 172].map(y =>
      Math.max(...keys.filter(k => k.box.y === y && k.box.x < pad).map(k => k.box.x + k.box.width)));
    expect(right).toEqual([588, 588, 588, 588, 588]);
    for (const a of keys) {
      for (const b of keys) {
        if (a !== b && a.box.y === b.box.y && a.box.x < b.box.x) expect(a.box.x + a.box.width).toBeLessThanOrEqual(b.box.x - 2);
      }
    }
    expect(Math.max(...keys.map(k => k.box.x + k.box.width))).toBe(APPLE3_SCENE.width - 10);
  });
});

describe('what tells the two apart', () => {
  const at = (caps: typeof APPLE3_CAPS, code: string) => caps.find(k => k.code === code)?.box;

  it('puts the up arrow beside the right SHIFT on the original only', () => {
    expect(at(APPLE3_CAPS, 'ArrowUp')!.y).toBe(at(APPLE3_CAPS, 'ShiftRight')!.y);
    expect(at(APPLE3_PLUS_CAPS, 'ArrowUp')!.y).toBe(at(APPLE3_PLUS_CAPS, 'ArrowLeft')!.y);
  });

  it('gives DELETE to the Plus only', () => {
    expect([at(APPLE3_CAPS, 'Delete') !== undefined, at(APPLE3_PLUS_CAPS, 'Delete') !== undefined]).toEqual([false, true]);
  });
});
