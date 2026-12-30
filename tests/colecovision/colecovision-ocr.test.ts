/**
 * Colecovision screen-text OCR — VDP cell patterns matched against the BIOS
 * font. The BIOS itself can't ship with the tests, so a synthetic 8KB image
 * carries a font laid out like the real one: ASCII-ordered 8-byte glyphs from
 * 0x1D at glyph-0 address 0x14A3, 5 pixels wide, bottom row blank.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';
import { CV_FONT_BASE, findColecovisionFont } from '@/ocr/colecovision.ts';
import {
  CV_BORDER_LEFT, CV_BORDER_TOP, CV_SCREEN_WIDTH,
} from '@/machines/colecovision/constants.ts';

/** Glyphs copied from the real BIOS font for the characters the font finder
 *  scores on; every other code gets a distinct, dense generated glyph. */
const REAL_GLYPHS: Record<string, number[]> = {
  'A': [0x20, 0x50, 0x88, 0x88, 0xF8, 0x88, 0x88, 0x00],
  'B': [0xF0, 0x88, 0x88, 0xF0, 0x88, 0x88, 0xF0, 0x00],
  'E': [0xF8, 0x80, 0x80, 0xF0, 0x80, 0x80, 0xF8, 0x00],
  'M': [0x88, 0xD8, 0xA8, 0xA8, 0x88, 0x88, 0x88, 0x00],
  '0': [0x70, 0x88, 0x98, 0xA8, 0xC8, 0x88, 0x70, 0x00],
  '8': [0x70, 0x88, 0x88, 0x70, 0x88, 0x88, 0x70, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x20, 0x00],
  ',': [0x00, 0x00, 0x00, 0x00, 0x20, 0x20, 0x40, 0x00],
  '-': [0x00, 0x00, 0x00, 0xF8, 0x00, 0x00, 0x00, 0x00],
  ' ': [0, 0, 0, 0, 0, 0, 0, 0],
};

function glyphFor(code: number): number[] {
  const real = REAL_GLYPHS[String.fromCharCode(code)];
  if (real) return real;
  // Two rows encode the code (unique); the rest keep the glyph dense.
  return [(code & 0x1F) << 3, ((code >> 5) | 0x10) << 3, 0xF8, 0x88, 0xA8, 0x88, 0xF8, 0x00];
}

function fontRom(base = CV_FONT_BASE): Uint8Array {
  const rom = new Uint8Array(0x2000);
  rom.set([0xF3, 0x76]);   // DI; HALT — a frame runs without touching the VDP
  for (let code = 0x1D; code <= 0x7F; code++) rom.set(glyphFor(code), base + code * 8);
  return rom;
}

function glyph(ch: string): number[] { return glyphFor(ch.charCodeAt(0)); }

describe('findColecovisionFont', () => {
  it('finds the font at its BIOS address', () => {
    expect(findColecovisionFont(fontRom())).toBe(CV_FONT_BASE);
  });

  it('finds a relocated font at the right byte alignment', () => {
    expect(findColecovisionFont(fontRom(0x0100))).toBe(0x0100);
  });

  it('reports -1 when the ROM holds no font', () => {
    expect(findColecovisionFont(new Uint8Array(0x2000))).toBe(-1);
  });
});

describe('Colecovision OCR', () => {
  let m: ColecovisionMachine;

  const reg = (n: number, v: number): void => {
    m.cpu.portOut(0xBF, v);
    m.cpu.portOut(0xBF, 0x80 | n);
  };

  /** Graphics II with full-size tables: patterns 0x0000, colours 0x2000,
   *  names 0x1800; display on; black backdrop. */
  function graphics2(): void {
    reg(0, 0x02);
    reg(1, 0xC0);
    reg(2, 0x06);
    reg(3, 0xFF);
    reg(4, 0x03);
    reg(7, 0x01);
  }

  /** Graphics II: define pattern `name` in every third with `bytes` and one
   *  colour byte on each line. */
  function definePattern(name: number, bytes: number[], colour = 0xF1): void {
    for (let third = 0; third < 3; third++) {
      const n = (third << 8) + name;
      m.vdp.vram.set(bytes, n * 8);
      m.vdp.vram.fill(colour, 0x2000 + n * 8, 0x2000 + n * 8 + 8);
    }
  }

  /** Graphics II: load the font at its ASCII codes, as the BIOS LOAD_ASCII does. */
  function loadAscii(): void {
    for (let code = 0x1D; code <= 0x7E; code++) definePattern(code, glyphFor(code));
  }

  function print(row: number, col: number, codes: number[] | string, cols = 32): void {
    const bytes = typeof codes === 'string' ? [...codes].map(c => c.charCodeAt(0)) : codes;
    m.vdp.vram.set(bytes, 0x1800 + row * cols + col);
  }

  beforeEach(() => {
    m = new ColecovisionMachine('colecovision');
    m.loadROM(fontRom());
    m.vdp.vram.fill(0);
    m.vdp.vram.fill(0x20, 0x1800, 0x1800 + 768);
  });

  it('reads BIOS-font text in Graphics II', () => {
    graphics2();
    loadAscii();
    print(2, 3, 'HELLO, CV!');
    print(23, 0, '0.8-AB');
    const text = m.ocrScreenForMcp();
    const lines = text.split('\n');
    expect(lines[2]).toBe('   HELLO, CV!');
    expect(lines[23]).toBe('0.8-AB');
    expect(lines).toHaveLength(24);
  });

  it('recognises glyphs by pattern, whatever name code holds them', () => {
    graphics2();
    definePattern(0x80, glyph('M'));
    definePattern(0x81, glyph('E'));
    print(5, 10, [0x81, 0x80]);
    expect(m.ocrScreenForMcp().split('\n')[5]).toBe('          EM');
  });

  it('leaves unrecognised and blank cells as spaces', () => {
    graphics2();
    definePattern(0x90, [0xFF, 0x81, 0x81, 0x81, 0x81, 0x81, 0x81, 0xFF]);   // a box tile
    definePattern(0x91, [0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF, 0xFF]);   // solid
    print(0, 0, [0x90, 0x91, 0x90]);
    expect(m.ocrScreenForMcp()).toBe('');
  });

  it('reads inverse video and reports its swapped ink and paper', () => {
    graphics2();
    definePattern(0x40, glyph('A').map(b => ~b & 0xFF), 0x4F);   // dark blue on white
    print(0, 0, [0x40]);
    const styled = m.ocrScreenStyled();
    expect(styled.text.split('\n')[0].trimEnd()).toBe('A');
    expect(styled.mask[0]).toBe(true);
    expect(styled.paper![0]).toBe(0x4);
  });

  it('matches a glyph shifted one pixel right', () => {
    graphics2();
    definePattern(0x40, glyph('B').map(b => b >> 1));
    print(0, 0, [0x40]);
    expect(m.ocrScreenForMcp()).toBe('B');
  });

  it('tolerates a stray pixel on a dense glyph but not on a sparse one', () => {
    graphics2();
    const a = glyph('A');
    a[7] = 0x80;
    definePattern(0x40, a);
    const dot = glyph('.');
    dot[0] = 0x80;
    definePattern(0x41, dot);
    print(0, 0, [0x40, 0x41]);
    expect(m.ocrScreenForMcp()).toBe('A');
  });

  it('ignores text drawn in its paper colour', () => {
    graphics2();
    definePattern(0x40, glyph('A'), 0x55);
    definePattern(0x41, glyph('B'), 0x10);     // transparent paper → black backdrop
    print(0, 0, [0x40, 0x41]);
    expect(m.ocrScreenForMcp()).toBe('');
  });

  it('reads nothing while the display is blanked', () => {
    graphics2();
    loadAscii();
    print(0, 0, 'ABE');
    reg(1, 0x80);
    expect(m.ocrScreenForMcp()).toBe('');
  });

  it('reads Graphics I text through the colour-group table', () => {
    reg(0, 0x00);
    reg(1, 0xC0);
    reg(2, 0x06);        // names 0x1800
    reg(3, 0x80);        // colours 0x2000
    reg(4, 0x00);        // patterns 0x0000
    reg(7, 0x01);
    for (let code = 0x1D; code <= 0x7E; code++) m.vdp.vram.set(glyphFor(code), code * 8);
    m.vdp.vram.fill(0xF1, 0x2000, 0x2020);
    print(1, 1, 'MAB0');
    expect(m.ocrScreenForMcp().split('\n')[1]).toBe(' MAB0');
  });

  it('reads Text mode on the 40-column grid', () => {
    reg(0, 0x00);
    reg(1, 0xD0);        // display on + M1 (text)
    reg(2, 0x06);
    reg(4, 0x00);
    reg(7, 0xF1);
    for (let code = 0x1D; code <= 0x7E; code++) m.vdp.vram.set(glyphFor(code), code * 8);
    m.vdp.vram.fill(0x20, 0x1800, 0x1800 + 960);
    print(0, 36, 'BEAM', 40);
    expect(m.ocrScreenForMcp()).toBe('                                    BEAM');
    expect(m.ocrScreenStyled().cols).toBe(40);
  });

  it('reports no text in Multicolor mode', () => {
    reg(1, 0xC8);        // display on + M2 (multicolor)
    expect(m.ocrScreenForMcp()).toBe('(multicolor mode — no text)');
    expect(m.ocrScreenStyled().mask).toEqual([]);
  });

  it('builds coloured, escaped HTML for the TEXT overlay', () => {
    graphics2();
    loadAscii();
    definePattern(0x80, glyph('M'), 0x81);   // medium red on black
    print(0, 0, 'A<B');
    print(0, 4, [0x80]);
    const html = m.ocrScreenStyled().html.split('\n')[0].trimEnd();
    expect(html).toMatch(/^<span style="color:#[0-9a-f]{6}">A&lt;B<\/span> <span style="color:#[0-9a-f]{6}">M<\/span>$/);
  });

  it('the TEXT overlay blanks matched cells to their paper colour', () => {
    graphics2();
    definePattern(0x40, glyph('M'), 0xF4);     // white on dark blue
    print(0, 1, [0x40]);
    m.tick();
    const pal = m.vdp.palette;
    const at = (x: number, y: number): number =>
      m.pixels[((CV_BORDER_TOP + y) * CV_SCREEN_WIDTH + CV_BORDER_LEFT + x) * 4]
      | (m.pixels[((CV_BORDER_TOP + y) * CV_SCREEN_WIDTH + CV_BORDER_LEFT + x) * 4 + 1] << 8)
      | (m.pixels[((CV_BORDER_TOP + y) * CV_SCREEN_WIDTH + CV_BORDER_LEFT + x) * 4 + 2] << 16);
    expect(at(8, 0)).toBe(pal[0xF] & 0xFFFFFF);            // 'M' top-left pixel is ink

    const out = m.services.probe.transcribe.run();
    expect(out.text.split('\n')[0].trimEnd()).toBe(' M');
    for (let y = 0; y < 8; y++) {
      for (let x = 8; x < 16; x++) expect(at(x, y)).toBe(pal[0x4] & 0xFFFFFF);
    }
  });

  it('serves the MCP ocr tool through the debug service', () => {
    graphics2();
    loadAscii();
    print(0, 0, 'MAB');
    expect(m.services.debug.ocr()).toBe('MAB');
  });
});
