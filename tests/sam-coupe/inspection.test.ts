import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { samListing, samVariables } from '@/basic/sam-coupe.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { samScreen } from '@/ocr/sam-coupe.ts';

function workspace() {
  const ram = Array.from({ length: 16 }, () => new Uint8Array(16384));
  function put(offset: number, ...bytes: number[]) {
    for (const b of bytes) { ram[offset >> 14][offset & 16383] = b; offset++; }
  }
  function pointer(address: number, offset: number) {
    put(address - 0x4000, offset >> 14, offset, 128 + ((offset >> 8) & 63));
  }
  return { ram, put, pointer };
}

describe('SAM BASIC physical workspace', () => {
  it('reads across pages, distinguishes FF function prefixes and skips embedded CRs in numeric data', () => {
    const { ram, put, pointer } = workspace();
    pointer(0x5a9f, 0x7ffd);
    pointer(0x5a87, 0x8050);
    put(0x7ffd, 0, 10, 13, 0, 0xbb, 49, 51, 14, 0, 0, 13, 0, 0, 43, 255, 0x3b, 13,
      1, 44, 4, 0, 0xb7, 0xbb, 0xff, 13, 255);
    expect(samListing(ram)).toEqual([
      { lineNumber: 10, text: 'PRINT 13+PI' }, { lineNumber: 300, text: 'REM {BB}{FF}' },
    ]);
  });

  it('leaves quoted tokens literal and stops on a truncated line or invalid page triple', () => {
    const { ram, put, pointer } = workspace();
    pointer(0x5a9f, 0x4000);
    pointer(0x5a87, 0x4040);
    put(0x4000, 0, 1, 5, 0, 0xbb, 34, 0xbb, 34, 13, 0, 2, 3, 0, 0xbb, 14, 13);
    expect(samListing(ram)).toEqual([{ lineNumber: 1, text: 'PRINT "{BB}"' }]);
    pointer(0x5a87, 0x40000);
    expect(samListing(ram)).toEqual([]);
  });

  it('follows high-byte links and decodes signed integers, a fraction, and a loop counter', () => {
    const { ram, put, pointer } = workspace();
    pointer(0x5a87, 0x5000);
    pointer(0x5a84, 0x5080);
    ram[1].fill(255, 0x1000, 0x1034);
    put(0x5000, 51, 0);
    put(0x5034, 0, 6, 0, 0, 255, 1, 0, 0,
      1, 7, 0, 98, 0x82, 0xa0, 0, 0, 0,
      0x40, 255, 255, 0, 255, 255, 255, 0, 0, 0, 255, 255, 0, 0, 0, 2, 0, 0);
    expect(samVariables(ram)).toEqual([
      { name: 'a', kind: 'number', value: '-65535' },
      { name: 'ab', kind: 'number', value: '-2.5' },
      { name: 'a', kind: 'for-next', value: '-1', detail: 'TO 65535 STEP 2' },
    ]);
  });

  it('uses the exact string length and array extents, stopping at a malformed dimension', () => {
    const { ram, put, pointer } = workspace();
    pointer(0x5a81, 0xbff1);
    pointer(0x5a93, 0xc080);
    put(0xbff1, 1, 99, ...Array(9).fill(0), 0, 2, 0, 104, 105,
      0x21, 97, ...Array(9).fill(0), 0, 45, 0, 2, 2, 0, 4, 0);
    put(0xc03c, 0x41, 115, ...Array(9).fill(0), 0, 9, 0, 2, 2, 0, 2, 0, 65, 66, 67, 68, 255);
    expect(samVariables(ram)).toEqual([
      { name: 'c$', kind: 'string', value: 'hi' },
      { name: 'a(2,4)', kind: 'array', detail: '[0, 0, 0, 0, 0, 0, 0, 0]' },
      { name: 's$(2,2)', kind: 'array', detail: '["AB", "CD"]' },
    ]);
    put(0xc03c + 15, 255, 255);
    expect(samVariables(ram)).toHaveLength(2);
  });
});

it('escapes overlay text, leaves multicolour graphics alone and never alters the source raster', () => {
  const pixels = new Uint8Array(624 * 288 * 4);
  const dots = new Uint32Array(pixels.buffer);
  const origin = 48 * 624 + 56;
  const font = new Uint8Array(768);
  const less = [0, 2, 4, 8, 16, 8, 4, 2];
  font.set(less, (60 - 32) * 8);
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 16; x++) {
      if (less[y] & (128 >> (x >> 1))) dots[origin + y * 624 + x] = 0xff0000ff;
    }
  }
  dots[origin + 16] = 0xff00ff00;
  dots[origin + 18] = 0xff0000ff;
  const result = samScreen(pixels, font, 4, true);
  expect(result.text).toBe('<');
  expect(result.html).toContain('&lt;');
  const clean = new Uint32Array(result.clean!.buffer);
  expect(clean[origin + 624 + 12]).toBe(0);
  expect(dots[origin + 624 + 12]).toBe(0xff0000ff);
  expect(clean[origin + 16]).toBe(0xff00ff00);
});

it('keeps a horizontal drawing intact while recognizing a standalone underscore', () => {
  const pixels = new Uint8Array(624 * 288 * 4);
  const dots = new Uint32Array(pixels.buffer);
  const line = (48 + 7) * 624 + 56 + 16;
  const font = new Uint8Array(768);
  font[(95 - 32) * 8 + 7] = 255;
  dots.fill(0xffffffff, line, line + 16);
  expect(samScreen(pixels, font, 4).text.trim()).toBe('_');
  dots.fill(0xffffffff, line - 4, line);
  const result = samScreen(pixels, font, 4, true);
  expect(result.text).toBe('');
  expect(new Uint32Array(result.clean!.buffer)[line]).toBe(0xffffffff);
});

const rom = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');
it.skipIf(!existsSync(rom))('inspects real MGT BASIC and its text in all four modes without paging', () => {
  const m = new SamCoupeMachine('sam-coupe', null, 512);
  m.loadROM(new Uint8Array(readFileSync(rom)));
  m.reset();
  m.runUntil(220);
  function type(text: string) {
    for (const c of text) {
      m.keyboard.charDown(c); m.runUntil(4);
      m.keyboard.charUp(c); m.runUntil(5);
    }
    m.runUntil(20);
  }
  type(' ');
  type('5 rem <>[]{}?\\\n');
  expect(m.services.inspect!.basicListing!()).toEqual([{ lineNumber: 5, text: 'REM <>[]{}?\\' }]);
  type('5\n');
  for (const line of ['10 print "hello"', '20 print sin(1)', 'let count=-2.5', 'let t$="ok"', 'dim a(2,4)', 'let a(2,3)=12']) {
    type(line + '\n');
  }
  for (const mode of [1, 2, 3, 4]) {
    type('mode ' + mode + '\n');
    type('list\n');
    m.runUntil(60);
    const text = m.services.debug.ocr();
    expect(text).toContain('10 PRINT "hello"');
    expect(text).toContain('20 PRINT SIN (1)');
    expect(text).toContain('0 OK');
    expect(m.services.probe.transcribe!.run().text).toBe(text);
  }
  // Top Gun uses compact text during FORMAT and double height for disk swaps.
  for (const [pitch, grid] of [[8, '32x24'], [10, '32x19'], [16, '32x12']] as const) {
    type('csize 8,' + pitch + '\n');
    type('cls:print "disk"\n');
    const result = m.services.probe.transcribe!.run();
    expect(result.grid).toBe(grid);
    expect(result.text.trim()).toMatch(/^disk\s+0 OK/);
  }
  m.memory.page(4, 7);
  expect(m.services.inspect!.basicListing!()).toEqual([
    { lineNumber: 10, text: 'PRINT "hello"' }, { lineNumber: 20, text: 'PRINT SIN (1)' },
  ]);
  expect(m.services.inspect!.basicVars!()).toEqual(expect.arrayContaining([
    { name: 'count', kind: 'number', value: '-2.5' },
    { name: 't$', kind: 'string', value: 'ok' },
    { name: 'a(2,4)', kind: 'array', detail: '[0, 0, 0, 0, 0, 0, 12, 0]' },
  ]));
  expect([...m.memory.pages]).toEqual([-1, 5, 7, 8]);
  m.destroy();
}, 20000);
