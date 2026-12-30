/**
 * Losing the window's focus while a machine is being built. The Pause button has
 * to say what the machine is doing, and the machine has to go on when focus
 * comes back.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/store/persistence.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/store/persistence.ts')>()),
  dbLoad: async () => null, dbSave: async () => {},
  restoreCartridge: async () => null, restoreTape: async () => null, restoreDisk: async () => null,
  clearLastFile: () => {},
}));

// The picture is not what is tested: any call on the renderer does nothing.
vi.mock('@/display/canvas-renderer.ts', () => ({
  CanvasRenderer: class {
    constructor() { return new Proxy(this, { get: (_t, key) => (key === 'then' ? undefined : () => {}) }); }
  },
}));

import { machine, setCanvasEl, setRomData } from '@/shell/context.ts';
import { createMachine, destroy, syncFocusPause } from '@/shell/lifecycle.ts';
import { BaseMachine } from '@/machines/base-machine.ts';
import { emulationPaused, setCurrentModel } from '@/state/machine-state.ts';

let focused: boolean;
const setFocus = (on: boolean): void => { focused = on; syncFocusPause(); };
const running = (): boolean => (machine as unknown as { running: boolean }).running;

beforeEach(() => {
  focused = true;
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('document', { visibilityState: 'visible', hasFocus: () => focused });
  setCanvasEl({} as HTMLCanvasElement);
  setCurrentModel('hx-10');
  setRomData(new Uint8Array(0x8000));
});

afterEach(() => {
  destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Build a machine, running `during` just before or just after it is started. */
async function build(when: 'before' | 'after', during: () => void): Promise<void> {
  const start = BaseMachine.prototype.start;
  let first = true;
  vi.spyOn(BaseMachine.prototype, 'start').mockImplementation(async function (this: BaseMachine) {
    const now = first;
    first = false;
    if (now && when === 'before') during();
    const started = start.call(this);
    if (now && when === 'after') during();
    await started;
  });
  await createMachine();
}

describe('focus lost while a machine is being built', () => {
  it.each(['before', 'after'] as const)('leaves it paused, and says so (lost just %s the start)', async when => {
    await build(when, () => setFocus(false));
    expect(running()).toBe(false);
    expect(emulationPaused()).toBe(true);
    setFocus(true);
    await Promise.resolve();
    expect(running()).toBe(true);
    expect(emulationPaused()).toBe(false);
  });

  it('leaves it running when focus is back before the end', async () => {
    await build('after', () => { setFocus(false); setFocus(true); });
    expect(running()).toBe(true);
    expect(emulationPaused()).toBe(false);
  });

  it('starts it in a window that never had focus', async () => {
    focused = false;
    await createMachine();
    expect(running()).toBe(true);
    expect(emulationPaused()).toBe(false);
  });
});
