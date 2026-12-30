/**
 * The on-screen keyboard's caps (ui/keyboard/layout.ts) against the matrix, and
 * what its latching keys do.
 *
 * Every legend must press the cell that types it in OSBORNE_CHAR_KEYS, the table
 * the host keyboard uses, which was checked against the ROM. The Service Manual's
 * figure 6-1 has 69 keys: 57 and a pad of 12.
 */

import { createRoot } from 'solid-js';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { OSBORNE_CHAR_KEYS, OsborneKeyboard } from '@/machines/osborne/keyboard.ts';
import { useOsborneKeyboard } from '@/machines/osborne/ui/keyboard/keyboard-common.tsx';
import { keyBox, OSBORNE_KEYS, OSBORNE_SCENE, type OsborneKeyDef } from '@/machines/osborne/ui/keyboard/layout.ts';
import type { Machine } from '@/machines/machine.ts';
import { setMachine } from '@/shell/context.ts';

const NAMED: Record<string, readonly [number, number]> = {
  ESC: [0, 0], TAB: [0, 1], CTRL: [0, 2], SHIFT: [0, 4], RETURN: [0, 5], ENTER: [0, 5], 'CAPS LOCK': [7, 3],
};
const key = (id: string): OsborneKeyDef => OSBORNE_KEYS.find(k => k.id === id)!;

describe('the Osborne 1 keyboard face', () => {
  it('has the 57 main keys and the 12 of the pad, each once', () => {
    expect(OSBORNE_KEYS).toHaveLength(69);
    expect(new Set(OSBORNE_KEYS.map(k => k.id)).size).toBe(69);
    expect(OSBORNE_KEYS.filter(k => k.x > 16)).toHaveLength(12);
  });

  it('presses the cell of every legend, and SHIFT with it types the one above', () => {
    for (const k of OSBORNE_KEYS) {
      const legend = k.main.join(' ');
      if (legend === '') continue;
      expect(k.cell, k.id).toEqual(NAMED[legend] ?? OSBORNE_CHAR_KEYS[legend]?.cell);
      if (k.shift && k.shift !== 'BELL') {
        expect(OSBORNE_CHAR_KEYS[k.shift], k.shift).toEqual({ cell: k.cell, shift: true, ctrl: false });
      }
    }
    expect(['up', 'left', 'right', 'down', 'SPACE'].map(id => key(id).cell)).toEqual([[5, 0], [5, 1], [6, 0], [6, 1], [5, 3]]);
  });

  it('puts BELL on G, as CTRL-G rings it', () => {
    expect(OSBORNE_KEYS.filter(k => k.shift === 'BELL').map(k => k.id)).toEqual(['G']);
  });

  it('lays no cap over another and none outside the case', () => {
    const boxes = OSBORNE_KEYS.map(k => ({ id: k.id, ...keyBox(k) }));
    boxes.forEach((a, i) => {
      expect(a.x + a.width, a.id).toBeLessThan(OSBORNE_SCENE.width);
      expect(a.y + a.height, a.id).toBeLessThan(OSBORNE_SCENE.height);
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.width <= b.x + 0.01 || b.x + b.width <= a.x + 0.01
          || a.y + a.height <= b.y || b.y + b.height <= a.y;
        expect(apart, `${a.id} and ${b.id}`).toBe(true);
      }
    });
  });
});

describe('the Osborne 1 on-screen keys', () => {
  beforeAll(() => {
    Object.assign(globalThis, { requestAnimationFrame: () => 0, cancelAnimationFrame: () => {} });
  });
  afterEach(() => { setMachine(null); });

  function pane() {
    const kb = new OsborneKeyboard();
    setMachine({ kind: 'osborne', keyboard: kb } as unknown as Machine);
    const { keys, dispose } = createRoot(d => ({ keys: useOsborneKeyboard(), dispose: d }));
    const push = (id: string): void => { keys.onDown(key(id)); keys.onUp(key(id)); };
    const down = (id: string): boolean => (kb.rows[key(id).cell[0]] & (1 << key(id).cell[1])) !== 0;
    return { keys, push, down, dispose };
  }

  it('holds CTRL until the next key has been pressed', () => {
    const p = pane();
    p.push('CTRL');
    expect(p.down('CTRL')).toBe(true);
    p.keys.onDown(key('C'));
    expect([p.down('CTRL'), p.down('C')]).toEqual([true, true]);
    p.keys.onUp(key('C'));
    expect([p.down('CTRL'), p.down('C')]).toEqual([false, false]);
  });

  it('lets go of one SHIFT with the other', () => {
    const p = pane();
    p.push('SHIFT');
    p.push('right SHIFT');
    expect(p.down('SHIFT')).toBe(false);
  });

  it('latches CAPS LOCK until it is pushed again', () => {
    const p = pane();
    p.push('CAPS LOCK'); p.push('A');
    expect(p.down('CAPS LOCK')).toBe(true);
    p.push('CAPS LOCK');
    expect(p.down('CAPS LOCK')).toBe(false);
  });

  it('lets go of a held SHIFT when the pane closes', () => {
    const p = pane();
    p.push('SHIFT');
    p.dispose();
    expect(p.down('SHIFT')).toBe(false);
  });
});
