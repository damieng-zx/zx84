/**
 * The BBC Micro's and the Electron's on-screen keyboards on their machines'
 * matrices: a click reaches the matrix, a key held on the host lights its cap,
 * and closing the pane lets go of what the pointer was holding.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'solid-js';
import { setMachine } from '@/shell/context.ts';
import type { Machine } from '@/machines/machine.ts';
import { BbcKeyboard } from '@/machines/bbc/bbc-keyboard.ts';
import { ElectronKeyboard } from '@/machines/electron/electron-keyboard.ts';
import { useBbcKeyboard } from '@/machines/bbc/ui/keyboard/keyboard-common.tsx';
import { useElectronKeyboard } from '@/machines/electron/ui/keyboard/keyboard-common.tsx';
import { BBC_KEYPAD_KEYS, BBC_KEYS } from '@/machines/bbc/ui/keyboard/layout.ts';
import { COMPACT_SCENE, placeCompactKeys } from '@/machines/bbc/ui/keyboard/compact-geometry.ts';
import { MASTER_SCENE, placeMasterKeys } from '@/machines/bbc/ui/keyboard/master-geometry.ts';
import { ELECTRON_KEYS } from '@/machines/electron/ui/keyboard/layout.ts';

let frames: Array<() => void> = [];
const frame = (): void => { for (const run of frames.splice(0)) run(); };

beforeEach(() => {
  frames = [];
  (globalThis as any).requestAnimationFrame = (run: () => void) => frames.push(run);
  (globalThis as any).cancelAnimationFrame = () => {};
});
afterEach(() => { setMachine(null); });

/** Open a pane, let its first frame run, and hand back what closes it. */
async function open<T>(use: () => T): Promise<{ pane: T; close: () => void }> {
  let pane!: T;
  const close = createRoot((dispose) => { pane = use(); return dispose; });
  await Promise.resolve();
  frame();
  return { pane, close };
}

const find = <K extends { id: string }>(keys: readonly K[], id: string): K => {
  const key = keys.find((k) => k.id === id);
  if (!key) throw new Error(`no ${id} key`);
  return key;
};

describe.each([
  ['Master 128', placeMasterKeys, MASTER_SCENE, {}],
  ['Master Compact', placeCompactKeys, COMPACT_SCENE, { 0: 'compact-0', at: 'code' }],
] as const)('BBC %s on-screen keyboard', (_name, place, scene, own: Record<string, string>) => {
  it('has every key of the Model B and a keypad of 19, none on top of another', () => {
    const placed = place();
    const ids = placed.map((p) => p.key.id).sort();
    expect(BBC_KEYPAD_KEYS).toHaveLength(19);
    expect(ids).toEqual([...BBC_KEYS, ...BBC_KEYPAD_KEYS].map((k) => own[k.id] ?? k.id).sort());
    for (const { key, box } of placed) {
      expect(box.x >= 0 && box.x + box.width <= scene.width && box.y + box.height <= scene.height, key.id).toBe(true);
      const over = placed.filter((o) => o.key !== key && o.box.x < box.x + box.width && box.x < o.box.x + o.box.width
        && o.box.y < box.y + box.height && box.y < o.box.y + o.box.height);
      expect(over.map((o) => o.key.id), key.id).toEqual([]);
    }
  });

  it('gives each key a cell of its own, but for the two SHIFTs', () => {
    const cells = place().flatMap(({ key }) => (key.cell && key.id !== 'shift-right' ? [key.cell.join()] : []));
    expect(new Set(cells).size).toBe(cells.length);
  });
});

describe('BBC Master Compact caps', () => {
  it('put @ over the 0, and CODE where @ was, on the same two switches', () => {
    const at = (id: string) => placeCompactKeys().find((p) => p.key.id === id)?.key;
    expect([at('compact-0')?.main, at('compact-0')?.shift]).toEqual(['0', '@']);
    expect(at('compact-0')?.cell).toEqual(find(BBC_KEYS, '0').cell);
    expect(at('code')?.cell).toEqual(find(BBC_KEYS, 'at').cell);
  });
});

describe('BBC on-screen keyboard', () => {
  it('clicks reach the matrix with the keyboard interrupt, and let go on close', async () => {
    const keyboard = new BbcKeyboard();
    const keyboardActivity = vi.fn();
    const ic32 = { capsLock: true, shiftLock: false };
    setMachine({ kind: 'bbc', keyboard, keyboardActivity, ic32, serialUlaControl: 0x80 } as unknown as Machine);
    const { pane, close } = await open(useBbcKeyboard);
    const one = find(BBC_KEYS, '1');                     // column 0, row 3

    pane.onDown(one);
    expect(keyboard.isPressed(0, 3)).toBe(true);
    expect(keyboardActivity).toHaveBeenCalledTimes(1);
    frame();
    expect(pane.isDown(one)).toBe(true);
    expect([pane.ledOn('caps'), pane.ledOn('shift'), pane.ledOn('motor')]).toEqual([true, false, true]);
    pane.onUp(one);
    frame();
    expect(keyboard.anyPressed()).toBe(false);
    expect(pane.isDown(one)).toBe(false);

    keyboard.setCell(0, 7, true);                        // ESCAPE held on the host
    frame();
    expect(pane.isDown(find(BBC_KEYS, 'escape'))).toBe(true);
    keyboard.setCell(0, 7, false);

    pane.onDown(find(BBC_KEYS, 'break'));                // not in the matrix
    expect(keyboard.anyPressed()).toBe(false);
    pane.onDown(one);
    close();
    expect(keyboard.anyPressed()).toBe(false);
  });
});

describe('Electron on-screen keyboard', () => {
  it('clicks reach the matrix, host keys light their caps, and closing lets go', async () => {
    const keyboard = new ElectronKeyboard();
    setMachine({ kind: 'electron', keyboard, ula: { capsLock: true } } as unknown as Machine);
    const { pane, close } = await open(useElectronKeyboard);
    const shift = find(ELECTRON_KEYS, 'shift-left');     // column 13, row 3

    expect(pane.capsLockOn()).toBe(true);
    pane.onDown(shift);
    expect(keyboard.isPressed(13, 3)).toBe(true);
    frame();
    expect(pane.isDown(shift)).toBe(true);
    pane.onUp(shift);
    frame();
    expect(pane.isDown(shift)).toBe(false);

    keyboard.handleEvent({ code: 'Digit1', key: '1', shift: false, ctrl: false, alt: false }, true);
    frame();
    expect(pane.isDown(find(ELECTRON_KEYS, '1'))).toBe(true);
    keyboard.reset();

    pane.onDown(shift);
    close();
    expect(keyboard.anyPressed()).toBe(false);
  });
});
