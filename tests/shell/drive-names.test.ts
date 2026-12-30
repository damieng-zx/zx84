/** The status line calls a drive what its machine calls it, not by the shell's own letter. */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/shell/lifecycle.ts', () => ({ unpause: () => {}, switchModel: async () => {}, autoBootLoad: () => {} }));
vi.mock('@/store/persistence.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/store/persistence.ts')>()), clearDisk: () => {},
}));

import { setMachine } from '@/shell/context.ts';
import { ejectDisk, removeBuiltinDrive, saveDisk } from '@/shell/media.ts';
import { statusText } from '@/state/machine-state.ts';
import type { Machine } from '@/machines/machine.ts';

function fit(...labels: string[]): void {
  setMachine({
    kind: 'ti99', model: 'ti99-4a', descriptor: { ui: {} }, start: () => {}, stop: () => {},
    services: {
      roms: { cartridge: null },
      disks: {
        drives: labels.map((label, i) => ({ id: 'abcd'[i], label, loaded: false, mediaName: '' })),
        eject: () => {}, save: () => null, removeDrive: () => true, image: () => null,
      },
    },
  } as unknown as Machine);
}
const after = (act: () => void): string => { act(); return statusText(); };

describe('a drive in the status line', () => {
  beforeEach(() => { fit(); });

  it.each([
    ['DSK2', 'DSK2: ejected', 'No disk in DSK2'],            // TI-99/4A
    ['B:', 'Disk B: ejected', 'No disk in drive B'],         // Spectrum +3, CPC, PCW
    ['Drive 9', 'Drive 9: ejected', 'No disk in drive 9'],   // Commodore
    ['Drive C:', 'Disk C: ejected', 'No disk in drive C'],   // Memotech
    ['D2:', 'D2: ejected', 'No disk in D2'],                 // Atari
    [':1', 'Drive :1: ejected', 'No disk in drive :1'],      // TRS-80
    ['2', 'Drive 2: ejected', 'No disk in drive 2'],         // SAM
  ])('is %s', (label, ejected, empty) => {
    fit('first', label);
    expect([after(() => ejectDisk(1)), after(() => saveDisk(1))]).toEqual([ejected, empty]);
  });

  it('is named once when the drive itself is removed', () => {
    fit('Drive 8', 'Drive 9');
    expect(after(() => removeBuiltinDrive(1))).toBe('Drive 9 removed');
  });
});
