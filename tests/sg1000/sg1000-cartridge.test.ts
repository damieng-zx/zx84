/**
 * Cartridge boards and the memory map, against MAME's software lists (which
 * board each title is on) and Charles MacDonald's SC-3000H notes (the map, the
 * open bus).
 */

import { describe, expect, it } from 'vitest';
import { detectSgBoard, hasTablet, sgCartridgeImage } from '@/machines/sg1000/cartridge.ts';
import { Sg1000Memory } from '@/machines/sg1000/sg1000-memory.ts';
import { rom } from './helpers.ts';

/** `n` copies of LD (addr),A. */
const stores = (addr: number, n: number): number[] =>
  Array.from({ length: n }, () => [0x32, addr & 0xFF, addr >> 8]).flat();

describe('SG-1000 cartridge board detection', () => {
  it('takes an ordinary ROM as a plain board', () => {
    expect(detectSgBoard(new Uint8Array(0x8000))).toBe('plain');
  });

  it('knows The Castle and BASIC Level III by the text in them', () => {
    expect(detectSgBoard(rom(0x8000, { 0x1CC3: 'ASCII 1986' }))).toBe('castle');
    expect(detectSgBoard(rom(0x8000, { 0x6A20: 'SC-3000 BASIC Level 3 ver 1.0' }))).toBe('basic3');
  });

  it('tells the two Taiwanese boards by where the code stores', () => {
    expect(detectSgBoard(rom(0x8000, { 0x100: stores(0x2100, 11) }))).toBe('taiwan-a');
    expect(detectSgBoard(rom(0x8000, { 0x100: stores(0xE000, 11) }))).toBe('taiwan-b');
  });

  it('needs the 2000-3FFF gap, enough stores and 32K for a Taiwanese board', () => {
    expect(detectSgBoard(rom(0x8000, { 0x100: stores(0xE000, 10) }))).toBe('plain');
    expect(detectSgBoard(rom(0x8000, { 0x100: stores(0xE000, 11), 0x3FFF: [0] }))).toBe('plain');
    expect(detectSgBoard(rom(0x4000, { 0x100: stores(0xE000, 11) }))).toBe('plain');
  });

  it('does not count stores to the machine\'s own first 4K at C000', () => {
    expect(detectSgBoard(rom(0x8000, { 0x100: stores(0xC000, 40) }))).toBe('plain');
  });

  it('leaves the 32K Lode Runner on a plain board', () => {
    const image = rom(0x8000, { 0x100: stores(0xE000, 20), 0x226C: 'LICENSEDFROMBRODERBUND@SOFTWARE@INC' });
    expect(detectSgBoard(image)).toBe('plain');
  });

  it('gives 8K at C000 to a program that opens with its stack at the top of it', () => {
    // DI : IM 1 : LD SP,DFE0, as the Fudebrowser programs do.
    expect(detectSgBoard(rom(0x8000, { 0: [0xF3, 0xED, 0x56, 0x31, 0xE0, 0xDF] }))).toBe('taiwan-b');
    expect(detectSgBoard(rom(0x8000, { 0: [0xF3, 0xED, 0x56, 0x31, 0xF0, 0xC3] }))).toBe('plain');
  });

  it('knows Terebi Oekaki, which has a drawing tablet', () => {
    expect(hasTablet(rom(0x2000, { 0x13B3: 'annakmn' }))).toBe(true);
    expect(hasTablet(new Uint8Array(0x2000))).toBe(false);
  });

  it('strips a copier header and refuses what cannot be a cartridge', () => {
    const headed = new Uint8Array(0x2200);
    headed[0x200] = 0xF3;
    expect(sgCartridgeImage(headed)?.length).toBe(0x2000);
    expect(sgCartridgeImage(headed)?.[0]).toBe(0xF3);
    expect(sgCartridgeImage(new Uint8Array(0))).toBeNull();
    expect(sgCartridgeImage(new Uint8Array(0xC000))?.length).toBe(0xC000);
    expect(sgCartridgeImage(new Uint8Array(0xC001))).toBeNull();   // too big, and no whole number of banks
  });
});

describe('SG-1000 memory', () => {
  /** Each byte of the image holds its own kilobyte's number. */
  const numbered = (size: number): Uint8Array => Uint8Array.from({ length: size }, (_, a) => a >> 10);

  it('repeats 1K of RAM through C000-FFFF on the console and 2K on the computer', () => {
    const console = new Sg1000Memory(false);
    console.writeByte(0xC000, 0x5A);
    expect([0xC400, 0xC800, 0xFC00].map(a => console.readByte(a))).toEqual([0x5A, 0x5A, 0x5A]);
    const computer = new Sg1000Memory(true);
    computer.writeByte(0xC000, 0x5A);
    expect([0xC400, 0xC800, 0xF800].map(a => computer.readByte(a))).toEqual([0, 0x5A, 0x5A]);
  });

  it('ignores writes to ROM, and does not let one show anywhere else', () => {
    const m = new Sg1000Memory(false);
    m.insertCartridge(numbered(0xC000));
    m.writeByte(0x0401, 0x77);
    expect(m.readByte(0x0401)).toBe(1);
    expect(m.readByte(0x0801)).toBe(2);
    expect(m.readByte(0xBFFF)).toBe(0x2F);
  });

  it('repeats a small ROM through the cartridge range', () => {
    const m = new Sg1000Memory(false);
    m.insertCartridge(numbered(0x2000));
    expect([0x0000, 0x2000, 0xA000].map(a => m.readByte(a))).toEqual([0, 0, 0]);
    expect(m.readByte(0x3FFF)).toBe(7);
  });

  it('reads an empty slot as the high byte of the address on the computer', () => {
    const m = new Sg1000Memory(true);
    expect([0x0000, 0x12FF, 0xBFFF].map(a => m.readByte(a))).toEqual([0x00, 0x12, 0xBF]);
    m.insertCartridge(numbered(0x8000));
    m.removeCartridge();
    expect(m.readByte(0x7F00)).toBe(0x7F);
  });

  it.each([
    // board, first address of its RAM, one repeat of it, one address past it
    ['othello', 0x8000, 0x9800, 0xA000],
    ['castle', 0x8000, null, 0xA000],
    ['music', 0x8000, null, 0xC000],
    ['taiwan-a', 0x2000, null, 0x4000],
    ['taiwan-b', 0xC000, 0xE000, null],
    ['basic3', 0x8000, null, null],
  ] as const)('puts the RAM of the %s board where it belongs', (board, first, repeat, past) => {
    const m = new Sg1000Memory(false);
    m.insertCartridge(numbered(0x8000), board);
    const before = past === null ? 0 : m.readByte(past);
    m.writeByte(first, 0xA5);
    expect(m.readByte(first)).toBe(0xA5);
    if (repeat !== null) expect(m.readByte(repeat)).toBe(0xA5);
    if (past !== null) expect(m.readByte(past)).toBe(before);
  });

  it('gives BASIC Level III 32K in a row, in place of the machine\'s RAM', () => {
    const m = new Sg1000Memory(true);
    m.insertCartridge(new Uint8Array(0x8000), 'basic3');
    for (let a = 0x8000; a < 0x10000; a += 0x400) m.writeByte(a, a >> 10);
    for (let a = 0x8000; a < 0x10000; a += 0x400) expect(m.readByte(a)).toBe(a >> 10);
    expect(m.workRam.every(v => v === 0)).toBe(true);
    expect(m.workRamReplaced).toBe(true);
  });

  it('gives a snapshot of what the CPU sees', () => {
    const m = new Sg1000Memory(true);
    m.insertCartridge(numbered(0x8000), 'othello');
    m.writeByte(0x8001, 0x11);
    m.writeByte(0xC001, 0x22);
    const all = m.snapshot();
    expect([all[0x0400], all[0x9801], all[0xF801]]).toEqual([1, 0x11, 0x22]);
  });
});
