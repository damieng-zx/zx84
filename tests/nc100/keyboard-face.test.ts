/**
 * The on-screen NC100 keyboard: its 64 caps, where they sit, and the latching
 * that lets one pointer press two keys. What each cap types is checked by
 * pressing it on the real firmware, where its ROM is in the cache.
 */

import { existsSync, readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, it, expect } from 'vitest';
import { createRoot } from 'solid-js';
import { setMachine } from '@/shell/context.ts';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { NC100_KEYS, type Nc100Cell } from '@/machines/nc100/nc100-keyboard.ts';
import { NC100_KEY_ROWS_DRAWN, type Nc100KeyId } from '@/machines/nc100/ui/keyboard/layout.ts';
import { NC100_PANEL, NC100_POWER, NC100_SCENE, NC100_SPEAKER, placeNc100Keys } from '@/machines/nc100/ui/keyboard/scene-geometry.ts';
import { useNc100Keyboard } from '@/machines/nc100/ui/keyboard/keyboard-common.tsx';

const placed = placeNc100Keys();
const keys = placed.map(p => p.key);
const find = (id: Nc100KeyId) => keys.find(k => k.id === id)!;

describe('NC100 keyboard face', () => {
  it('has a cap for each of the 64 keys, on 64 different cells', () => {
    expect(keys).toHaveLength(64);
    expect(new Set(keys.map(k => k.cell.join())).size).toBe(64);
    // Ten bytes of eight; the firmware's scan table leaves sixteen unused.
    for (const k of keys) expect(k.cell[0] < 10 && k.cell[1] < 8, String(k.id)).toBe(true);
  });

  it('keeps every row the same length and everything inside the case', () => {
    for (const row of NC100_KEY_ROWS_DRAWN) {
      const boxes = placed.filter(p => row.includes(p.key)).map(p => p.box);
      expect(boxes[0].x).toBe(16);
      const last = boxes[boxes.length - 1];
      // Row 3 ends where Return's foot begins.
      expect(last.x + last.width).toBe(row === NC100_KEY_ROWS_DRAWN[2] ? 564 : 614);
    }
    for (const box of [...placed.map(p => p.box), NC100_PANEL, NC100_SPEAKER, NC100_POWER]) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(NC100_SCENE.width);
      expect(box.y + box.height).toBeLessThanOrEqual(NC100_SCENE.height);
    }
  });

  it('overlaps no two caps, but for the corner cut out of Return', () => {
    const boxes = placed.filter(p => !p.hitClip);
    for (const a of boxes) {
      for (const b of boxes) {
        if (a === b) continue;
        const apart = a.box.x + a.box.width <= b.box.x || b.box.x + b.box.width <= a.box.x
          || a.box.y + a.box.height <= b.box.y || b.box.y + b.box.height <= a.box.y;
        expect(apart, `${a.key.id} and ${b.key.id}`).toBe(true);
      }
    }
    expect(placed.filter(p => p.hitClip).map(p => p.key.id)).toEqual(['Return']);
  });
});

describe('NC100 on-screen keyboard', () => {
  beforeAll(() => {
    (globalThis as any).requestAnimationFrame = () => 0;
    (globalThis as any).cancelAnimationFrame = () => {};
  });
  afterEach(() => { setMachine(null); });

  function open() {
    const m = new Nc100Machine('nc100');
    setMachine(m);
    let pane!: ReturnType<typeof useNc100Keyboard>;
    const dispose = createRoot((d) => { pane = useNc100Keyboard(); return d; });
    /** A pass over the key bytes, as the firmware makes it, and the next scan. */
    const scan = () => {
      for (let i = 0; i < 10; i++) m.cpu.portIn(0xb0 + i);
      m.keyboard.scan();
    };
    const down = ([row, bit]: Nc100Cell) => (m.keyboard.read(row) & (1 << bit)) !== 0;
    return { pane, dispose, scan, down };
  }

  it('holds Function until the next key has been pressed and let go', () => {
    const { pane, dispose, scan, down } = open();
    pane.onDown(find('Function')); pane.onUp(find('Function'));
    scan();
    expect(down(NC100_KEYS.Function)).toBe(true);
    pane.onDown(find('Left'));
    scan();
    expect(down(NC100_KEYS.Function) && down(NC100_KEYS.Left)).toBe(true);
    pane.onUp(find('Left'));
    expect(down(NC100_KEYS.Function) || down(NC100_KEYS.Left)).toBe(false);
    dispose();
  });

  it('lets a latched key go on a second press', () => {
    const { pane, dispose, scan, down } = open();
    pane.onDown(find('ShiftLeft')); pane.onUp(find('ShiftLeft'));
    scan();
    pane.onDown(find('ShiftLeft')); pane.onUp(find('ShiftLeft'));
    expect(down(NC100_KEYS.ShiftLeft)).toBe(false);
    dispose();
  });

  it('lets a latched key go when the pane closes', () => {
    const { pane, dispose, scan, down } = open();
    pane.onDown(find('Symbol'));
    scan();
    dispose();
    expect(down(NC100_KEYS.Symbol)).toBe(false);
  });
});

const ROM = 'mcp/.cache/nc100/nc100.rom';

describe.skipIf(!existsSync(ROM))('NC100 caps on the A2 firmware', () => {
  it('type what is printed on them', () => {
    const m = new Nc100Machine('nc100');
    m.loadROM(new Uint8Array(readFileSync(ROM)));
    m.clearBatteryRam();
    const run = (frames: number) => { for (let i = 0; i < frames; i++) m.tick(); };
    const tap = (settle: number, ...ids: Nc100KeyId[]) => {
      for (const id of ids) { m.keyboard.setCell(find(id).cell, true); run(3); }
      for (const id of ids) m.keyboard.setCell(find(id).cell, false);
      run(settle);
    };
    run(150);
    tap(20, 'Stop'); tap(20, 'Stop');
    tap(60, 'Function', 'N');                          // a new document
    tap(3, 'A'); tap(80, 'Return');

    const printing = keys.filter(k => !k.word && k.legends.length > 0);
    expect(printing).toHaveLength(47);
    for (const k of printing) tap(3, k.id);
    tap(3, 'Return');
    for (const k of printing) tap(3, 'ShiftLeft', k.id);
    run(20);
    const lines = m.ocrScreenForMcp().split('\n');
    const plain = printing.map(k => k.legends[k.legends.length - 1]);
    expect(lines[1]).toBe(plain.map(c => c.toLowerCase()).join(''));
    // The broken bar on the cap is a solid one on the screen.
    expect(lines[2]).toBe(printing.map(k => k.legends[0]).join('').replace('¦', '|'));
  }, 20_000);
});
