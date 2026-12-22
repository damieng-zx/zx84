/**
 * The TMS9918A / 9928A / 9929A VDP as a chip dump shows it: R0-R7 decoded into
 * the mode, the table addresses and the colours, the status register, the
 * VRAM address pointer, and the sprites the attribute table holds. Read from
 * the chip's own state, so a dump clears no status flag and moves no pointer.
 *
 * The decoding follows the TI TMS9918A/9928A/9929A data manual (section 2):
 * name table R2·&400, colour table R3·&40, pattern generator R4·&800, sprite
 * attributes R5·&80, sprite patterns R6·&800; in Graphics II, R3 bit 7 and R4
 * bit 2 pick the &0000 or &2000 half, and R3 bits 6-0 (address bits 12-6) and
 * R4 bits 1-0 (address bits 12-11) mask the table address, so &FF and &03
 * give the whole 6K table. A sprite Y of &D0 ends the sprite list.
 */

import type { Tms9918a } from '@/cores/tms9918a.ts';
import { setBits, type HexFormat } from './format.ts';

/** The colour names of the data manual's table 2-1. */
export const TMS9918_COLOUR_NAMES = [
  'transparent', 'black', 'medium green', 'light green', 'dark blue', 'light blue', 'dark red', 'cyan',
  'medium red', 'light red', 'dark yellow', 'light yellow', 'dark green', 'magenta', 'grey', 'white',
] as const;

const colour = (c: number): string => `${c} (${TMS9918_COLOUR_NAMES[c & 15]})`;

const MODE_NAMES = {
  text: 'text, 40×24 characters of 6×8',
  graphics1: 'Graphics I, 32×24 characters',
  graphics2: 'Graphics II, 256×192 bitmap',
  multicolor: 'multicolour, 64×48 blocks',
} as const;

export function tmsLines(v: Tms9918a, hx: HexFormat): string[] {
  const r = v.regs;
  const mode = v.mode();
  const m1 = (r[1] >> 4) & 1, m2 = (r[1] >> 3) & 1, m3 = (r[0] >> 1) & 1;
  const g2 = mode === 'graphics2';
  const lines: string[] = [
    `R0 ${hx(r[0])}  ${setBits(r[0], ['external video', 'M3 (Graphics II)'])}`,
    `R1 ${hx(r[1])}  ${(r[1] & 0x80) !== 0 ? '16K' : '4K'} VRAM, display ${(r[1] & 0x40) !== 0 ? 'on' : 'blanked'}, ` +
      `frame interrupt ${(r[1] & 0x20) !== 0 ? 'enabled' : 'disabled'}, sprites ${(r[1] & 0x02) !== 0 ? '16×16' : '8×8'}` +
      `${(r[1] & 0x01) !== 0 ? ' magnified ×2' : ''}`,
    `mode: ${MODE_NAMES[mode]} (M1 ${m1}, M2 ${m2}, M3 ${m3})`,
    `R2 ${hx(r[2])}  name table        ${hx((r[2] & 0x0F) << 10, 4)}`,
  ];
  if (g2) {
    lines.push(
      `R3 ${hx(r[3])}  colour table      ${hx((r[3] & 0x80) << 6, 4)}  address mask ${hx(((r[3] & 0x7F) << 6) | 0x3F, 4)}`,
      `R4 ${hx(r[4])}  pattern generator ${hx((r[4] & 0x04) << 11, 4)}  address mask ${hx(((r[4] & 0x03) << 11) | 0x7FF, 4)}`,
    );
  } else {
    lines.push(
      `R3 ${hx(r[3])}  colour table      ${hx(r[3] << 6, 4)}${mode === 'graphics1' ? '' : '  (unused in this mode)'}`,
      `R4 ${hx(r[4])}  pattern generator ${hx((r[4] & 0x07) << 11, 4)}`,
    );
  }
  lines.push(
    `R5 ${hx(r[5])}  sprite attributes ${hx((r[5] & 0x7F) << 7, 4)}`,
    `R6 ${hx(r[6])}  sprite patterns   ${hx((r[6] & 0x07) << 11, 4)}`,
    `R7 ${hx(r[7])}  ${mode === 'text' ? `text colour ${colour(r[7] >> 4)}, ` : ''}backdrop ${colour(r[7] & 15)}`,
  );
  const s = v.statusRegister;
  lines.push(
    `status ${hx(s)}  ${setBits(s & 0xE0, [null, null, null, null, null, 'coincidence', 'fifth sprite', 'frame interrupt'])}` +
      `${(s & 0x40) !== 0 ? `, fifth sprite is ${s & 0x1F}` : ''}`,
    `INT line ${v.interruptPending() ? 'asserted' : 'clear'}`,
  );
  const latch = v.controlLatch;
  lines.push(`VRAM address ${hx(v.vramAddress, 4)}, read-ahead ${hx(v.readAhead)}, ` +
    (latch === null ? 'control port expects its first byte' : `control port holds ${hx(latch)}, expects the second byte`));

  if (mode === 'text') {
    lines.push('sprites: none in text mode');
    return lines;
  }
  const sat = (r[5] & 0x7F) << 7;
  const sprites: string[] = [];
  for (let i = 0; i < 32; i++) {
    const a = (sat + i * 4) & 0x3FFF;
    const y = v.vram[a];
    if (y === 0xD0) break;
    const c = v.vram[(a + 3) & 0x3FFF];
    sprites.push(`  ${String(i).padStart(2)}  y ${hx(y)}  x ${hx(v.vram[(a + 1) & 0x3FFF])}  ` +
      `pattern ${hx(v.vram[(a + 2) & 0x3FFF])}  colour ${colour(c & 15)}${(c & 0x80) !== 0 ? '  early clock' : ''}`);
  }
  lines.push(sprites.length === 32
    ? `sprites: all 32 (no Y of ${hx(0xD0)} ends the list)`
    : `sprites: ${sprites.length} before a Y of ${hx(0xD0)} ends the list`, ...sprites);
  return lines;
}
