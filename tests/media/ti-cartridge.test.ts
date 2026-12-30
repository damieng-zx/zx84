/**
 * TI-99/4A cartridge files. The naming is TOSEC's and the FinalGROM 99's, the
 * RPK layout Ninerpedia's, and the header (>AA, first menu entry at 6: next,
 * start, name) TI's.
 */

import { describe, expect, it } from 'vitest';
import {
  isTiRpk, parseTiDumps, parseTiRpk, tiOnlyCartridge, tiPart, tiSiblings, type TiDump,
} from '@/media/cartridge/ti-cartridge.ts';

const K = 1024;
/** A chip dump with a menu entry at >6010 whose program is at >6020. */
function headed(size: number, program: readonly number[], tag = 0): Uint8Array {
  const d = new Uint8Array(size);
  d.set([0xAA, 1, 0, 0, 0, 0, 0x60, 0x10], 0);
  d.set([0, 0, 0x60, 0x20, 1, 0x41], 0x10);
  d.set(program, 0x20);
  d[size - 1] = tag;
  return d;
}
const LWPI = [0x02, 0xE0, 0x83, 0x00];
/** GPL: ALL >20, clear the screen. Its bytes are also a TMS9900 opcode, SETO. */
const GPL = [0x07, 0x20, 0x04, 0x07];
const rom = (tag = 0, size = 8 * K): Uint8Array => headed(size, LWPI, tag);
const grom = (tag = 0, size = 24 * K): Uint8Array => headed(size, GPL, tag);
const plain = (size: number, tag: number): Uint8Array => new Uint8Array(size).fill(tag);
const file = (name: string, data: Uint8Array): TiDump => ({ name, data });

describe('raw dumps', () => {
  it.each([
    ['ROM by its program', 'GAME.bin', rom(), 8, 0],
    ['GROM by its program', 'GAME.bin', grom(0, 8 * K), 0, 8],
    ['24K, which no bank switching makes, is GROM', 'GAME.bin', grom(), 0, 24],
    ['a .c file is ROM', 'GAME.c', rom(), 8, 0],
    ['a .g file is GROM', 'GAME.g', grom(), 0, 24],
    ['a .g file with TMS9900 code in it is ROM', 'GAME.g', rom(), 8, 0],
  ] as const)('%s', (_what, name, data, romK, gromK) => {
    const c = parseTiDumps([file(name, data)]);
    expect([c.rom.length / K, c.grom.length / K, c.board, c.note]).toEqual([romK, gromK, 'standard', '']);
  });

  it('joins C, D and G files by the last letter of their names, in that order', () => {
    const c = parseTiDumps([file('GAMEG.BIN', grom(3)), file('GAMED.BIN', plain(8 * K, 2)), file('GAMEC.BIN', rom(1))]);
    expect([c.board, c.rom.length, c.rom[8 * K - 1], c.rom[8 * K], c.grom[24 * K - 1]]).toEqual(['paged', 16 * K, 1, 2, 3]);
  });

  it('a short first bank still leaves the second at 8K', () => {
    const c = parseTiDumps([file('XC.bin', rom(0, 4 * K)), file('XD.bin', plain(8 * K, 9))]);
    expect([c.rom.length, c.rom[4 * K], c.rom[8 * K]]).toEqual([16 * K, 0, 9]);
  });

  it.each([
    ['Game3.bin', 'inverted'], ['Game9.bin', 'inverted'], ['Game8.bin', 'paged'], ['Game.bin', 'paged'],
  ])('%s of 16K is %s', (name, board) => {
    const data = new Uint8Array(16 * K);
    data.set(rom(), 0);
    data.set(rom(), 8 * K);
    expect(parseTiDumps([file(name, data)]).board).toBe(board);
  });

  it('finds banks in reverse order by the only one with a header being last', () => {
    const data = new Uint8Array(32 * K);
    data.set(rom(), 24 * K);
    expect(parseTiDumps([file('Game.bin', data)]).board).toBe('inverted');
  });

  it('knows Mini Memory, and keeps the RAM a dump of its whole 8K has', () => {
    const g = grom(0, 8 * K);
    g.set(Array.from('EASY BUG', ch => ch.charCodeAt(0)), 0x40);
    const r = new Uint8Array(8 * K).fill(0x11, 0, 4 * K).fill(0x22, 4 * K);
    const c = parseTiDumps([file('MINIC.bin', r), file('MINIG.bin', g)]);
    expect([c.board, c.rom.length, c.rom[0], c.ram?.length, c.ram?.[0]]).toEqual(['minimem', 4 * K, 0x11, 4 * K, 0x22]);
  });

  it('says what is missing', () => {
    expect(parseTiDumps([file('Game (Part 2 of 3).g', grom())]).note).toContain('part 1 and 3 of 3');
    expect(parseTiDumps([file('GAMED.d', plain(8 * K, 1))]).note).toContain('C file');
    expect(parseTiDumps([file('GAMEC.c', plain(8 * K, 1))]).note).toContain('GROM file');
  });

  it.each([
    ['nothing', []], ['an empty file', [file('a.c', new Uint8Array(0))]],
    ['41K of GROM', [file('a.g', grom(0, 41 * K))]], ['two GROMs', [file('a.g', grom()), file('b.g', grom())]],
    ['over 2M of ROM', [file('a.c', rom(0, 2048 * K + 8 * K))]],
  ] as const)('refuses %s', (_what, files) => { expect(() => parseTiDumps(files)).toThrow(); });
});

describe('names', () => {
  it('reads TOSEC\'s part numbers', () => {
    expect(tiPart('x/Alpiner (1982)(TI)(Part 2 of 3)[PHM 3056].d')).toEqual({ title: 'Alpiner (1982)(TI)[PHM 3056]', part: 2, of: 3 });
    expect(tiPart('Alpiner.g')).toEqual({ title: 'Alpiner', part: 1, of: 1 });
  });

  it('finds a cartridge\'s other files among many, and no one else\'s', () => {
    const all = ['AC.bin', 'AG.bin', 'BC.bin', 'Lone.g', 'T (Part 1 of 2).g', 'T (Part 2 of 2).c', 'read.txt'].map(n => file(n, rom()));
    const names = (n: string): string[] => tiSiblings(all, n).map(f => f.name);
    expect(names('AC.bin')).toEqual(['AC.bin', 'AG.bin']);
    expect(names('T (Part 2 of 2).c')).toEqual(['T (Part 1 of 2).g', 'T (Part 2 of 2).c']);
    expect(names('Lone.g')).toEqual(['Lone.g']);
  });

  it('the one cartridge in an archive, without a chip\'s second version', () => {
    const only = (...names: string[]) => tiOnlyCartridge(names.map(n => file(n, rom())))?.map(f => f.name) ?? null;
    // As TOSEC packs Extended BASIC.
    expect(only('XB (File 1 of 2)[PHM 3026].c', 'XB (File 2 of 2)[PHM 3026][h].g', 'XB (File 2 of 2)[PHM 3026].g'))
      .toEqual(['XB (File 1 of 2)[PHM 3026].c', 'XB (File 2 of 2)[PHM 3026].g']);
    expect(only('AC.bin', 'AG.bin', 'read.txt')).toEqual(['AC.bin', 'AG.bin']);
    expect(only('AC.bin', 'AG.bin', 'Lone.g')).toBeNull();
    expect(only('One [a].g', 'One.g')).toBeNull();
    expect(only('read.txt')).toBeNull();
  });
});

describe('RPK', () => {
  const xml = (type: string, sockets: string): Uint8Array => new TextEncoder().encode(`<?xml version="1.0"?>
    <romset version="1.0"><resources><rom id="r1" file="c.bin"/><rom id='r2' file='d.bin'/><rom id="g" file="g.bin"/><ram id="m" type="persistent" store="x.nv" length="4096"/></resources>
    <!-- <pcb type="super"> --><configuration><pcb type="${type}">${sockets}</pcb></configuration></romset>`);
  const all = '<socket id="rom_socket" uses="r1"/><socket id="rom2_socket" uses="r2"/><socket id="grom_socket" uses="g"/>';
  const pack = (type: string, sockets = all): TiDump[] =>
    [file('layout.xml', xml(type, sockets)), file('c.bin', rom(1)), file('d.bin', plain(8 * K, 2)), file('g.bin', grom(3))];

  it('puts each file in the socket the layout gives it', () => {
    expect(isTiRpk(pack('paged'))).toBe(true);
    const c = parseTiRpk(pack('paged'));
    expect([c.board, c.rom.length, c.rom[8 * K - 1], c.rom[8 * K], c.grom[24 * K - 1]]).toEqual(['paged', 16 * K, 1, 2, 3]);
  });

  it('a socket not filled is not an error, but a file that is not there is', () => {
    expect(parseTiRpk(pack('standard', '<socket id="grom_socket" uses="g"/>')).rom.length).toBe(0);
    expect(() => parseTiRpk(pack('paged').filter(f => f.name !== 'd.bin'))).toThrow(/d\.bin/);
  });

  it.each(['pagedcru', 'super', 'toString'])('refuses the %s board, by name', type => {
    expect(() => parseTiRpk(pack(type))).toThrow(type);
  });
});
