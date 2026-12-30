/**
 * A default cartridge the user can turn off (`RomService.bootCartridge`, the
 * TI-99/4A's Extended BASIC): when the shell fetches it and fits it, and that a disk
 * loaded to run waits for it.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as string[]);
const kept = vi.hoisted(() => ({ cartridge: null as { data: Uint8Array; name: string } | null }));

vi.mock('@/shell/lifecycle.ts', () => ({
  unpause: () => {}, switchModel: async () => {},
  autoBootLoad: (how: string) => { calls.push(`boot ${how}`); },
}));
vi.mock('@/store/persistence.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/store/persistence.ts')>()),
  persistLastFile: () => {}, persistDisk: () => {}, persistCartridge: async () => {},
  restoreCartridge: async () => kept.cartridge, clearCartridge: () => { kept.cartridge = null; },
}));

import { romManager, setMachine, setRomData } from '@/shell/context.ts';
import { applyBootCartridge, ejectCartridge, loadFile } from '@/shell/media.ts';
import { cartridgeName, defaultCartridgeName, setCartridgeName, setCurrentModel, statusText } from '@/state/machine-state.ts';
import { ti99Descriptor } from '@/machines/ti99/descriptor.ts';
import type { Machine } from '@/machines/machine.ts';

const REQUEST = { label: 'Extended BASIC', source: 'x', unpack: async (d: Uint8Array) => d };
let wanted = true;
let arrive: (data: Uint8Array | null) => void;
const DATA = new Uint8Array([7]);
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A machine whose disk boots at once, or only without the cartridge named. */
function fit(name = ''): void {
  let inside = name, isDefault = false;
  const cartridge = {
    get name() { return inside; },
    get defaultName() { return isDefault ? 'Extended BASIC' : ''; },
    insert: (_d: Uint8Array, as: string) => { inside = as; isDefault = as === ''; calls.push(`insert "${as}"`); },
    eject: () => { inside = ''; isDefault = false; calls.push('eject'); },
  };
  setMachine({
    kind: 'ti99', model: 'ti99-4a', descriptor: ti99Descriptor('ti99-4a'), start: () => {}, armBootTrap: () => {},
    services: {
      roms: { cartridge, get bootCartridge() { return wanted ? REQUEST : null; } },
      disks: { drives: [], image: () => null },
      media: { accepts: () => [], mount: async () => ({ ok: true, target: 'a', message: 'loaded', ...(name ? { bootsWithDefaultCartridge: true } : { bootOnOpen: true }) }) },
    },
  } as unknown as Machine);
  setCartridgeName(name);
}

beforeEach(() => {
  calls.length = 0;
  kept.cartridge = null;
  wanted = true;
  setCurrentModel('ti99-4a');
  setRomData(new Uint8Array([1]));
  vi.spyOn(romManager, 'fetchBootCartridge').mockReset().mockImplementation(() => new Promise((resolve) => { arrive = resolve; }));
  fit();
});

describe('the default cartridge', () => {
  it('goes in an empty slot, fetched once however often it is asked for', async () => {
    const both = [applyBootCartridge(), applyBootCartridge()];
    await settle();
    arrive(DATA);
    expect(await Promise.all(both)).toEqual([true, true]);
    expect([calls, cartridgeName(), defaultCartridgeName()]).toEqual([['insert ""'], '', 'Extended BASIC']);
    expect(await applyBootCartridge()).toBe(true);
    expect(calls).toEqual(['insert ""']);
  });

  it('stays out when it is turned off, also while it is on its way', async () => {
    const done = applyBootCartridge();
    await settle();
    wanted = false;
    arrive(DATA);
    expect([await done, await applyBootCartridge(), calls]).toEqual([false, false, []]);
    expect(romManager.fetchBootCartridge).toHaveBeenCalledTimes(1);
  });

  it('gives way to the user\'s own, kept from before', async () => {
    kept.cartridge = { data: DATA, name: 'Parsec' };
    await applyBootCartridge();
    expect([calls, romManager.fetchBootCartridge]).toEqual([['insert "Parsec"'], expect.anything()]);
    expect(romManager.fetchBootCartridge).not.toHaveBeenCalled();
  });

  it('says when it could not be had', async () => {
    const done = applyBootCartridge();
    await settle();
    arrive(null);
    expect(await done).toBe(false);
    expect(statusText()).toBe('Extended BASIC could not be downloaded');
  });

  it('comes back when the user takes theirs out', async () => {
    fit('Parsec');
    ejectCartridge();
    await settle();
    arrive(DATA);
    await settle();
    expect([calls, defaultCartridgeName()]).toEqual([['eject', 'insert ""'], 'Extended BASIC']);
  });
});

describe('a disk loaded to run', () => {
  it('waits for the cartridge, and then boots', async () => {
    const done = loadFile(DATA, 'game.dsk', undefined, { autoBoot: true });
    await settle();
    expect(calls).toEqual([]);
    arrive(DATA);
    await done;
    expect(calls).toEqual(['insert ""', 'boot disk']);
  });
  it('is only put in the drive when the cartridge cannot be had', async () => {
    const done = loadFile(DATA, 'game.dsk', undefined, { autoBoot: true });
    await settle();
    arrive(null);
    await done;
    expect(calls).toEqual([]);
  });
  it('from the library, takes the user\'s cartridge out first and forgets it', async () => {
    kept.cartridge = { data: DATA, name: 'Parsec' };
    fit('Parsec');
    const done = loadFile(DATA, 'game.dsk', undefined, { autoBoot: true, swapCartridge: true });
    await settle();
    arrive(DATA);
    await done;
    expect([calls, kept.cartridge, cartridgeName(), defaultCartridgeName()])
      .toEqual([['eject', 'insert ""', 'boot disk'], null, '', 'Extended BASIC']);
  });
  it('from anywhere else, leaves the user\'s cartridge in', async () => {
    fit('Parsec');
    await loadFile(DATA, 'game.dsk', undefined, { autoBoot: true });
    expect([calls, cartridgeName()]).toEqual([[], 'Parsec']);
  });
  it('is only put in the drive from the Drives pane', async () => {
    await loadFile(DATA, 'game.dsk', 0);
    expect(calls).toEqual([]);
  });
});
