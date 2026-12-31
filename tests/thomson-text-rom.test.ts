/**
 * The text reader and the BASIC listing on the Thomsons' own ROMs, against what
 * the machine was asked to print and against its own LIST. Skipped where the
 * ROMs are not in `mcp/.cache/thomson/`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ACTIVE_LINES, ACTIVE_WIDTH, BORDER_LEFT, BORDER_TOP, SCREEN_WIDTH } from '@/machines/thomson/constants.ts';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';

const file = (name: string) => join(process.cwd(), 'mcp', '.cache', 'thomson', name);
const read = (name: string) => new Uint8Array(readFileSync(file(name)));

const MACHINES = [
  { name: 'MO5', roms: ['mo5.rom'], double: false },
  { name: 'TO7/70', roms: ['to770.rom', 'to7-basic.rom'], double: true },
];

describe.each(MACHINES.map((x) => ({ ...x, have: x.roms.every((rom) => existsSync(file(rom))) })))(
  '$name text', { timeout: 30_000 }, ({ name, roms, have, double }) => {
    let m: Mo5Machine | To770Machine;

    function type(text: string, frames = 20): void {
      m.typeText(text);
      for (let i = 0; m.pasteRemaining > 0 && i < 20_000; i++) m.tick();
      m.runUntil(frames);
    }
    const rows = () => m.ocrScreenStyled().text.split('\n');
    /** The rows after the one that says LIST, without the prompt and the cursor. */
    const listed = () => {
      const all = rows();
      const from = all.findIndex((row) => row.trimEnd() === 'LIST') + 1;
      expect(from).toBeGreaterThan(0);
      return all.slice(from).filter((row) => !/^(OK)?_? *$/.test(row));
    };

    beforeEach((ctx) => {
      if (!have) ctx.skip();
      m = name === 'MO5' ? new Mo5Machine() : new To770Machine();
      m.loadROM(read(roms[0]));
      if (m instanceof To770Machine) m.insertCartridge(read(roms[1]), '');
      m.reset();
      m.runUntil(100);
      if (m instanceof To770Machine) type('1', 100);
    });
    afterEach(() => m?.destroy());

    it('types and reads accented letters', () => {
      type('CLS\nREM éèùçà\n');
      expect(rows().map((row) => row.trimEnd())).toContain('REM éèùçà');
    });

    it('lists a program as the machine does', () => {
      type([
        'NEW',
        '10 DIM K(2,3):IFA=1THENPRINT"Z:ELSE"ELSEGOTO40',
        '20 FORI=1TO9STEP2:NEXT:REM GO TO é \'X',
        '30 \' HI: ELSE',
        '40 X=-1.5E-3:PRINTCHR$(65)+HEX$(255);:GOSUB60:ONAGOTO60,70',
        '60 POKE&H4000,PEEK(9)AND7:RETURN',
        'CLS', 'LIST', ''].join('\n'), 60);
      const mine = m.services.inspect!.basicListing!();
      expect(mine.map((line) => line.lineNumber)).toEqual([10, 20, 30, 40, 60]);
      const wrapped = mine.flatMap(({ lineNumber, text }) =>
        `${lineNumber} ${text}`.match(/.{1,40}/g)!.map((part) => part.padEnd(40)));
      expect(listed()).toEqual(wrapped);
    });

    it('lists tokens in strings and remarks as the machine does', () => {
      type('NEW\n10 REM@BCDEF\n20 A$="@BCDEF"\n', 30);
      const mem = m.memory.snapshot();
      const start = mem.findIndex((v, i) => v === 0x8C && mem[i + 1] === 0x40 && mem[i + 2] === 0x42) + 1;
      const second = mem.indexOf(0x40, start + 1);
      const odd = [0x81, 0x3A, 0x8F, 0x8D, 0xFF, 0x90];
      type(`FORI=0TO5:READV:POKE${start}+I,V:POKE${second}+I,V:NEXT\n30 DATA ${odd.join(',')}\n`);
      type(`FORI=0TO5:READV:POKE${start}+I,V:POKE${second}+I,V:NEXT\nCLS\nLIST\n`, 60);
      const mine = m.services.inspect!.basicListing!();
      expect(mine.slice(0, 2).map((line) => line.text)).toEqual(["REMFORELSE'EOF", "A$=\"FORELSE'EOF\""]);
      expect(listed().map((row) => row.trimEnd())).toEqual(mine.map((line) => `${line.lineNumber} ${line.text}`));
    });

    it('finds the variables a program left', () => {
      type(`CLEAR\nAB=1/3:N%=-7:S$="A,B":Z=0:DIM Q(4,2)\n${double ? 'D#=1#/3\n' : ''}`, 40);
      const vars = m.services.inspect!.basicVars!();
      expect(vars.map((v) => [v.name, v.kind === 'array' ? v.kind : v.value])).toEqual([
        ['AB', '.333333'], ['N%', '-7'], ['S$', 'A,B'], ['Z', '0'],
        ...(double ? [['D#', '.3333333333333333']] : []), ['Q(4,2)', 'array'],
      ].sort((a, b) => Number(a[1] === 'array') - Number(b[1] === 'array')));
    });

    it('takes the letters off the picture for the text overlay, and nothing else', () => {
      type('CLS\nCOLOR 1,3\nPRINT "ABC"\n');
      const result = m.ocrScreenStyled();
      const at = result.text.replace(/\n/g, '').indexOf('ABC', result.text.replace(/\n/g, '').indexOf('PRINT') + 12);
      expect(at).toBeGreaterThan(0);
      const pixel = (x: number, y: number) => m.gate.pixels32[(BORDER_TOP + y) * SCREEN_WIDTH + BORDER_LEFT + x];
      const colours = (cell: number) => {
        const seen = new Set<number>();
        for (let i = 0; i < 64; i++) seen.add(pixel((cell % 40) * 8 + (i & 7), Math.floor(cell / 40) * 8 + (i >> 3)));
        return seen;
      };
      expect([...colours(at)]).toHaveLength(2);
      // Colour 3, yellow, which only the printed cells have for paper.
      const YELLOW = 0xFF00FFFF;
      expect(colours(at + 3).has(YELLOW)).toBe(false);
      const before = m.gate.pixels32.slice();
      m.blankCells(result);
      expect([0, 1, 2].map((i) => [...colours(at + i)])).toEqual([[YELLOW], [YELLOW], [YELLOW]]);
      const changed = [...m.gate.pixels32.keys()].filter((i) => m.gate.pixels32[i] !== before[i]);
      for (const i of changed) {
        const x = i % SCREEN_WIDTH - BORDER_LEFT, y = Math.floor(i / SCREEN_WIDTH) - BORDER_TOP;
        expect(x >= 0 && x < ACTIVE_WIDTH && y >= 0 && y < ACTIVE_LINES && result.mask[(y >> 3) * 40 + (x >> 3)]).toBe(true);
      }
    });
  });
