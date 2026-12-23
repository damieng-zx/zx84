/**
 * The CoCo 3's picture, drawn line by line as the GIME scans it.
 *
 * The frame buffer holds the 244 lines of top border, body and bottom border
 * (constants.ts). At the top of the field the GIME latches its vertical
 * offset and decides the body: in CoCo 1/2 mode (INIT0 bit 7) 192 lines after
 * 25 of border, otherwise VRES's lines per field: 192 (25 border lines above),
 * 200 (23) or 225 (8). The 200-line body shows only 199 (a GIME fault
 * Lomont's reference records).
 *
 * CoCo 1/2 mode: the SAM's display counter, added to the GIME's offset, says
 * where each line's bytes are in physical RAM, and the 6847 core draws them in
 * the mode PIA 1 sets, its sixteen colours taken from the GIME's palette
 * registers in the 6847's own order (Super Extended BASIC's power-on palette
 * is exactly that order: green, yellow, blue, red, buff, cyan, magenta,
 * orange, then black and green, black and buff, black and green, black and
 * orange). Each 6847 pixel is two pixels wide here. The border is black around
 * text and the colour set's first colour ($12, or $3F with CSS) around
 * graphics, through the monitor's colours rather than the palette.
 *
 * CoCo 3 modes: rows of HRES's bytes from the GIME's own counter, each shown
 * for LPR's lines, rows 256 bytes apart when $FF9F's HVEN is set, then drawn
 * as graphics (CRES: 2, 4 or 16 colours, palette 0-1, 0-3 or 0-15) or as text
 * (two bytes a cell: the character, from the GIME's font, and the attribute:
 * bit 7 blink, bit 6 underline, bits 5-3 the foreground from palette 8-15,
 * bits 2-0 the background from palette 0-7). HRES bit 0 set makes the body
 * 640 pixels wide (20, 40, 80 or 160 bytes, 40 or 80 columns), clear 512.
 * The border is $FF9A's colour.
 *
 * Colours: a palette value is six bits, read as RGB (bits 5/2 red, 4/1 green,
 * 3/0 blue: two bits a channel) for the RGB monitor, or as composite (bits 5-4
 * intensity, 3-0 hue) for a television.
 *
 * UNVERIFIED:
 *   - the composite colours are synthesised (four luma levels, fifteen hues
 *     24 degrees apart, hue 7 at red, saturation falling at the top
 *     intensity), not measured from a CoCo 3;
 *   - text with attributes off draws as attribute 0 (palette 8 on 0);
 *   - which of Lomont's two descriptions of the attribute colours is right
 *     (his table says foreground from palette 8-15, a note says 0-7);
 *   - the underline's line (line 7 of an 8-line row, 8 of 9 and 10, 9 of 11);
 *   - VSC (smooth scroll) and the CoCo 1/2 mode's artifact colours are not
 *     drawn; the CoCo 1/2 text uses the 6847's font, not the GIME's copy.
 */

import type { Mc6847 } from '@/cores/mc6847.ts';
import { mc6847Colour } from '@/cores/mc6847.ts';
import type { Mc6883 } from '@/cores/mc6883.ts';
import type { Gime } from './gime.ts';
import { GIME_FONT, GIME_FONT_ROWS } from './gime-font.ts';
import {
  COCO3_BORDER_LEFT, COCO3_BORDER_TOP, COCO3_NARROW_BORDER_LEFT,
  COCO3_SCREEN_HEIGHT, COCO3_SCREEN_WIDTH,
} from './constants.ts';

export type Coco3Monitor = 'cmp' | 'rgb';

/** VMODE's LPR as lines per row (7: one row for the whole field). */
const LINES_PER_ROW = [1, 2, 3, 8, 9, 10, 11, 0x7FFFFFFF];
/** VRES's HRES: graphics bytes per row. */
const GRAPHICS_BYTES = [16, 20, 32, 40, 64, 80, 128, 160];
/** VRES's LPF: [top border, body lines, lines shown]. LPF 10 is not a
 *  documented setting; it is drawn as 192. */
const FIELD = [[25, 192, 192], [23, 200, 199], [25, 192, 192], [8, 225, 225]];

/** A palette value as an RGB monitor shows it. */
export function gimeRgbColour(v: number): number {
  const r = ((v >> 4) & 2) | ((v >> 2) & 1);
  const g = ((v >> 3) & 2) | ((v >> 1) & 1);
  const b = ((v >> 2) & 2) | (v & 1);
  return mc6847Colour(r * 0x55, g * 0x55, b * 0x55);
}

/** A palette value as a composite television shows it (an approximation:
 *  see the file comment). */
export function gimeCompositeColour(v: number): number {
  const intensity = (v >> 4) & 3;
  const hue = v & 15;
  let y: number, u = 0, w = 0;
  if (hue === 0) {
    y = intensity / 3;
  } else {
    y = [0.10, 0.35, 0.60, 0.88][intensity];
    const sat = [0.25, 0.25, 0.20, 0.05][intensity];
    const angle = ((103 - (hue - 7) * 24) * Math.PI) / 180;
    u = sat * Math.cos(angle);
    w = sat * Math.sin(angle);
  }
  const clamp = (c: number) => Math.max(0, Math.min(255, Math.round(c * 255)));
  return mc6847Colour(
    clamp(y + 1.14 * w),
    clamp(y - 0.395 * u - 0.581 * w),
    clamp(y + 2.032 * u),
  );
}

const RGB_TABLE = Uint32Array.from({ length: 64 }, (_, i) => gimeRgbColour(i));
const CMP_TABLE = Uint32Array.from({ length: 64 }, (_, i) => gimeCompositeColour(i));

export class Coco3Video {
  readonly pixels = new Uint8Array(COCO3_SCREEN_WIDTH * COCO3_SCREEN_HEIGHT * 4);
  readonly pixels32 = new Uint32Array(this.pixels.buffer);
  private monitorTable = CMP_TABLE;
  /** All 64 colours as the monitor fitted shows them. */
  get monitorColors(): ArrayLike<number> { return this.monitorTable; }
  private _monitor: Coco3Monitor = 'cmp';
  /** The sixteen palette registers and the border through the monitor. */
  readonly colours = new Uint32Array(16);
  private borderColour = 0xFF000000;

  // Field state, latched at the top of the field.
  private coco = true;
  private top = COCO3_BORDER_TOP;
  private shown = 192;
  private left = COCO3_NARROW_BORDER_LEFT;
  private width = 512;
  private base = 0;
  private rowAddr = 0;
  private rowLine = 0;

  private readonly vdgRow = new Uint8Array(32);
  private readonly vdgLine = new Uint32Array(256);
  private readonly row = new Uint8Array(512);

  constructor() {
    this.pixels32.fill(0xFF000000);
  }

  get monitor(): Coco3Monitor { return this._monitor; }
  set monitor(m: Coco3Monitor) {
    this._monitor = m;
    this.monitorTable = m === 'rgb' ? RGB_TABLE : CMP_TABLE;
  }

  /** The top border's height and the body's line count this field. */
  get topBorder(): number { return this.top; }
  get bodyLines(): number { return this.shown; }
  /** Where the body starts across the frame this field, and its width: 128
   *  and 512 for the CoCo 1/2 modes and HRES's 512-wide settings, 64 and 640
   *  for the rest. A mid-field change of HRES moves the picture, not this. */
  get pictureLeft(): number { return this.left; }
  get pictureWidth(): number { return this.width; }

  /** Line 0: latch the offsets and the body for this field. */
  startField(gime: Gime, sam: Mc6883): void {
    this.coco = gime.cocoMode;
    const f = this.coco ? FIELD[0] : FIELD[(gime.vres >> 5) & 3];
    this.top = f[0];
    this.shown = f[2];
    const wide = !this.coco && (gime.vres & 0x04) !== 0;
    this.left = wide ? COCO3_BORDER_LEFT : COCO3_NARROW_BORDER_LEFT;
    this.width = wide ? 640 : 512;
    this.base = gime.videoBase;
    this.rowAddr = this.base;
    this.rowLine = 0;
    sam.startField();
  }

  /** The colours, when a palette, border or monitor change may have moved
   *  them. */
  private refreshColours(gime: Gime, vdg: Mc6847): void {
    const t = this.monitorTable;
    for (let i = 0; i < 16; i++) this.colours[i] = t[gime.palette[i]];
    vdg.palette.set(this.colours);
    gime.coloursDirty = false;
  }

  /** Draw frame line `y` (0-243). `ram` is physical RAM at its 512K address;
   *  `mask` and `fill` fold an address onto the fitted RAM. */
  line(y: number, gime: Gime, vdg: Mc6847, sam: Mc6883, ram: Uint8Array, mask: number, fill: number): void {
    if (gime.coloursDirty) this.refreshColours(gime, vdg);
    const px = this.pixels32;
    const at = y * COCO3_SCREEN_WIDTH;
    const t = this.monitorTable;
    const body = y >= this.top && y < this.top + this.shown;
    if (this.coco) {
      const border = vdg.ag ? t[vdg.css ? 0x3F : 0x12] : 0xFF000000;
      if (!body) { px.fill(border, at, at + COCO3_SCREEN_WIDTH); return; }
      this.cocoLine(y - this.top, vdg, sam, ram, mask, fill, px, at, border);
      return;
    }
    this.borderColour = t[gime.border];
    if (!body) { px.fill(this.borderColour, at, at + COCO3_SCREEN_WIDTH); return; }
    this.nativeLine(gime, ram, mask, fill, px, at);
  }

  private cocoLine(
    line: number, vdg: Mc6847, sam: Mc6883, ram: Uint8Array, mask: number, fill: number,
    px: Uint32Array, at: number, border: number,
  ): void {
    const count = vdg.bytesPerRow;
    const from = sam.lineAddress;
    const base = this.base;
    const row = this.vdgRow;
    for (let i = 0; i < count; i++) row[i] = ram[((base + ((from + i) & 0xFFFF)) & mask) | fill];
    const out = this.vdgLine;
    vdg.renderLine(row, line % 12, out, 0);
    if (!vdg.ag) this.gimeCharacters(row, line % 12, vdg, out);
    const left = COCO3_NARROW_BORDER_LEFT;
    px.fill(border, at, at + left);
    let x = at + left;
    for (let i = 0; i < 256; i++) { const c = out[i]; px[x] = c; px[x + 1] = c; x += 2; }
    px.fill(border, x, at + COCO3_SCREEN_WIDTH);
    sam.endLine();
  }

  /** The CoCo 1/2 text mode's characters, from the GIME's own font: the
   *  GIME has no 6847 character ROM and no external one, so a character byte
   *  (bit 7 clear; bit 7 set is a semigraphics block, which the 6847 core
   *  has drawn) shows a GIME glyph in rows 1-8 of its 12-line cell. Codes
   *  $00-$1F are @ to the left arrow as on the 6847, $20-$3F the space,
   *  digits and punctuation; bit 6 inverts the cell (INV).
   *
   *  UNVERIFIED, from Lomont's note on the CoCo 3's WIDTH 32 set: with $FF22
   *  bit 4 (GM0) set, codes $00-$1F are the font's lower case, drawn as
   *  $40-$5F are; with it clear they are the upper-case letters inverted. */
  private gimeCharacters(row: Uint8Array, sub: number, vdg: Mc6847, out: Uint32Array): void {
    const palette = vdg.palette;
    const fg = palette[vdg.css ? 15 : 13];
    const bg = palette[vdg.css ? 14 : 12];
    const fontRow = sub - 1;
    const lower = vdg.gm0;
    for (let c = 0; c < 32; c++) {
      const data = row[c];
      if ((data & 0x80) !== 0) continue;
      const code = data & 0x3F;
      let inv = (data & 0x40) !== 0;
      let glyph = code < 0x20 ? 0x40 + code : code;
      if (lower && !inv && code < 0x20) { glyph = 0x60 + code; inv = true; }
      let bits = fontRow >= 0 && fontRow < GIME_FONT_ROWS ? GIME_FONT[glyph * GIME_FONT_ROWS + fontRow] : 0;
      if (inv) bits ^= 0xFF;
      const x = c * 8;
      for (let b = 0; b < 8; b++) out[x + b] = (bits & (0x80 >> b)) !== 0 ? fg : bg;
    }
  }

  private nativeLine(gime: Gime, ram: Uint8Array, mask: number, fill: number, px: Uint32Array, at: number): void {
    const vres = gime.vres;
    const hres = (vres >> 2) & 7;
    const wide = (hres & 1) !== 0;
    const width = wide ? 640 : 512;
    const left = wide ? COCO3_BORDER_LEFT : COCO3_NARROW_BORDER_LEFT;
    const graphics = (gime.vmode & 0x80) !== 0;
    const cols = graphics ? 0 : (hres & 4 ? 64 : 32) + (wide ? (hres & 4 ? 16 : 8) : 0);
    const count = graphics ? GRAPHICS_BYTES[hres] : cols * 2;
    const hven = (gime.hofs & 0x80) !== 0;
    const hofs = (gime.hofs & 0x7F) << 1;
    const row = this.row;
    const rowAddr = this.rowAddr;
    for (let i = 0; i < count; i++) {
      const a = hven ? (rowAddr & ~0xFF) | ((rowAddr + hofs + i) & 0xFF) : rowAddr + hofs + i;
      row[i] = ram[(a & mask) | fill];
    }
    const border = this.borderColour;
    px.fill(border, at, at + left);
    const x0 = at + left;
    if (graphics) this.graphicsLine(row, count, vres & 3, width, px, x0);
    else this.textLine(row, cols, (vres & 1) !== 0, gime, width, px, x0);
    px.fill(border, x0 + width, at + COCO3_SCREEN_WIDTH);

    if (++this.rowLine >= LINES_PER_ROW[gime.vmode & 7]) {
      this.rowLine = 0;
      this.rowAddr = (rowAddr + (hven ? 256 : count)) & 0x7FFFF;
    }
  }

  private graphicsLine(row: Uint8Array, count: number, cres: number, width: number, px: Uint32Array, x0: number): void {
    const bpp = cres === 0 ? 1 : cres === 1 ? 2 : 4;
    const perByte = 8 / bpp;
    const pixels = count * perByte;
    const colourMask = (1 << bpp) - 1;
    const colours = this.colours;
    const pw = width / pixels;
    if (pw >= 1 && Number.isInteger(pw)) {
      let x = x0;
      for (let i = 0; i < count; i++) {
        const b = row[i];
        for (let j = perByte - 1; j >= 0; j--) {
          const c = colours[(b >> (j * bpp)) & colourMask];
          for (let k = 0; k < pw; k++) px[x++] = c;
        }
      }
      return;
    }
    // More pixels than the body has room for (an unsupported HRES/CRES
    // pair): show every pixel the body's width reaches.
    for (let x = 0; x < width; x++) {
      const p = Math.floor((x * pixels) / width);
      const b = row[(p / perByte) | 0];
      const j = perByte - 1 - (p % perByte);
      px[x0 + x] = colours[(b >> (j * bpp)) & colourMask];
    }
  }

  private textLine(
    row: Uint8Array, cols: number, attrs: boolean, gime: Gime, width: number, px: Uint32Array, x0: number,
  ): void {
    const line = this.rowLine;
    const lpr = LINES_PER_ROW[gime.vmode & 7];
    const underlineAt = lpr <= 8 ? 7 : lpr <= 10 ? 8 : 9;
    const cw = width / cols;
    const scale = cw / 8;
    const colours = this.colours;
    for (let c = 0; c < cols; c++) {
      const ch = row[c * 2] & 0x7F;
      const attr = attrs ? row[c * 2 + 1] : 0;
      const fg = colours[8 + ((attr >> 3) & 7)];
      const bg = colours[attr & 7];
      let bits = line < GIME_FONT_ROWS ? GIME_FONT[ch * GIME_FONT_ROWS + line] : 0;
      if ((attr & 0x40) !== 0 && line === underlineAt) bits = 0xFF;
      if ((attr & 0x80) !== 0 && gime.blink) bits = 0;
      let x = x0 + c * cw;
      for (let b = 0; b < 8; b++) {
        const colour = (bits & (0x80 >> b)) !== 0 ? fg : bg;
        for (let k = 0; k < scale; k++) px[x++] = colour;
      }
    }
  }
}
