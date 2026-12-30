/**
 * The DPC in *Pitfall II*. Expectations are the chip's patent (US 4,644,495), by
 * way of docs/plans/atari-2600.md §6.4.
 */

import { describe, expect, it } from 'vitest';
import { Atari2600Cartridge } from '@/machines/atari2600/cartridge.ts';
import { Dpc } from '@/machines/atari2600/dpc.ts';

const K = 1024;
/** The registers, less the fetcher's number. */
const SOUND = 0x06, DATA = 0x08, MASKED = 0x10, SWAPPED = 0x18, REVERSED = 0x20, RIGHT = 0x28, LEFT = 0x30, FLAG = 0x38;
const TOP = 0x40, BOTTOM = 0x48, LOW = 0x50, HIGH = 0x58;
const MUSIC = 0x10, BY_OSCILLATOR = 0x20;

/** A chip whose data, at each address a fetcher can point to, is `data(address)`,
 *  and whose clock the test holds. */
function chip(data: (address: number) => number = a => a & 0xFF): { dpc: Dpc; at: { cycles: number } } {
  const at = { cycles: 0 };
  // The image has the last address first.
  const display = Uint8Array.from({ length: 2 * K }, (_, i) => data(2047 - i));
  return { dpc: new Dpc(display, () => (at.cycles + 0.5) / 20_000), at };
}

function point(dpc: Dpc, fetcher: number, address: number): void {
  dpc.write(LOW + fetcher, address & 0xFF);
  dpc.write(HIGH + fetcher, address >> 8);
}

const reads = (dpc: Dpc, register: number, count: number): number[] => Array.from({ length: count }, () => dpc.read(register));

describe('data fetchers', () => {
  it('count down through the data, each on its own', () => {
    const { dpc } = chip();
    point(dpc, 0, 0x345);
    point(dpc, 4, 0x080);
    expect(reads(dpc, DATA, 3)).toEqual([0x45, 0x44, 0x43]);
    expect(reads(dpc, DATA + 4, 2)).toEqual([0x80, 0x7F]);
    expect(dpc.read(DATA)).toBe(0x42);
  });

  it('point with 11 bits, and go round from 0 to the end', () => {
    const { dpc } = chip(a => a >> 4);
    point(dpc, 1, 0x7FF);
    expect(dpc.read(DATA + 1)).toBe(0x7F);
    point(dpc, 1, 0);
    expect(reads(dpc, DATA + 1, 2)).toEqual([0, 0x7F]);
  });

  it('have a flag that is up from the top down to just above the bottom', () => {
    const { dpc } = chip();
    dpc.write(TOP + 2, 5);
    dpc.write(BOTTOM + 2, 2);
    // Only the low byte is compared.
    point(dpc, 2, 0x307);
    expect(reads(dpc, FLAG + 2, 7)).toEqual([0, 0, 0xFF, 0xFF, 0xFF, 0, 0]);
  });

  it('give their data only while the flag is up, for the registers that mask', () => {
    const { dpc } = chip(() => 0xFF);
    dpc.write(TOP + 3, 9);
    dpc.write(BOTTOM + 3, 8);
    point(dpc, 3, 10);
    expect(reads(dpc, MASKED + 3, 3)).toEqual([0, 0xFF, 0]);
    point(dpc, 3, 8);
    expect(dpc.read(DATA + 3), 'the plain register does not').toBe(0xFF);
  });

  it.each([
    ['swapped', SWAPPED, 0x1C], ['reversed', REVERSED, 0x83], ['turned right', RIGHT, 0xE0], ['turned left', LEFT, 0x83],
  ])('can hand it over %s', (_, register, expected) => {
    const { dpc } = chip(() => 0xC1);
    dpc.write(TOP, 0x20);
    point(dpc, 0, 0x20);
    expect(dpc.read(register)).toBe(expected);
  });

  it('do not move for the debugger', () => {
    const { dpc } = chip();
    point(dpc, 0, 0x45);
    dpc.peek(DATA);
    expect(dpc.peek(DATA)).toBe(0x45);
  });
});

describe('random numbers', () => {
  it('start from 0 and run through 255 values before they repeat', () => {
    const { dpc } = chip();
    const seen: number[] = [];
    for (let i = 0; i < 255; i++) { seen.push(dpc.peek(0)); dpc.clockRandom(); }
    // The feedback is bits 3, 4, 5 and 7 together, inverted.
    expect(seen.slice(0, 10)).toEqual([0x00, 0x01, 0x03, 0x07, 0x0F, 0x1E, 0x3D, 0x7A, 0xF4, 0xE8]);
    expect(new Set(seen).size).toBe(255);
    expect(dpc.peek(0)).toBe(0);
  });

  it('move on with every access to the cartridge, and go back to 0 when told to', () => {
    const cart = new Atari2600Cartridge();
    cart.insert(new Uint8Array(10 * K), 'test', 'dpc');
    cart.write(0x1070, 0);
    cart.read(0x1800, 0);
    cart.read(0x1900, 0);
    expect(cart.read(0x1000, 0)).toBe(0x07);
  });
});

describe('music', () => {
  /** Make fetcher `n` a voice, `top + 1` cycles long and high above `bottom`. */
  function voice(dpc: Dpc, n: number, top: number, bottom: number): void {
    dpc.write(HIGH + n, MUSIC | BY_OSCILLATOR);
    dpc.write(TOP + n, top);
    dpc.write(BOTTOM + n, bottom);
    dpc.write(LOW + n, 0x77);       // the value does not matter: it goes to the top
  }
  const listen = (dpc: Dpc, at: { cycles: number }, cycles: number): number[] =>
    Array.from({ length: cycles }, () => { const level = dpc.read(SOUND); at.cycles++; return level; });

  it('is a pulse wave for each voice, timed by the oscillator', () => {
    const { dpc, at } = chip();
    voice(dpc, 5, 5, 2);
    expect(listen(dpc, at, 14)).toEqual([4, 4, 4, 0, 0, 0, 4, 4, 4, 0, 0, 0, 4, 4]);
  });

  it('keeps time when it is read less often than the oscillator runs', () => {
    const { dpc, at } = chip();
    voice(dpc, 5, 5, 2);
    dpc.read(SOUND);
    at.cycles = 4;
    expect(dpc.read(SOUND)).toBe(0);
    at.cycles = 13;
    expect(dpc.read(SOUND)).toBe(4);
  });

  it('adds the voices, 4, 5 and 6 loud', () => {
    const { dpc } = chip();
    voice(dpc, 5, 9, 1);
    expect(dpc.read(SOUND)).toBe(4);
    voice(dpc, 6, 9, 1);
    expect(dpc.read(SOUND)).toBe(9);
    voice(dpc, 7, 9, 1);
    expect(dpc.read(SOUND)).toBe(15);
    dpc.write(HIGH + 6, 0);
    expect(dpc.read(SOUND), 'one that is only a fetcher is silent').toBe(10);
  });

  it('leaves the other fetchers to be counted by reads, and is not counted by them', () => {
    const { dpc, at } = chip();
    voice(dpc, 7, 200, 100);
    point(dpc, 0, 0x45);
    reads(dpc, DATA + 7, 5);
    expect(dpc.peek(DATA + 7)).toBe(200);
    at.cycles += 50;
    expect(dpc.read(DATA)).toBe(0x45);
    expect(dpc.peek(DATA + 7)).toBe(150);
  });
});

describe('the cartridge it is in', () => {
  function fit(): Atari2600Cartridge {
    const cart = new Atari2600Cartridge();
    cart.insert(Uint8Array.from({ length: 10 * K }, (_, i) => i >> 10), 'test', 'dpc', 0);
    return cart;
  }

  it('switches its 8K of program as an F8 board does', () => {
    const cart = fit();
    expect(cart.banksInUse).toBe('0 of 2');
    cart.read(0x1FF9, 0);
    expect(cart.peek(0x1200, 0)).toBe(4);
    cart.read(0x1FF8, 0);
    expect(cart.peek(0x1200, 0)).toBe(0);
  });

  it('comes up in the last bank of program, and not in the display data', () => {
    const cart = new Atari2600Cartridge();
    cart.insert(Uint8Array.from({ length: 10 * K + 255 }, (_, i) => i >> 10), 'test', 'dpc');
    expect(cart.peek(0x1FFC, 0)).toBe(7);
  });

  it('has the chip at the bottom of both banks, and program just above', () => {
    const cart = fit();
    for (const bank of [0x1FF8, 0x1FF9]) {
      cart.read(bank, 0);
      cart.write(0x1050, 0x00);
      cart.write(0x1058, 0x07);       // $700: 255 bytes from the image's start
      expect(cart.read(0x1008, 0), 'display data').toBe(8);
      expect(cart.read(0x1080, 0), 'program').toBe(bank === 0x1FF8 ? 0 : 4);
    }
  });
});
