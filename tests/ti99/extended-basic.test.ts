/**
 * Extended BASIC as the console's default cartridge: finding it in the menu,
 * finding LOAD on a disk, and the keys that get from one to the other.
 */

import { describe, expect, it } from 'vitest';
import type { SettingsView } from '@/machines/machine.ts';
import { ti99Entry } from '@/machines/ti99/descriptor.ts';
import { DiskAutostart, extendedBasicKey } from '@/machines/ti99/extended-basic.ts';
import { readTi99Disk } from '@/machines/ti99/services/disks.ts';
import { Ti99Keyboard } from '@/machines/ti99/ti99-keyboard.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';
import { tiMenu, type TiCartridge } from '@/media/cartridge/ti-cartridge.ts';
import { blankTiDisk, tiDiskFiles } from '@/media/floppy/ti-disk.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';

/** A cartridge GROM whose menu has these names, as TI lays one out. */
function grom(...names: string[]): Uint8Array {
  const out = new Uint8Array(0x2000);
  out[0] = 0xAA;
  let at = 0x20;
  out.set([0x60, names.length > 0 ? at : 0], 6);
  names.forEach((name, i) => {
    const next = i === names.length - 1 ? 0 : 0x6000 + at + 5 + name.length;
    out.set([next >> 8, next & 0xFF, 0x70, 0x00, name.length, ...new TextEncoder().encode(name)], at);
    at += 5 + name.length;
  });
  return out;
}
const cartridge = (...names: string[]): TiCartridge =>
  ({ board: 'standard', rom: new Uint8Array(0), grom: grom(...names), ram: null, note: '' });

/** A 180K disk with these files, each described in the sector given. */
function disk(files: readonly (readonly [name: string, sector: number])[]): Uint8Array {
  const data = blankTiDisk(2);
  files.forEach(([name, sector], i) => {
    data.set([sector >> 8, sector & 0xFF], 256 + i * 2);
    data.set(new TextEncoder().encode(name.padEnd(10)), sector * 256);
  });
  return data;
}

function console99(cart: TiCartridge | null, name = '', basic = true): Ti99Machine {
  const m = ti99Entry.create('ti99-4a', null, 'us') as Ti99Machine;
  const image = new Uint8Array(0x8000);
  image.set([0x83, 0xE0, 0x01, 0x00]);
  image.set([0x10, 0xFF], 0x100); // JMP $
  m.loadROM(image);
  m.disk.loadRom(Uint8Array.from([0xAA, 0x01, 0x12, 0x34]));
  const on: Record<string, boolean> = { 'ti99-disk': true, 'ti99-extended-basic': basic };
  m.applySettings({ get: (key: string, fallback: unknown) => on[key] ?? fallback } as SettingsView);
  m.reset();
  if (cart) m.insertCartridge(cart, name);
  return m;
}

describe('the menu key for Extended BASIC', () => {
  it('is 2 when it is the cartridge\'s only program, after TI BASIC', () => {
    expect(extendedBasicKey(grom('TI EXTENDED BASIC'))).toBe('2');
  });
  it('counts the programs before it', () => {
    expect(extendedBasicKey(grom('SPEECH EDITOR', 'EXTENDED BASIC  V2.5 '))).toBe('3');
  });
  it('knows Triton\'s name for it', () => {
    expect(extendedBasicKey(grom('SUPER X-BASIC'))).toBe('2');
  });
  it('is none for a game, and for no GROM', () => {
    expect([extendedBasicKey(grom('PARSEC')), extendedBasicKey(new Uint8Array(0))]).toEqual(['', '']);
  });
  it('ends on a menu whose last entry points back at itself', () => {
    const loop = grom('A');
    loop.set([0x60, 0x20], 0x20);
    expect(tiMenu(loop).length).toBeLessThanOrEqual(64);
  });
});

describe('the files on a disk', () => {
  it('are named by the sectors the directory points to, on either side', () => {
    // Sector 360 is the first of side 2, on the innermost track.
    const image = readTi99Disk(disk([['GAME', 2], ['LOAD', 360], ['ZZ', 719]])) as DskImage;
    expect(tiDiskFiles(image)).toEqual(['GAME', 'LOAD', 'ZZ']);
  });
  it('are none on a blank disk', () => {
    expect(tiDiskFiles(readTi99Disk(blankTiDisk(1)) as DskImage)).toEqual([]);
  });
});

describe('a disk loaded to run', () => {
  const starts = async (m: Ti99Machine, data: Uint8Array, target?: string) =>
    (await m.services.media.mount(data, 'x.dsk', target)).bootOnOpen === true;
  const withLoad = disk([['LOAD', 2]]);

  it('starts when it has LOAD and Extended BASIC is in', async () => {
    expect(await starts(console99(cartridge('TI EXTENDED BASIC'), 'XB'), withLoad)).toBe(true);
  });
  it('starts when Extended BASIC has yet to arrive, but not once it is turned off', async () => {
    expect([await starts(console99(null), withLoad), await starts(console99(null, '', false), withLoad)]).toEqual([true, false]);
  });
  it('does not start with a game in the port', async () => {
    expect(await starts(console99(cartridge('PARSEC'), 'Parsec'), withLoad)).toBe(false);
  });
  it('says that it would start without the game, unless Extended BASIC is turned off or it has no LOAD', async () => {
    const would = async (basic: boolean, data: Uint8Array, target?: string) =>
      (await console99(cartridge('PARSEC'), 'Parsec', basic).services.media.mount(data, 'x.dsk', target)).bootsWithDefaultCartridge === true;
    expect([await would(true, withLoad), await would(false, withLoad), await would(true, disk([['GAME', 2]])), await would(true, withLoad, 'b')])
      .toEqual([true, false, false, false]);
  });
  it('does not start without a program of exactly that name', async () => {
    expect(await starts(console99(null), disk([['LOADER', 2], ['MYLOAD', 3]]))).toBe(false);
  });
  it('does not start from DSK2', async () => {
    expect(await starts(console99(null), withLoad, 'b')).toBe(false);
  });
});

describe('the keys that start it', () => {
  const SPACE = [0, 1] as const, TWO = [1, 4] as const;
  /** Run frames in which the console reads its keyboard or not, and note each
   *  change in the two keys. */
  function run(auto: DiskAutostart, kb: Ti99Keyboard, reads: readonly boolean[], busy = true): string[] {
    const seen: string[] = [];
    let last = '';
    reads.forEach((read) => {
      auto.frame(read, busy);
      kb.frame();
      const now = kb.isDown(...SPACE) ? 'space' : kb.isDown(...TWO) ? '2' : '';
      if (now !== last) seen.push(now || 'up');
      last = now;
    });
    return seen;
  }
  const frames = (n: number, read: boolean): boolean[] => new Array(n).fill(read);

  it('are any key at the title and 2 at the menu, and then none', () => {
    const kb = new Ti99Keyboard(), auto = new DiskAutostart(kb);
    auto.start('2');
    expect(run(auto, kb, frames(300, true))).toEqual(['space', 'up', '2', 'up']);
  });
  it('leave it active until the menu has gone and the program shows something', () => {
    const kb = new Ti99Keyboard(), auto = new DiskAutostart(kb);
    auto.start('2');
    run(auto, kb, frames(300, true), true);
    const active = [auto.active];
    run(auto, kb, frames(200, false), false);
    active.push(auto.active);
    run(auto, kb, frames(1, false), true);
    active.push(auto.active);
    expect(active).toEqual([true, true, false]);
  });
  it('do not leave it active for ever when nothing is shown', () => {
    const kb = new Ti99Keyboard(), auto = new DiskAutostart(kb);
    auto.start('2');
    run(auto, kb, frames(1300, true), false);
    expect(auto.active).toBe(false);
  });
  it('wait for the console to be reading its keyboard steadily', () => {
    const kb = new Ti99Keyboard(), auto = new DiskAutostart(kb);
    auto.start('2');
    const starting = Array.from({ length: 200 }, (_, i) => i % 10 !== 0);
    expect(run(auto, kb, starting)).toEqual([]);
  });
  it('are given up on when the console never asks', () => {
    const kb = new Ti99Keyboard(), auto = new DiskAutostart(kb);
    auto.start('2');
    run(auto, kb, frames(1300, false));
    expect(auto.active).toBe(false);
  });
  it('stop when the user types, and on a reset', () => {
    const m = console99(cartridge('TI EXTENDED BASIC'));
    m.armBootTrap('disk');
    expect(m.autostart.active).toBe(true);
    m.services.input.charDown('x');
    expect(m.autostart.active).toBe(false);
    m.armBootTrap('disk');
    m.reset();
    expect(m.autostart.active).toBe(false);
  });
  it('are not pressed for a cartridge without Extended BASIC', () => {
    const m = console99(cartridge('PARSEC'), 'Parsec');
    m.armBootTrap('disk');
    expect(m.autostart.active).toBe(false);
  });
});

describe('the default cartridge', () => {
  it('leaves the slot the user\'s to fill', () => {
    const slot = (m: Ti99Machine) => [m.services.roms.cartridge!.name, m.services.roms.cartridge!.defaultName];
    expect(slot(console99(cartridge('TI EXTENDED BASIC')))).toEqual(['', 'Extended BASIC']);
    expect(slot(console99(cartridge('PARSEC'), 'Parsec'))).toEqual(['Parsec', '']);
    expect(slot(console99(null))).toEqual(['', '']);
  });
  it('comes back from a snapshot as the default one', async () => {
    const a = console99(cartridge('TI EXTENDED BASIC'));
    const b = console99(null);
    const r = await b.services.snapshots!.apply(await a.services.snapshots!.save('.ti99state'), 'x.ti99state');
    expect(r.message + b.services.roms.cartridge!.defaultName).toMatch(/Extended BASIC$/);
    expect(tiMenu(b.memory.cartridge.grom)).toEqual(['TI EXTENDED BASIC']);
  });
});
