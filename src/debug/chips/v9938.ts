/**
 * The V9938 VDP as a chip dump shows it: the display mode, the table addresses
 * the registers set (Yamaha V9938 technical data book), scrolling, and the
 * interrupt line. Shared by every machine that has one.
 */

import type { V9938, V9938Mode } from '@/cores/v9938.ts';
import type { HexFormat } from './format.ts';

const V9938_MODE_NAMES: Readonly<Record<V9938Mode, string>> = {
  text1: 'TEXT 1, 40×24 characters',
  text2: 'TEXT 2, 80×24 characters',
  multicolor: 'MULTICOLOUR, 64×48 blocks',
  graphic1: 'GRAPHIC 1, 32×24 characters',
  graphic2: 'GRAPHIC 2, 256×192 pattern bitmap',
  graphic3: 'GRAPHIC 3, GRAPHIC 2 with sprite mode 2',
  graphic4: 'GRAPHIC 4, 256 pixels across in 16 colours',
  graphic5: 'GRAPHIC 5, 512 pixels across in 4 colours',
  graphic6: 'GRAPHIC 6, 512 pixels across in 16 colours',
  graphic7: 'GRAPHIC 7, 256 pixels across in 256 colours',
  unknown: 'undefined mode bits',
};

/** The V9938's mode, the table addresses its registers set, and its
 *  interrupt line. The status registers are not shown: they are private to
 *  the core, and a read through the port clears their flags. */
export function v9938Lines(v: V9938, hx: HexFormat): string[] {
  const r = v.regs;
  const mode = v.mode();
  const bits = `M1 ${(r[1] >> 4) & 1}, M2 ${(r[1] >> 3) & 1}, M3 ${(r[0] >> 1) & 1}, M4 ${(r[0] >> 2) & 1}, M5 ${(r[0] >> 3) & 1}`;
  const text = mode === 'text1' || mode === 'text2';
  const lines = [
    `mode: ${V9938_MODE_NAMES[mode]} (${bits})`,
    `R0 ${hx(r[0])}  line interrupt ${(r[0] & 0x10) !== 0 ? 'enabled' : 'disabled'}`,
    `R1 ${hx(r[1])}  display ${(r[1] & 0x40) !== 0 ? 'on' : 'blanked'}, frame interrupt ${(r[1] & 0x20) !== 0 ? 'enabled' : 'disabled'}, ` +
      `sprites ${(r[1] & 0x02) !== 0 ? '16×16' : '8×8'}${(r[1] & 0x01) !== 0 ? ' magnified ×2' : ''}`,
    `R8 ${hx(r[8])}  sprites ${(r[8] & 0x02) !== 0 ? 'off' : 'on'}, colour 0 ${(r[8] & 0x20) !== 0 ? 'solid' : 'transparent'}`,
    `R9 ${hx(r[9])}  ${(r[9] & 0x80) !== 0 ? 212 : 192} lines, ${(r[9] & 0x02) !== 0 ? 'PAL 50 Hz' : 'NTSC 60 Hz'}` +
      `${(r[9] & 0x08) !== 0 ? ', interlaced' : ''}${(r[9] & 0x04) !== 0 ? ', even/odd pages alternate' : ''}`,
  ];
  if (mode === 'graphic4' || mode === 'graphic5') {
    const page = (r[2] >> 5) & 3;
    lines.push(`R2 ${hx(r[2])}  display page ${page} at ${hx(page * 0x8000, 5)}`);
  } else if (mode === 'graphic6' || mode === 'graphic7') {
    const page = (r[2] >> 5) & 1;
    lines.push(`R2 ${hx(r[2])}  display page ${page} at ${hx(page * 0x10000, 5)}`);
  } else {
    lines.push(
      `R2 ${hx(r[2])}  name table        ${hx((r[2] & 0x7F) << 10, 5)}`,
      `R3 ${hx(r[3])} R10 ${hx(r[10])}  colour table ${hx(((r[10] & 7) << 14) | (r[3] << 6), 5)}`,
      `R4 ${hx(r[4])}  pattern generator ${hx((r[4] & 0x3F) << 11, 5)}`,
    );
  }
  if (!text) {
    lines.push(
      `R5 ${hx(r[5])} R11 ${hx(r[11])}  sprite attributes ${hx(((r[11] & 3) << 15) | (r[5] << 7), 5)}`,
      `R6 ${hx(r[6])}  sprite patterns   ${hx((r[6] & 0x3F) << 11, 5)}`,
    );
  }
  lines.push(
    mode === 'graphic7'
      ? `R7 ${hx(r[7])}  backdrop colour ${hx(r[7])} (GGGRRRBB)`
      : `R7 ${hx(r[7])}  ${text ? `text colour ${r[7] >> 4}, ` : ''}backdrop ${r[7] & 15}`,
    `R13 ${hx(r[13])}  blink and page flip: ${(r[13] >> 4) * 10} fields on, ${(r[13] & 15) * 10} off`,
    `R18 ${hx(r[18])}  picture moved ${v.displayShiftX / 2} dots right, ${v.displayShiftY} lines down`,
    `R14 ${hx(r[14])}  VRAM address bits A16-A14 = ${r[14] & 7}`,
    `R19 ${hx(r[19])}  line interrupt at line ${r[19]}; R23 ${hx(r[23])} vertical scroll ${r[23]} lines`,
    `INT line ${v.interruptPending() ? 'asserted' : 'clear'}`,
  );
  return lines;
}
