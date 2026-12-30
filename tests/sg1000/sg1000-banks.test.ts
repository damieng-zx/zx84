/**
 * Cartridges that switch banks: the Mark III's paging (a control byte at FFFC and
 * the banks at FFFD-FFFF, the first kilobyte fixed), and the two SC-3000 Survivors
 * boards as their makers describe them (a 74LS373 on ports E0-FF, 32K blocks, the
 * menu in the last one).
 */

import { describe, expect, it } from 'vitest';
import { detectSgBoard, sgCartridgeImage, survivorsBlock } from '@/machines/sg1000/cartridge.ts';
import { Sg1000Memory } from '@/machines/sg1000/sg1000-memory.ts';
import type { Sg1000Machine } from '@/machines/sg1000/sg1000-machine.ts';
import { machineWith, rom } from './helpers.ts';

const MB = 0x100000;

/** Every 16K bank starts each of its kilobytes with its own number. */
function banked(size: number): Uint8Array {
  const image = new Uint8Array(size);
  for (let a = 0; a < size; a += 0x400) image.set([a >> 14, a >> 10 & 15], a);
  return image;
}

const bankAt = (m: Sg1000Memory, addr: number): number => m.readByte(addr);

describe('cartridge sizes and boards', () => {
  it('takes whole 16K banks up to 4M, and nothing else over 48K', () => {
    expect(sgCartridgeImage(new Uint8Array(0x10000))?.length).toBe(0x10000);
    expect(sgCartridgeImage(new Uint8Array(4 * MB))?.length).toBe(4 * MB);
    expect(sgCartridgeImage(new Uint8Array(0x10200))?.length).toBe(0x10000);   // a copier's header
    expect(sgCartridgeImage(new Uint8Array(0xE000))).toBeNull();
    expect(sgCartridgeImage(new Uint8Array(4 * MB + 0x4000))).toBeNull();
  });

  it('knows a Survivors cart by its size and a menu that writes to port E0', () => {
    const menu = [0x3E, 0xFF, 0xD3, 0xE0];
    expect(detectSgBoard(rom(2 * MB, { [2 * MB - 0x8000]: menu }))).toBe('multicart');
    expect(detectSgBoard(rom(4 * MB, { [4 * MB - 4]: menu }))).toBe('megacart');
    expect(detectSgBoard(rom(MB, { [MB - 0x8000]: menu }))).toBe('mark3');
    expect(detectSgBoard(rom(2 * MB, { [2 * MB - 0x8004]: menu }))).toBe('mark3');   // not in the menu's block
    expect(detectSgBoard(new Uint8Array(0x10000))).toBe('mark3');
  });
});

describe('the Mark III board', () => {
  const board = (size: number): Sg1000Memory => {
    const m = new Sg1000Memory(false);
    m.insertCartridge(banked(size));
    return m;
  };

  it('starts with banks 0, 1 and 2, and switches each window on its own', () => {
    const m = board(0x80000);
    expect([0x0400, 0x4000, 0x8000].map(a => bankAt(m, a))).toEqual([0, 1, 2]);
    m.writeByte(0xFFFD, 9);
    expect([0x0400, 0x3C00, 0x4000, 0x8000].map(a => bankAt(m, a))).toEqual([9, 9, 1, 2]);
    m.writeByte(0xFFFE, 31);
    m.writeByte(0xFFFF, 5);
    expect([0x0400, 0x4000, 0x7C00, 0x8000, 0xBC00].map(a => bankAt(m, a))).toEqual([9, 31, 31, 5, 5]);
    expect(m.readByte(0xBC01)).toBe(15);
  });

  it('never moves the first kilobyte', () => {
    const m = board(0x10000);
    m.writeByte(0xFFFD, 3);
    expect([0x0000, 0x0400].map(a => bankAt(m, a))).toEqual([0, 3]);
  });

  it('takes a bank the ROM does not have from the top of the number', () => {
    const m = board(0x10000);
    m.writeByte(0xFFFF, 0xFE);
    expect(bankAt(m, 0x8000)).toBe(2);
  });

  it('writes the RAM under the registers, and leaves the banks alone from its repeat', () => {
    const m = board(0x80000);
    m.writeByte(0xFFFF, 7);
    expect([m.readByte(0xFFFF), m.readByte(0xDFFF)]).toEqual([7, 7]);
    m.writeByte(0xDFFF, 4);
    expect(m.readByte(0xFFFF)).toBe(4);
    expect(bankAt(m, 0x8000)).toBe(7);
  });

  it('has no RAM to page in at 8000', () => {
    const m = board(0x10000);
    m.writeByte(0xFFFC, 0x08);
    m.writeByte(0x8000, 0x55);
    expect(bankAt(m, 0x8000)).toBe(2);
  });

  it('switches nothing on a board without banks', () => {
    const m = new Sg1000Memory(false);
    m.insertCartridge(banked(0xC000), 'taiwan-b');
    m.writeByte(0xFFFF, 0);
    expect(bankAt(m, 0x8000)).toBe(2);
  });

  it('goes back to the first banks at power-on', () => {
    const m = board(0x80000);
    m.writeByte(0xFFFE, 9);
    m.reset();
    expect(bankAt(m, 0x4000)).toBe(1);
  });
});

describe('the Survivors boards', () => {
  it.each([
    // value, Multicart block of 64, Megacart block of 128
    [0x80, 0, 64], [0x9F, 31, 95], [0xC0, 32, 96], [0xFF, 63, 127], [0xA5, 5, 69],
    [0x05, 63, 5], [0x45, 63, 37], [0x00, 63, 0],
  ])('latches %i as block %i or %i', (value, multicart, megacart) => {
    expect(survivorsBlock('multicart', value)).toBe(multicart);
    expect(survivorsBlock('megacart', value)).toBe(megacart);
  });

  /** The menu selects a block, which carries on at the next address: it stores a
   *  mark in the board's RAM at both ends. */
  function cart(size: number, value: number, block: number, port = 0xE0): Uint8Array {
    return rom(size, {
      [size - 0x8000]: [0xF3, 0x3E, value, 0xD3, port, 0x18, 0xFE],
      [block * 0x8000 + 5]: [0x3E, 0x42, 0x32, 0x00, 0x80, 0x32, 0xFF, 0xFF, 0x18, 0xFE],
      // Something for detection to find whatever the port.
      [size - 0x100]: [0xD3, 0xE0],
    });
  }
  const marks = (m: Sg1000Machine): number[] => { m.tick(); return [m.memory.readByte(0x8000), m.memory.readByte(0xFFFF)]; };

  it.each(['sc3000', 'sc3000-pal'] as const)('starts a Multicart in its menu and switches block on the %s', model => {
    expect(marks(machineWith(cart(2 * MB, 0xC9, 41), model))).toEqual([0x42, 0x42]);
  });

  it('answers at any port from E0 up, and at no other', () => {
    expect(marks(machineWith(cart(2 * MB, 0xC9, 41, 0xFF), 'sc3000'))).toEqual([0x42, 0x42]);
    expect(marks(machineWith(cart(2 * MB, 0xC9, 41, 0xDF), 'sc3000'))).toEqual([0, 0]);
  });

  it('stays in the menu on the console with a Multicart, but not a Megacart', () => {
    expect(marks(machineWith(cart(2 * MB, 0xC9, 41), 'sg1000'))).toEqual([0, 0]);
    expect(marks(machineWith(cart(4 * MB, 0xC9, 105), 'sg1000'))).toEqual([0x42, 0x42]);
    expect(marks(machineWith(cart(4 * MB, 0xC9, 105), 'sc3000'))).toEqual([0x42, 0x42]);
  });

  it('is back in the menu after a reset', () => {
    const m = machineWith(cart(4 * MB, 0xC9, 105), 'sc3000');
    m.tick();
    expect(m.memory.cartridgeBanks).toEqual([210, 211]);
    m.reset();
    expect(m.memory.cartridgeBanks).toEqual([254, 255]);
  });
});

describe('snapshots of a cartridge with banks', () => {
  it.each([
    ['mark3', 0x80000, (m: Sg1000Machine) => { m.memory.writeByte(0xFFFD, 3); m.memory.writeByte(0xFFFF, 17); }],
    ['multicart', 2 * MB, (m: Sg1000Machine) => m.memory.writeCartridgePort(0xC9, true)],
  ] as const)('keeps the banks of a %s board', async (board, size, select) => {
    const a = machineWith(null, 'sc3000');
    a.insertCartridge(banked(size), 'x', board);
    a.reset();
    select(a);
    // Changing the RAM under the registers must not matter to a restore.
    a.memory.writeByte(0xDFFF, 1);
    const saved = await a.services.snapshots.save('.sgstate');
    const b = machineWith(null, 'sc3000');
    b.start = async () => {};
    expect(await b.services.snapshots.apply(saved, 'x.sgstate')).toMatchObject({ ok: true });
    expect(b.memory.cartridgeBanks).toEqual(a.memory.cartridgeBanks);
    expect(b.memory.snapshot()).toEqual(a.memory.snapshot());
  });
});
