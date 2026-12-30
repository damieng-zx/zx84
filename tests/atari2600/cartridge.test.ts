/**
 * Every cartridge board: what switches it, what each bank shows, and where its
 * RAM is. Expectations are docs/plans/atari-2600.md §6.2, not the code.
 */

import { describe, expect, it } from 'vitest';
import type { BoardId } from '@/machines/atari2600/boards.ts';
import { Atari2600Cartridge } from '@/machines/atari2600/cartridge.ts';

const K = 1024;
const BUS = 0xE7;

/** An image whose every byte is the number of the 1K it is in. */
function numbered(size: number): Uint8Array {
  return Uint8Array.from({ length: size }, (_, i) => i >> 10);
}

function fit(board: BoardId, size: number, startBank = 0): Atari2600Cartridge {
  const cart = new Atari2600Cartridge();
  cart.insert(numbered(size), 'test', board, startBank);
  return cart;
}

/** The 1K of the image that shows in each quarter of the window. */
const shown = (cart: Atari2600Cartridge, at = 0x200): number[] =>
  [0, 1, 2, 3].map(quarter => cart.peek(0x1000 + quarter * K + at, BUS));

describe('boards that switch the whole window', () => {
  // [board, size, first switching address, banks]
  const CASES: readonly (readonly [BoardId, number, number, number])[] = [
    ['f8', 8 * K, 0x1FF8, 2], ['f6', 16 * K, 0x1FF6, 4], ['f4', 32 * K, 0x1FF4, 8],
  ];

  it.each(CASES)('%s: each of its addresses brings in a bank, and those beside them do not', (board, size, first, banks) => {
    const cart = fit(board, size);
    for (let bank = banks - 1; bank >= 0; bank--) {
      cart.read(first + bank, BUS);
      expect(shown(cart)).toEqual([0, 1, 2, 3].map(q => bank * 4 + q));
    }
    cart.read(first - 1, BUS);
    cart.read(first + banks, BUS);
    expect(shown(cart)).toEqual([0, 1, 2, 3]);
  });

  it('answers the switching access itself from the new bank', () => {
    expect(fit('f8', 8 * K).read(0x1FF9, BUS)).toBe(7);
  });

  it('switches on a store as well as on a read', () => {
    const cart = fit('f8', 8 * K);
    cart.write(0x1FF9, 0);
    expect(shown(cart)).toEqual([4, 5, 6, 7]);
  });

  it('does not switch when the debugger looks', () => {
    const cart = fit('f8', 8 * K);
    cart.peek(0x1FF9, BUS);
    expect(shown(cart)).toEqual([0, 1, 2, 3]);
  });

  it('comes up in the bank asked for, or else the last, each time it is switched on', () => {
    const cart = new Atari2600Cartridge();
    cart.insert(numbered(16 * K), 'test', 'f6');
    expect(shown(cart)[0]).toBe(12);
    cart.read(0x1FF6, BUS);
    cart.powerOn();
    expect(shown(cart)[0]).toBe(12);
    expect(shown(fit('f6', 16 * K, 0))[0]).toBe(0);
  });
});

describe('RAM with two sets of addresses', () => {
  // [board, size, written at, read at, bytes]
  const CASES: readonly (readonly [BoardId, number, number, number, number])[] = [
    ['f8sc', 8 * K, 0x1000, 0x1080, 128], ['f6sc', 16 * K, 0x1000, 0x1080, 128], ['f4sc', 32 * K, 0x1000, 0x1080, 128],
    ['fa', 12 * K, 0x1000, 0x1100, 256], ['cv', 2 * K, 0x1400, 0x1000, 1024],
  ];

  it.each(CASES)('%s: a byte stored at one is read at the other', (board, size, into, out, bytes) => {
    const cart = fit(board, size);
    cart.write(into, 0x5A);
    cart.write(into + bytes - 1, 0xA5);
    expect([cart.read(out, BUS), cart.read(out + bytes - 1, BUS)]).toEqual([0x5A, 0xA5]);
    cart.write(out, 0x11);
    expect(cart.read(out, BUS), 'a store to the reading addresses does nothing').toBe(0x5A);
  });

  it.each(CASES)('%s: a read of the writing addresses stores what is on the bus', (board, size, into, out) => {
    const cart = fit(board, size);
    cart.write(into + 3, 0x5A);
    expect(cart.peek(into + 3, BUS)).toBe(BUS);
    expect(cart.read(out + 3, BUS), 'the debugger looking changes nothing').toBe(0x5A);
    cart.read(into + 3, BUS);
    expect(cart.read(out + 3, 0)).toBe(BUS);
  });

  it('keeps it through a change of bank, and loses it with the power', () => {
    const cart = fit('f8sc', 8 * K);
    cart.write(0x1005, 0x5A);
    cart.read(0x1FF9, BUS);
    expect(cart.read(0x1085, BUS)).toBe(0x5A);
    cart.powerOn();
    expect(cart.read(0x1085, BUS)).toBe(0);
  });
});

describe('FA (CBS RAM Plus)', () => {
  it('switches only when bit 0 of the data is high', () => {
    const cart = fit('fa', 12 * K);
    cart.write(0x1FFA, 0xFE);
    expect(shown(cart)).toEqual([0, 1, 2, 3]);
    cart.write(0x1FFA, 0x01);
    expect(shown(cart)).toEqual([8, 9, 10, 11]);
  });

  it('takes the bit from the ROM on a read', () => {
    const image = numbered(12 * K);
    image[0xFF9] = 0x01;
    image[0xFFA] = 0x02;
    const cart = new Atari2600Cartridge();
    cart.insert(image, 'test', 'fa', 0);
    cart.read(0x1FFA, BUS);
    expect(shown(cart)[0]).toBe(0);
    cart.read(0x1FF9, BUS);
    expect(shown(cart)[0]).toBe(4);
  });
});

describe('E0 (Parker Brothers)', () => {
  it('switches three 1K parts, eight addresses each, and holds the last 1K still', () => {
    const cart = fit('e0', 8 * K);
    cart.read(0x1FE3, BUS);
    cart.read(0x1FE8, BUS);
    cart.read(0x1FF7, BUS);
    expect(shown(cart)).toEqual([3, 0, 7, 7]);
  });

  it('ends at $1FF7: a table in the last bytes can be read', () => {
    const cart = fit('e0', 8 * K);
    const before = shown(cart);
    for (let at = 0x1FF8; at < 0x2000; at++) cart.read(at, BUS);
    cart.read(0x1FDF, BUS);
    expect(shown(cart)).toEqual(before);
  });
});

describe('E7 (M Network)', () => {
  it('switches the bottom 2K and keeps the last 1.5K at the top', () => {
    const cart = fit('e7', 16 * K);
    cart.read(0x1FE5, BUS);
    expect(shown(cart)).toEqual([10, 11, 14, 15]);
  });

  it('has 1K of RAM in place of bank 7, written below and read above', () => {
    const cart = fit('e7', 16 * K);
    cart.read(0x1FE7, BUS);
    cart.write(0x1012, 0x5A);
    expect(cart.read(0x1412, BUS)).toBe(0x5A);
  });

  it('has four banks of 256 bytes more, written at $1800 and read at $1900', () => {
    const cart = fit('e7', 16 * K);
    for (let bank = 0; bank < 4; bank++) { cart.read(0x1FE8 + bank, BUS); cart.write(0x1834, 0x40 + bank); }
    for (let bank = 0; bank < 4; bank++) { cart.read(0x1FE8 + bank, BUS); expect(cart.read(0x1934, BUS)).toBe(0x40 + bank); }
  });

  it('keeps the two RAMs apart', () => {
    const cart = fit('e7', 16 * K);
    cart.read(0x1FE7, BUS);
    for (let at = 0; at < K; at++) cart.write(0x1000 + at, 0x11);
    for (let bank = 0; bank < 4; bank++) {
      cart.read(0x1FE8 + bank, BUS);
      expect(cart.read(0x1900, BUS)).toBe(0);
    }
  });
});

describe('F0 (MegaBoy)', () => {
  it('steps to the next bank, and round from the last to the first', () => {
    const cart = fit('f0', 64 * K);
    cart.read(0x1FF0, BUS);
    expect(shown(cart)[0]).toBe(4);
    for (let n = 1; n < 15; n++) cart.read(0x1FF0, BUS);
    expect(shown(cart)[0]).toBe(60);
    cart.read(0x1FF0, BUS);
    expect(shown(cart)[0]).toBe(0);
  });
});

describe('boards that watch the rest of the bus', () => {
  it('3F: a store to $00-$3F picks the bottom 2K, and the last 2K stays', () => {
    const cart = fit('3f', 8 * K);
    cart.hear(0x003F, 2, true);
    expect(shown(cart)).toEqual([4, 5, 6, 7]);
    cart.hear(0x0040, 1, true);
    cart.hear(0x003F, 1, false);
    expect(shown(cart), 'nor $40, nor a read').toEqual([4, 5, 6, 7]);
    cart.hear(0x0000, 0, true);
    expect(shown(cart)).toEqual([0, 1, 6, 7]);
  });

  it('UA: $0220 brings in bank 0 and $0240 bank 1', () => {
    const cart = fit('ua', 8 * K);
    cart.hear(0x0240, 0, true);
    expect(shown(cart)[0]).toBe(4);
    cart.hear(0x0260, 0, true);
    expect(shown(cart)[0]).toBe(4);
    cart.hear(0x0220, 0, false);
    expect(shown(cart)[0]).toBe(0);
  });

  it('FE: bit 5 of the byte after an access to $01FE says which bank', () => {
    const cart = fit('fe', 8 * K);
    cart.hear(0x01FE, 0x00, true);
    cart.hear(0x1234, 0xD0, false);
    expect(shown(cart)[0], '$Dxxx is in bank 1').toBe(4);
    cart.hear(0x1235, 0xF0, false);
    expect(shown(cart)[0], 'only that one byte counts').toBe(4);
    cart.hear(0x01FE, 0x00, false);
    cart.hear(0x01FF, 0xF0, false);
    expect(shown(cart)[0], '$Fxxx is in bank 0').toBe(0);
  });
});
