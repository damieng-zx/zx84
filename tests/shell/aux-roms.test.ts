import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AuxRomRequest } from '@/machines/machine.ts';
import { romManager } from '@/shell/context.ts';
import { applySidewaysRomOverrides, fulfillAuxRoms } from '@/shell/rom.ts';
import { auxRomFailure, setAuxRomFailure } from '@/state/machine-state.ts';
import { dbLoad, dbSave } from '@/store/persistence.ts';

vi.mock('@/store/persistence.ts', async importOriginal => ({
  ...await importOriginal<typeof import('@/store/persistence.ts')>(),
  dbLoad: vi.fn(),
  dbSave: vi.fn(),
}));

function rom(name: string, apply: AuxRomRequest['apply'], awaitLoad = true): AuxRomRequest {
  return {
    cacheKey: name, source: name, fetchingMsg: name, loadedMsg: () => name,
    failId: name, failMsg: 'Missing ' + name, expectedBytes: 1, apply, awaitLoad,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(dbLoad).mockResolvedValue(null);
  vi.mocked(dbSave).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  setAuxRomFailure('bad', '');
});

it('overlaps required downloads, installs in order, and lets reset precede background completion', async () => {
  const events: string[] = [];
  const fetchImage = vi.fn((delay: number, byte: number) =>
    new Promise(resolve => setTimeout(() => resolve(new Response(Uint8Array.of(byte))), delay)));
  vi.stubGlobal('fetch', (url: string) => {
    if (url.endsWith('/slow')) return fetchImage(30, 1);
    if (url.endsWith('/fast')) return fetchImage(10, 2);
    return fetchImage(80, 3);
  });
  const install = (bytes: Uint8Array) => events.push('install ' + bytes[0]);
  const ready = fulfillAuxRoms([
    rom('slow', install), rom('fast', install), rom('background', install, false),
  ]).then(() => events.push('reset'));
  await vi.advanceTimersByTimeAsync(10);
  expect(fetchImage).toHaveBeenCalledTimes(3);
  expect(events).toEqual([]);
  await vi.advanceTimersByTimeAsync(20);
  expect(events).toEqual(['install 1', 'install 2', 'reset']);
  await ready;
  await vi.advanceTimersByTimeAsync(50);
  expect(events.at(-1)).toBe('install 3');
});

it('stops installing cached bytes when the first callback switches machines', async () => {
  vi.mocked(dbLoad).mockResolvedValue(Uint8Array.of(1));
  let current = true;
  const second = vi.fn();
  await fulfillAuxRoms([rom('one', () => { current = false; }), rom('two', second)], () => current);
  expect(second).not.toHaveBeenCalled();
});

it('rejects a malformed image without dropping another chip or caching the bad response', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.mocked(dbLoad).mockResolvedValueOnce(new Uint8Array(2)).mockResolvedValueOnce(Uint8Array.of(7));
  vi.stubGlobal('fetch', async () => new Response(Uint8Array.of(1, 2)));
  const bad = vi.fn(), good = vi.fn();
  await fulfillAuxRoms([rom('bad', bad), rom('good', good)]);
  expect(bad).not.toHaveBeenCalled();
  expect(dbSave).not.toHaveBeenCalled();
  expect(auxRomFailure('bad')).toBe('Missing bad');
  expect(good).toHaveBeenCalledWith(Uint8Array.of(7));
});

it('starts all sideways reads together and keeps empty sockets in place', async () => {
  const restore = vi.spyOn(romManager, 'restoreSidewaysRom').mockImplementation(async (_, index) =>
    index === 6 ? null : { data: Uint8Array.of(index), label: 'custom', isCustom: true });
  const installSidewaysRom = vi.fn();
  const sidewaysSlots = [{ index: 6 }, { index: 2 }];
  const ready = applySidewaysRomOverrides({ services: { roms: { sidewaysSlots, installSidewaysRom } } });
  expect(restore).toHaveBeenCalledTimes(2);
  await ready;
  expect(installSidewaysRom.mock.calls).toEqual([[2, Uint8Array.of(2)]]);
});
