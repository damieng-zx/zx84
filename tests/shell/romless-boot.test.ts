/**
 * Starting a machine that has no ROM on its board, through the shell's own build
 * path: from its start-up cartridge, from an add-on that has taken the cartridge
 * slot, and back from a page refresh.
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

import { machine, romManager, setCanvasEl, setRomData } from '@/shell/context.ts';
import { createMachine, destroy, resetMachine, saveRefreshState } from '@/shell/lifecycle.ts';
import { BaseMachine } from '@/machines/base-machine.ts';
import type { Sg1000Machine } from '@/machines/sg1000/sg1000-machine.ts';
import { setCurrentModel } from '@/state/machine-state.ts';
import { setSc3000Sf7000 } from '@/store/settings.ts';

const store = new Map<string, string>();
const sega = (): Sg1000Machine => machine as unknown as Sg1000Machine;
/** LD A,n : LD (C000),A : JR $ */
const program = (n: number, size: number): Uint8Array => {
  const image = new Uint8Array(size);
  image.set([0x3E, n, 0x32, 0x00, 0xC0, 0x18, 0xFE]);
  return image;
};

let started: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  });
  vi.stubGlobal('fetch', async (url: string) => {
    if (!String(url).includes('sf7000.rom')) throw new Error('offline');
    return new Response(program(0x77, 0x2000).buffer as ArrayBuffer);
  });
  // No frame loop: each test runs the frames it wants.
  started = vi.spyOn(BaseMachine.prototype, 'start').mockImplementation(async () => {});
  vi.spyOn(romManager, 'fetchBootCartridge').mockImplementation(async () => program(0x33, 0x8000));
  setCanvasEl({} as HTMLCanvasElement);
  setCurrentModel('sc3000-pal');
  setRomData(new Uint8Array(0));
});

afterEach(() => {
  destroy();
  setSc3000Sf7000(false);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a machine with no ROM of its own', () => {
  it('starts from its start-up cartridge', async () => {
    await createMachine();
    expect(started).toHaveBeenCalled();
    sega().tick();
    expect(sega().memory.readByte(0xC000)).toBe(0x33);
    started.mockClear();
    resetMachine();
    expect(started).toHaveBeenCalled();
  });

  it('starts from an add-on in the slot, and asks for no cartridge', async () => {
    setSc3000Sf7000(true);
    await createMachine();
    expect(sega().sf7000.fitted).toBe(true);
    expect(started).toHaveBeenCalled();
    expect(romManager.fetchBootCartridge).not.toHaveBeenCalled();
    sega().tick();
    expect(sega().memory.readByte(0xC000)).toBe(0x77);
  });

  it.each([false, true])('carries on after a refresh (SF-7000 fitted: %s)', async fitted => {
    setSc3000Sf7000(fitted);
    await createMachine();
    sega().tick();
    sega().memory.writeByte(0xC123, 0xA5);
    saveRefreshState();
    destroy();
    expect(await createMachine()).toBe(true);
    expect(sega().memory.readByte(0xC123)).toBe(0xA5);
    expect(sega().cpu.pc).toBe(0x0005);
  });

  it('leaves a PCW alone, which starts from its disk', async () => {
    setCurrentModel('pcw8256');
    await createMachine();
    saveRefreshState();
    destroy();
    started.mockClear();
    expect(await createMachine()).toBe(false);
    expect(started).not.toHaveBeenCalled();
  });
});
