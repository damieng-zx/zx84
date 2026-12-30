/**
 * Colecovision screen-text OCR.
 *
 * Unlike the MSX, a Colecovision game's name table carries no fixed character
 * encoding — text is whatever patterns the game loaded, placed at whatever
 * codes it chose, usually in Graphics II. So OCR works from the pixels: each
 * 8×8 cell's pattern is pulled straight from VRAM using the current mode's
 * addressing and matched against the BIOS font, which LOAD_ASCII copies into
 * the pattern table and most games print with.
 *
 * The BIOS font is ASCII-ordered 8-byte glyphs (5×7 in the top five bits):
 * 0x1D is ©, 0x1E-0x1F draw "TM", 0x20-0x7E are printable ASCII with small
 * capitals at the lowercase codes. Matching accepts inverse video, a glyph
 * shifted one pixel right, and a couple of stray pixels on dense glyphs.
 *
 * Consumed by the MCP `ocr` tool via `ColecovisionMachine.ocrScreenForMcp` and
 * by the TEXT overlay via `ocrStyled`.
 */

import type { VdpMode } from '@/cores/tms9918a.ts';
import type { OcrResult, OcrGridName } from '@/ocr/ocr.ts';

/** Address of glyph 0 in both the NTSC and PAL BIOS (the table itself starts
 *  at code 0x1D, 0x158B). */
export const CV_FONT_BASE = 0x14A3;

const FIRST_CODE = 0x1D;
const LAST_CODE = 0x7E;
const ROWS = 24;
const R1_BLANK = 0x40;

/** Font code → OCR character. The ™ pieces read as the letters they draw. */
function fontChar(code: number): string {
  if (code === 0x1D) return '©';
  if (code === 0x1E) return 'T';
  if (code === 0x1F) return 'M';
  return String.fromCharCode(code);
}

function popcount8(x: number): number {
  let n = 0;
  while (x) { n++; x &= x - 1; }
  return n;
}

/** Count of set pixels in the glyph at `base`, or -1 past the end of `rom`. */
function glyphPixels(rom: Uint8Array, base: number): number {
  if (base < 0 || base + 8 > rom.length) return -1;
  let n = 0;
  for (let i = 0; i < 8; i++) n += popcount8(rom[base + i]);
  return n;
}

/** Plausibility of `base` as the font's glyph-0 address: space blank, the
 *  low three columns clear throughout the ASCII range (glyphs are 5 wide),
 *  the bottom row blank on nearly every glyph (which pins the byte alignment),
 *  letters and digits well filled, punctuation sparse. */
function scoreFontBase(rom: Uint8Array, base: number): number {
  if (glyphPixels(rom, base + 0x20 * 8) !== 0) return 0;
  if (base + (LAST_CODE + 1) * 8 > rom.length) return 0;
  for (let code = 0x20; code <= LAST_CODE; code++) {
    const g = base + code * 8;
    for (let i = 0; i < 8; i++) if (rom[g + i] & 0x07) return 0;
  }
  let score = 1;
  let openBottom = 0;
  for (let code = 0x21; code <= LAST_CODE; code++) if (rom[base + code * 8 + 7] === 0) openBottom++;
  if (openBottom >= 0x50) score++;
  for (const code of [0x41, 0x42, 0x45, 0x4D, 0x30, 0x38]) {
    const n = glyphPixels(rom, base + code * 8);
    if (n >= 12 && n <= 22) score++;
  }
  for (const code of [0x2E, 0x2C, 0x2D]) {
    const n = glyphPixels(rom, base + code * 8);
    if (n >= 1 && n <= 5) score++;
  }
  return score;
}

/** Locate the BIOS font: the known address when it checks out, otherwise the
 *  best-scoring base anywhere in the ROM (a patched BIOS may move it), or -1. */
export function findColecovisionFont(rom: Uint8Array): number {
  const full = 11;
  if (scoreFontBase(rom, CV_FONT_BASE) === full) return CV_FONT_BASE;
  let best = -1, bestScore = 0;
  for (let base = -FIRST_CODE * 8; base + (LAST_CODE + 1) * 8 <= rom.length; base++) {
    const score = scoreFontBase(rom, base);
    if (score > bestScore) { best = base; bestScore = score; }
  }
  return bestScore >= full - 1 ? best : -1;
}

/** One font glyph variant to match against. */
interface Candidate {
  readonly bytes: Uint8Array;
  readonly pixels: number;
  readonly ch: string;
}

/** Match outcome for one cell pattern. */
interface Match {
  /** Recognised character, or null for blank / unrecognised cells. */
  readonly ch: string | null;
  /** The glyph matched with ink and paper swapped. */
  readonly inverse: boolean;
}

const NO_MATCH: Match = { ch: null, inverse: false };

/** Text grid for a VDP mode (text: 40 cols of 6px from x=8; Graphics I/II:
 *  32 cols of 8px), or null in Multicolor. */
export interface ColecovisionTextGrid {
  cols: number;
  cellWidth: number;
  xOffset: number;
  grid: OcrGridName;
}

export function colecovisionTextGrid(mode: VdpMode): ColecovisionTextGrid | null {
  if (mode === 'text') return { cols: 40, cellWidth: 6, xOffset: 8, grid: '40x24' };
  if (mode === 'graphics1' || mode === 'graphics2') return { cols: 32, cellWidth: 8, xOffset: 0, grid: '32x24' };
  return null;
}

/** Per-cell OCR result. */
interface Cell {
  ch: string | null;
  ink: number;
  paper: number;
}

function abgrToHex(abgr: number): string {
  const r = abgr & 0xFF, g = (abgr >>> 8) & 0xFF, b = (abgr >>> 16) & 0xFF;
  return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
}
function escapeHtml(ch: string): string {
  return ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '&' ? '&amp;' : ch;
}

export class ColecovisionScreenText {
  /** True while the TEXT overlay is showing (gates the per-frame OCR work). */
  active = false;
  activate(): void { this.active = true; }
  deactivate(): void { this.active = false; }

  /** Font candidates derived from `fontRom` (re-derived when the BIOS changes). */
  private fontRom: Uint8Array | null = null;
  private candidates: Candidate[] = [];
  /** Pattern → match, per column mask. Games reuse a few hundred patterns. */
  private readonly cache = new Map<string, Match>();

  private loadFont(rom: Uint8Array): void {
    if (rom === this.fontRom) return;
    this.fontRom = rom;
    this.cache.clear();
    this.candidates = [];
    const base = findColecovisionFont(rom);
    if (base < 0) return;
    for (let code = FIRST_CODE; code <= LAST_CODE; code++) {
      const glyph = rom.subarray(base + code * 8, base + code * 8 + 8);
      const pixels = glyphPixels(rom, base + code * 8);
      if (pixels === 0) continue;   // space — blank cells are handled up front
      const ch = fontChar(code);
      // As drawn, and one pixel to the right (fonts copied into 6-wide cells
      // or re-centred by a game).
      this.candidates.push({ bytes: glyph.slice(), pixels, ch });
      this.candidates.push({ bytes: glyph.map(b => b >> 1), pixels, ch });
    }
  }

  /** Match one 8-byte pattern. `colMask` is 0xFF for 8-pixel cells, 0xFC for
   *  Text mode's 6-pixel cells. */
  private match(pattern: Uint8Array, colMask: number): Match {
    let set = 0;
    for (let i = 0; i < 8; i++) set += popcount8(pattern[i] & colMask);
    const cellPixels = colMask === 0xFF ? 64 : 48;
    if (set === 0 || set === cellPixels) return NO_MATCH;   // blank either way round

    const key = String.fromCharCode(colMask, ...pattern);
    const hit = this.cache.get(key);
    if (hit) return hit;

    let best = NO_MATCH, bestDiff = Infinity;
    for (const cand of this.candidates) {
      // Dense glyphs tolerate a stray pixel or two; sparse ones must be exact.
      const allowed = Math.min(2, Math.floor(cand.pixels / 10));
      for (let inv = 0; inv < 2; inv++) {
        let diff = 0;
        for (let i = 0; i < 8 && diff <= allowed; i++) {
          const f = inv ? ~cand.bytes[i] : cand.bytes[i];
          diff += popcount8((pattern[i] ^ f) & colMask);
        }
        if (diff <= allowed && diff < bestDiff) {
          bestDiff = diff;
          best = { ch: cand.ch, inverse: inv === 1 };
          if (diff === 0) break;
        }
      }
      if (bestDiff === 0) break;
    }
    if (this.cache.size > 4096) this.cache.clear();
    this.cache.set(key, best);
    return best;
  }

  /** Recognise every cell of the current screen. */
  private scan(vram: Uint8Array, regs: Uint8Array, mode: VdpMode, rom: Uint8Array): { grid: ColecovisionTextGrid; cells: Cell[] } | null {
    const grid = colecovisionTextGrid(mode);
    if (!grid) return null;
    this.loadFont(rom);

    const backdrop = regs[7] & 0x0F;
    const displayOn = (regs[1] & R1_BLANK) !== 0;
    const nameBase = (regs[2] & 0x0F) << 10;
    const pattern = new Uint8Array(8);
    const cells: Cell[] = new Array(grid.cols * ROWS);

    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < grid.cols; col++) {
        const idx = row * grid.cols + col;
        const name = vram[(nameBase + row * grid.cols + col) & 0x3FFF];
        let fg: number, bg: number, colMask = 0xFF;

        if (mode === 'text') {
          const patBase = (regs[4] & 0x07) << 11;
          for (let line = 0; line < 8; line++) pattern[line] = vram[(patBase + name * 8 + line) & 0x3FFF];
          fg = (regs[7] >> 4) & 0x0F;
          bg = backdrop;
          colMask = 0xFC;
        } else if (mode === 'graphics1') {
          const patBase = (regs[4] & 0x07) << 11;
          for (let line = 0; line < 8; line++) pattern[line] = vram[(patBase + name * 8 + line) & 0x3FFF];
          const colByte = vram[((regs[3] << 6) + (name >> 3)) & 0x3FFF];
          fg = colByte >> 4;
          bg = colByte & 0x0F;
        } else {
          const patternNum = name + ((row >> 3) << 8);
          const patBase = (regs[4] & 0x04) << 11;
          const patMask = ((regs[4] & 0x03) << 8) | 0xFF;
          const colBase = (regs[3] & 0x80) << 6;
          const colMaskG2 = ((regs[3] & 0x7F) << 3) | 0x07;
          const patAddr = patBase + ((patternNum & patMask) << 3);
          const colAddr = colBase + ((patternNum & colMaskG2) << 3);
          // Graphics II colours are per line; read them from the first line
          // that draws anything.
          let colLine = -1;
          for (let line = 0; line < 8; line++) {
            pattern[line] = vram[(patAddr + line) & 0x3FFF];
            if (colLine < 0 && pattern[line] !== 0) colLine = line;
          }
          const colByte = vram[(colAddr + Math.max(colLine, 0)) & 0x3FFF];
          fg = colByte >> 4;
          bg = colByte & 0x0F;
        }

        // Colour 0 is transparent: the backdrop shows through.
        if (fg === 0) fg = backdrop;
        if (bg === 0) bg = backdrop;

        // Ink the same colour as paper draws nothing, and a blanked display
        // shows only the backdrop.
        const m = displayOn && fg !== bg ? this.match(pattern, colMask) : NO_MATCH;
        cells[idx] = m.inverse ? { ch: m.ch, ink: bg, paper: fg } : { ch: m.ch, ink: fg, paper: bg };
      }
    }
    return { grid, cells };
  }

  /** OCR the current screen to plain text (trailing spaces / blank rows
   *  trimmed). `rom` is the 8KB BIOS the font is read from. */
  ocr(vram: Uint8Array, regs: Uint8Array, mode: VdpMode, rom: Uint8Array): string {
    const result = this.scan(vram, regs, mode, rom);
    if (!result) return '(multicolor mode — no text)';
    const { grid, cells } = result;
    const lines: string[] = [];
    for (let row = 0; row < ROWS; row++) {
      let line = '';
      for (let col = 0; col < grid.cols; col++) line += cells[row * grid.cols + col].ch ?? ' ';
      lines.push(line.replace(/\s+$/, ''));
    }
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  }

  /** Styled OCR for the TEXT overlay: plain text, per-cell coloured HTML, and a
   *  match mask + paper indices so the framebuffer cells can be blanked. */
  ocrStyled(vram: Uint8Array, regs: Uint8Array, mode: VdpMode, rom: Uint8Array, palette: Uint32Array): OcrResult {
    const result = this.scan(vram, regs, mode, rom);
    if (!result) {
      return { text: '', html: '', mask: [], paper: [], grid: '32x24', cellWidth: 8, cellHeight: 8, cols: 32, rows: ROWS };
    }
    const { grid, cells } = result;
    const mask: boolean[] = new Array(cells.length);
    const paper: number[] = new Array(cells.length);
    let text = '', html = '', curHex = '', spanOpen = false;

    for (let row = 0; row < ROWS; row++) {
      for (let col = 0; col < grid.cols; col++) {
        const idx = row * grid.cols + col;
        const cell = cells[idx];
        paper[idx] = cell.paper;
        mask[idx] = cell.ch !== null;
        if (cell.ch === null) {
          text += ' ';
          if (spanOpen) { html += '</span>'; spanOpen = false; curHex = ''; }
          html += ' ';
          continue;
        }
        text += cell.ch;
        const hex = abgrToHex(palette[cell.ink & 0x0F]);
        if (hex !== curHex) {
          if (spanOpen) html += '</span>';
          html += `<span style="color:${hex}">`;
          curHex = hex;
          spanOpen = true;
        }
        html += escapeHtml(cell.ch);
      }
      if (spanOpen) { html += '</span>'; spanOpen = false; curHex = ''; }
      if (row < ROWS - 1) { text += '\n'; html += '\n'; }
    }

    return { text, html, mask, paper, grid: grid.grid, cellWidth: grid.cellWidth, cellHeight: 8, cols: grid.cols, rows: ROWS };
  }
}
