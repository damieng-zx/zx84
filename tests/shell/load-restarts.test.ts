/**
 * What the shell does when loading a file power-cycled the machine to run it:
 * the machine is set going even if it was paused (and is no longer shown as
 * paused), and a cartridge the mount took out leaves the pane and persistence,
 * so a reload does not bring it back.
 *
 * And what it does when the machine's ROM never arrived: fetch it again before
 * loading, rather than say "booting" over a machine that cannot run.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => [] as string[]);

const retry = vi.hoisted(() => ({ run: () => {} }));

vi.mock('@/shell/lifecycle.ts', () => ({
  unpause: () => { calls.push('unpause'); },
  autoBootLoad: () => {},
  switchModel: async (model: string) => { calls.push(`switch ${model}`); retry.run(); },
}));
vi.mock('@/store/persistence.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/store/persistence.ts')>()),
  persistLastFile: () => {}, persistDisk: () => {}, persistCartridge: async () => {},
  restoreCartridge: async () => null,
  clearCartridge: (kind: string) => { calls.push(`clear ${kind}`); },
}));

import { machine, romManager, setMachine, setRomData } from '@/shell/context.ts';
import { loadFile } from '@/shell/media.ts';
import { cartridgeName, setCartridgeName, setCurrentModel, statusText } from '@/state/machine-state.ts';
import { atariDescriptor } from '@/machines/atari/descriptor.ts';
import type { Machine, MountResult } from '@/machines/machine.ts';

function fit(result: Partial<MountResult>): void {
  setMachine({
    kind: 'atari', model: 'atari800', descriptor: atariDescriptor('atari800'),
    start: () => { calls.push('start'); },
    services: {
      roms: { cartridge: { name: '', insert: (_d: Uint8Array, name: string) => { calls.push(`insert "${name}"`); } } },
      disks: { drives: [], image: () => null },
      media: { accepts: () => [], mount: async () => { calls.push('mount'); return { ok: true, target: 'a', message: 'loaded', ...result }; } },
    },
  } as unknown as Machine);
  setCartridgeName('GAME.ROM');
}

describe('loading a file that restarts the machine', () => {
  beforeEach(() => {
    calls.length = 0;
    setRomData(new Uint8Array([1]));
    vi.spyOn(romManager, 'fetchBootCartridge').mockResolvedValue(new Uint8Array([2]));
  });

  it('sets a paused machine going', async () => {
    fit({ restarted: true });
    await loadFile(new Uint8Array(1), 'game.atr');
    expect(calls).toEqual(['mount', 'start', 'unpause']);
    expect(cartridgeName()).toBe('GAME.ROM');
  });

  it('leaves a machine alone that was only given a disk', async () => {
    fit({});
    await loadFile(new Uint8Array(1), 'game.atr', 0);
    expect(calls).toEqual(['mount']);
  });

  it('forgets a cartridge that was taken out', async () => {
    fit({ restarted: true, cartridgeEjected: true });
    await loadFile(new Uint8Array(1), 'game.atr');
    expect(cartridgeName()).toBe('');
    expect(calls).toEqual(['mount', 'clear atari', 'start', 'unpause']);
  });

  it('puts the default firmware back when nothing starts by itself', async () => {
    fit({ restarted: false, cartridgeEjected: true });
    await loadFile(new Uint8Array(1), 'game.atr');
    expect(calls).toEqual(['mount', 'clear atari', 'insert ""']);
  });

  it('shows a paused machine as running once a cartridge starts it', async () => {
    fit({ target: 'cartridge' });
    await loadFile(new Uint8Array(1), 'game.rom');
    expect(calls).toEqual(['mount', 'start', 'unpause']);
  });
});

describe('loading a file into a machine whose ROM was not downloaded', () => {
  beforeEach(() => {
    calls.length = 0;
    fit({ restarted: true });
    setCurrentModel('atari800');
    setRomData(null);
  });

  it('downloads the ROM first, then loads the file', async () => {
    retry.run = () => setRomData(new Uint8Array([1]));
    await loadFile(new Uint8Array(1), 'game.atr');
    expect(calls).toEqual(['switch atari800', 'mount', 'start', 'unpause']);
  });

  it('does not claim to load the file when the ROM fails again', async () => {
    retry.run = () => {};
    await loadFile(new Uint8Array(1), 'game.atr');
    expect(calls).toEqual(['switch atari800']);
    expect(statusText()).toBe('Failed to download the ROM this machine needs to run game.atr');
  });

  it('takes the ROM itself, when the machine says the file is that', async () => {
    retry.run = () => {};
    const { media } = machine!.services;
    media.isSystemRom = (data, name) => data.length === 4 && name === 'os.rom';
    await loadFile(new Uint8Array(4), 'os.rom');
    expect(calls[0]).toBe('mount');
    calls.length = 0;
    await loadFile(new Uint8Array(3), 'os.rom');
    expect(calls).toEqual(['switch atari800']);
  });

  it('loads straight away on a machine with no ROM of its own (an empty image)', async () => {
    setRomData(new Uint8Array(0));
    await loadFile(new Uint8Array(1), 'game.atr');
    expect(calls[0]).toBe('mount');
  });
});
