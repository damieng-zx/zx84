/**
 * The 6845 CRTC as a chip dump shows it: R0-R17 decoded, the selected register,
 * and where the beam is. Shared by every machine that fits one (the BBC Micro,
 * the CPC and its Plus ASIC's CRTC).
 *
 * The decoding follows the HD6845S data sheet, with the differences between the
 * CPC's CRTC types from CPCWiki's "CRTC" page: an R3 hsync width of 0 is no
 * hsync on types 0 and 1 and 16 characters on 2-4; types 1 and 2 have no vsync
 * width field (always 16 lines) and implement only R8's interlace bits.
 */

import type { Crtc6845, CrtcType } from '@/cores/crtc-6845.ts';
import type { HexFormat } from './format.ts';

const R8_MODES = ['non-interlaced', 'interlace sync', 'non-interlaced', 'interlace sync and video'];
const SKEW = (n: number): string => (n === 3 ? 'off' : `${n} character${n === 1 ? '' : 's'}`);
const BLINK = ['steady', 'no cursor', 'blinking every 16 fields', 'blinking every 32 fields'];

/** The part each CPC CRTC type is. */
export const CRTC_TYPE_NAMES: Readonly<Record<CrtcType, string>> = {
  0: 'HD6845S / UM6845',
  1: 'UM6845R',
  2: 'MC6845',
  3: 'AMS40489 (Plus ASIC)',
  4: 'AMS40226 (Pre-ASIC)',
};

export interface CrtcDumpOptions {
  /** Name the fitted CRTC type first (the CPC, where it varies). */
  readonly showType?: boolean;
}

export function crtcLines(c: Crtc6845, hx: HexFormat, opts: CrtcDumpOptions = {}): string[] {
  const r = c.regs;
  const type = c.type;
  const noSkew = type === 1 || type === 2;
  const hsyncWidth = r[3] & 0x0F;
  const hsync = hsyncWidth === 0 && type <= 1 ? 'no hsync' : `hsync ${hsyncWidth || 16} characters`;
  const vsync = `vsync ${(r[3] >> 4) || 16} lines`;
  const r8 = noSkew
    ? R8_MODES[r[8] & 3]
    : `${R8_MODES[r[8] & 3]}, display skew ${SKEW((r[8] >> 4) & 3)}, cursor skew ${SKEW((r[8] >> 6) & 3)}`;
  const line = (n: number, name: string, meaning: string): string =>
    `R${String(n).padEnd(2)} ${name.padEnd(20)} ${hx(r[n])}  ${meaning}`;
  const lines: string[] = [];
  if (opts.showType) lines.push(`type ${type}: ${CRTC_TYPE_NAMES[type]}`);
  lines.push(
    line(0, 'horizontal total', `${r[0] + 1} characters a line`),
    line(1, 'horizontal displayed', `${r[1]} characters`),
    line(2, 'hsync position', `character ${r[2]}`),
    line(3, 'sync widths', `${hsync}, ${vsync}`),
    line(4, 'vertical total', `${r[4] + 1} character rows`),
    line(5, 'vertical adjust', `${r[5]} lines`),
    line(6, 'vertical displayed', `${r[6]} character rows`),
    line(7, 'vsync position', `row ${r[7]}`),
    line(8, 'interlace and skew', r8),
    line(9, 'max raster', `${(r[9] & 0x1F) + 1} lines a row`),
    line(10, 'cursor start', `line ${r[10] & 0x1F}, ${BLINK[(r[10] >> 5) & 3]}`),
    line(11, 'cursor end', `line ${r[11] & 0x1F}`),
    `R12-13 display start        ${hx(c.displayStart, 4)}`,
    `R14-15 cursor address       ${hx(((r[14] & 0x3F) << 8) | r[15], 4)}`,
    `R16-17 light pen            ${hx(((r[16] & 0x3F) << 8) | r[17], 4)}`,
    `selected register R${c.selectedRegister}`,
    `beam: row ${c.rowCounter}, raster ${c.rasterAddress}, row address ${hx(c.rowAddress, 4)}` +
      `${c.inVerticalDisplay ? ', in the display' : ', in the border'}${c.vsyncActive ? ', in vsync' : ''}`,
    `frame: ${c.linesPerFrame()} lines`,
  );
  return lines;
}
