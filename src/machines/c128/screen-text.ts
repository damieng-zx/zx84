/** The 128's 80-column text screen as text. The 40-column one is every
 *  VIC-II's (`shared/cbm/screen-text.ts`). */

import { cbmMatchGlyph, cbmRomGlyphs } from '@/ocr/c64.ts';
import { cbmScreenChar, cbmTextRows } from '@/machines/shared/cbm/screen-text.ts';
import { VDC_R, type Vdc } from './vdc.ts';

/**
 * The VDC's text screen as text: the cells at the display start address, the
 * editor's screen codes read as on the 64 (the cell's alternate-set attribute
 * stands for the lower-case set), trailing blanks and blank lines removed.
 * With the character ROM's glyphs as `reference` a cell is read by the shape it
 * shows instead, so a font in another order (CP/M's, whose lower case sits at
 * the ASCII codes) reads right; a glyph that matches nothing falls back to its code.
 */
export function vdcScreenText(vdc: Vdc, reference: Uint8Array | null = null): string {
  const r = vdc.regs;
  if ((r[VDC_R.MODE] & 0x80) !== 0) return '[c128] the 80-column screen is in a bitmap mode: no text to read';
  const cols = r[VDC_R.HDISP];
  const rowsN = r[VDC_R.VDISP];
  const screen = (r[VDC_R.SCREEN_HI] << 8) | r[VDC_R.SCREEN_LO];
  const attrs = (r[VDC_R.ATTR_HI] << 8) | r[VDC_R.ATTR_LO];
  const stride = cols + r[VDC_R.ROW_ADD];
  const colour = (r[VDC_R.MODE] & 0x40) !== 0;
  const charBase = (r[VDC_R.CHARSET] & 0xE0) << 8;
  const shapes = reference ? cbmRomGlyphs(reference) : null;
  const seen = new Map<number, { ch: string; reversed: boolean }>();
  return cbmTextRows(cols, rowsN, (_, row, col) => {
    const cell = row * stride + col;
    const attr = colour ? vdc.at(attrs + cell) : 0;
    const lower = (attr & 0x80) !== 0;
    const code = vdc.at(screen + cell);
    if (shapes) {
      const m = cbmMatchGlyph(shapes, a => vdc.at(a), (charBase + (lower ? 0x1000 : 0) + code * 16) & 0xFFFF, seen);
      if (m.ch !== ' ') return m.ch;
    }
    return cbmScreenChar(code, lower);
  });
}
