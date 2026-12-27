/**
 * NC100 screen reading, against a made-up font drawn dot by dot into the display
 * here, and then against the real firmware where its ROM is in the cache.
 */

import { existsSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import {
  NC100_BOLD, NC100_FONT_OFFSET, NC100_INVERSE, NC100_ITALIC, NC100_UNDERLINE,
  nc100CellsHtml, nc100CellsText, nc100Font, nc100ScreenCells,
} from '@/ocr/nc100.ts';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { NC100_KEYS } from '@/machines/nc100/nc100-keyboard.ts';
import { NC100_LCD_OFF, NC100_LCD_ON, NC100_ROM_SIZE } from '@/machines/nc100/constants.ts';

/** The eight rows of a made-up character, dots in bits 5-0. No two are alike,
 *  and the bold one has a row more ink. */
function glyph(code: number, bold = false): number[] {
  if (code === 0x20) return [0, 0, 0, 0, 0, 0, 0, 0];
  return [0x0c, code >> 3, code & 7, bold ? 0x1e : 0, 0x04, 0x02 | (code & 1) << 3, 0x04, 0];
}

function fontRom(): Uint8Array {
  const rom = new Uint8Array(NC100_ROM_SIZE);
  for (let code = 0; code < 256; code++) {
    rom.set(glyph(code).map(r => r << 2), NC100_FONT_OFFSET + code * 8);
    rom.set(glyph(code, true).map(r => r << 2), NC100_FONT_OFFSET + 0x800 + code * 8);
  }
  return rom;
}

/** Set the dots of one cell in a display 64 bytes wide starting at `start`. */
function plot(ram: Uint8Array, start: number, row: number, col: number, rows: number[]): void {
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 6; x++) {
      const px = col * 6 + x;
      const at = start + (row * 8 + y) * 64 + Math.floor(px / 8);
      const mask = 0x80 >> (px % 8);
      if (rows[y] & (0x20 >> x)) ram[at] |= mask; else ram[at] &= ~mask;
    }
  }
}

function print(ram: Uint8Array, start: number, row: number, col: number, text: string, change = (r: number[]) => r, bold = false): void {
  [...text].forEach((ch, i) => plot(ram, start, row, col + i, change(glyph(ch.charCodeAt(0), bold))));
}

const font = nc100Font(fontRom())!;
const START = 0x3000;

describe('NC100 OCR', () => {
  it('reads text in every column of the grid', () => {
    const ram = new Uint8Array(0x10000);
    const line = Array.from({ length: 80 }, (_, i) => String.fromCharCode(0x21 + i)).join('');
    print(ram, START, 0, 0, line);
    print(ram, START, 7, 79, 'z');
    const text = nc100CellsText(nc100ScreenCells(ram, START, font)).split('\n');
    expect(text[0]).toBe(line);
    expect(text[7]).toBe(' '.repeat(79) + 'z');
  });

  it.each([
    ['bold', NC100_BOLD, (r: number[]) => r],
    ['italic', NC100_ITALIC, (r: number[]) => r.map((v, y) => (y >= 4 ? v << 1 & 0x3f : v))],
    ['underlined', NC100_UNDERLINE, (r: number[]) => [...r.slice(0, 7), 0x3f]],
    ['inverse', NC100_INVERSE, (r: number[]) => r.map(v => v ^ 0x3f)],
  ])('reads %s text and says so', (_name, style, change) => {
    const ram = new Uint8Array(0x10000);
    print(ram, START, 2, 5, 'Word', change, style === NC100_BOLD);
    const cells = nc100ScreenCells(ram, START, font);
    expect(cells.chars.slice(165, 169).join('')).toBe('Word');
    expect([...cells.styles.slice(164, 170)]).toEqual([0, style, style, style, style, 0]);
  });

  it('carries an underline across a space, and still reads an underscore on its own', () => {
    // The real font's underscore is the bottom row alone.
    const rom = fontRom();
    rom.set([0, 0, 0, 0, 0, 0, 0, 0xfc], NC100_FONT_OFFSET + 0x5f * 8);
    const own = nc100Font(rom)!;
    const ram = new Uint8Array(0x10000);
    const underline = (r: number[]) => [...r.slice(0, 7), 0x3f];
    print(ram, START, 0, 0, 'a b', underline);
    plot(ram, START, 1, 0, [0, 0, 0, 0, 0, 0, 0, 0x3f]);
    expect(nc100CellsText(nc100ScreenCells(ram, START, own))).toBe('a b\n_');
  });

  it('leaves a cell that is not text to the picture', () => {
    const ram = new Uint8Array(0x10000);
    plot(ram, START, 0, 1, [0x2a, 0x15, 0x2a, 0x15, 0x2a, 0x15, 0x2a, 0x15]);
    const cells = nc100ScreenCells(ram, START, font);
    expect(cells.mask.slice(0, 3)).toEqual([true, false, true]);
  });

  it('reads a rule as text but leaves it to the picture', () => {
    const ram = new Uint8Array(0x10000);
    print(ram, START, 0, 0, 'a\u00c4b');               // C4h is the horizontal rule in code page 437
    const cells = nc100ScreenCells(ram, START, font);
    expect(nc100CellsText(cells)).toBe('a─b');
    expect(cells.mask.slice(0, 3)).toEqual([true, false, true]);
    expect(nc100CellsHtml(cells, 'black', 'white').split('\n')[0]).toContain('>a b ');
  });

  it('escapes the text it puts in the overlay', () => {
    const ram = new Uint8Array(0x10000);
    print(ram, START, 0, 0, '<&>');
    expect(nc100CellsHtml(nc100ScreenCells(ram, START, font), 'black', 'white')).toContain('&lt;&amp;&gt;');
  });

  it('declines a ROM without the fonts', () => {
    expect(nc100Font(new Uint8Array(NC100_ROM_SIZE))).toBeNull();
    expect(nc100Font(new Uint8Array(NC100_ROM_SIZE).fill(0xff))).toBeNull();
    expect(nc100Font(new Uint8Array(0x8000))).toBeNull();
  });
});

describe('NC100 text overlay', () => {
  function shown() {
    const m = new Nc100Machine('nc100');
    m.loadROM(fontRom());
    m.cpu.portOut(0x00, START >> 8);                   // display at 3000h
    print(m.memory.ram, START, 0, 0, 'ab');
    print(m.memory.ram, START, 0, 2, 'c', r => r.map(v => v ^ 0x3f));
    m.drawScreen();
    return m;
  }
  const pixel = (m: Nc100Machine, x: number, y: number) => new Uint32Array(m.pixels.buffer, m.pixels.byteOffset)[y * 480 + x];

  it('paints text out of the picture, and puts it back afterwards', () => {
    const m = shown();
    const overlay = m.services.probe.transcribe!;
    const before = m.pixels.slice();
    overlay.activate();
    expect(overlay.run()).toMatchObject({ text: 'abc', grid: '80x8' });
    expect(pixel(m, 2, 0)).toBe(NC100_LCD_OFF);        // a dot of the a
    expect(pixel(m, 14, 0)).toBe(NC100_LCD_ON);        // a gap in the inverse c
    overlay.deactivate();
    expect(m.pixels).toEqual(before);
  });

  it('is black on white on a flat panel, as the picture is', () => {
    const m = shown();
    m.setFlatPanel(true);
    m.drawScreen();
    const { html } = m.services.probe.transcribe!.run();
    expect(html).toContain('rgb(0,0,0)');
    expect(html).toContain('rgb(255,255,255)');
    expect(pixel(m, 2, 0)).toBe(0xFFFFFFFF);           // a dot of the a
    expect(pixel(m, 14, 0)).toBe(0xFF000000);          // a gap in the inverse c
  });

  it('says so when the machine is off or the ROM has no fonts', () => {
    const off = shown();
    off.cpu.portOut(0x70, 0);
    expect(off.ocrScreenForMcp()).toMatch(/switched off/);
    expect(off.services.probe.transcribe!.run().text).toBe('');
    const blank = new Nc100Machine('nc100');
    expect(blank.ocrScreenForMcp()).toMatch(/OCR unavailable/);
  });
});

const ROM = 'mcp/.cache/nc100/nc100.rom';

describe.skipIf(!existsSync(ROM))('NC100 OCR of the A2 firmware', () => {
  it('reads the main menu', () => {
    const m = new Nc100Machine('nc100');
    m.loadROM(new Uint8Array(readFileSync(ROM)));
    m.clearBatteryRam();
    const run = (frames: number) => { for (let i = 0; i < frames; i++) m.tick(); };
    run(150);
    for (let i = 0; i < 2; i++) {
      m.keyboard.setCell(NC100_KEYS.Stop, true); run(4);
      m.keyboard.setCell(NC100_KEYS.Stop, false); run(15);
    }
    const text = m.ocrScreenForMcp();
    expect(text).toMatch(/^ {3}Amstrad NC100 /);
    expect(text).toMatch(/WORD PROCESSOR +CALCULATOR +DIARY \/ CLOCK/);
    expect(text).toMatch(/YELLOW & RED +YELLOW & GREEN +YELLOW & BLUE/);
  });
});
