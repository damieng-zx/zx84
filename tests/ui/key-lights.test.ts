import { createRoot } from 'solid-js';
import { afterEach, expect, it, vi } from 'vitest';
import { useKeyLights } from '@/ui/keyboard/key-lights.ts';

afterEach(() => vi.unstubAllGlobals());

it('tracks equal-sized key swaps, disconnection and disposal', () => {
  let frame!: FrameRequestCallback;
  vi.stubGlobal('requestAnimationFrame', (fn: FrameRequestCallback) => { frame = fn; return 123; });
  const cancel = vi.fn();
  vi.stubGlobal('cancelAnimationFrame', cancel);
  const release = vi.fn();
  const keys = [{ id: 'A' }, { id: 'B' }];
  let active: string | null = 'A';
  const { lit, dispose } = createRoot(dispose => ({
    lit: useKeyLights(() => keys, () => active, (key, held) => key.id === held, release),
    dispose,
  }));
  frame(0);
  expect(keys.map(lit)).toEqual([true, false]);
  active = 'B';
  frame(16);
  expect(keys.map(lit)).toEqual([false, true]);
  active = null;
  frame(32);
  expect(keys.map(lit)).toEqual([false, false]);
  dispose();
  expect(cancel).toHaveBeenCalledWith(123);
  expect(release).toHaveBeenCalledOnce();
});
