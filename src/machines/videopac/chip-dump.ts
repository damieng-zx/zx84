/**
 * The video chips for the debugger's `chip_state`, read from their own registers so
 * that no status or collision bit is cleared.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { hex8 } from '@/utils/hex.ts';
import type { VideopacMachine } from './videopac-machine.ts';
import { R_50HZ, R_BLINK, R_BOXING, R_CONCEAL, R_CURSOR, R_ON, R_SERVICE_ROW } from './ef9340.ts';
import type { PictureMixer } from './picture-mixer.ts';
import { CTRL_DISPLAY, CTRL_DOTS, CTRL_FILL, CTRL_GRID, CTRL_STROBE } from './vdc.ts';

const list = (regs: Uint8Array, from: number, count: number): string =>
  Array.from({ length: count }, (_, i) => hex8(regs[from + i])).join(' ');

function dumpVdc(m: VideopacMachine): string {
  const { regs } = m.vdc;
  const control = regs[0xA0];
  const flags = [
    control & CTRL_DISPLAY ? 'objects on' : 'objects off',
    control & CTRL_GRID ? 'grid on' : 'grid off',
    ...(control & CTRL_DOTS ? ['dots'] : []),
    ...(control & CTRL_FILL ? ['fill'] : []),
    control & CTRL_STROBE ? 'position follows the beam' : 'position latched',
  ];
  const character = (base: number): string =>
    `Y ${hex8(regs[base])}  X ${hex8(regs[base + 1])}  pointer ${hex8(regs[base + 2])}  attribute ${hex8(regs[base + 3])}`;
  return [
    `A0 control   ${hex8(control)}  ${flags.join(', ')}`,
    `A1 status    ${hex8(m.vdc.peek(0xA1))}`,
    `A2 collision watch ${hex8(regs[0xA2])}, seen ${hex8(m.vdc.peek(0xA2))}`,
    `A3 colour    ${hex8(regs[0xA3])}`,
    `A4 beam Y    ${hex8(m.vdc.peek(0xA4))}   A5 beam X ${hex8(m.vdc.peek(0xA5))}`,
    `A7 sound     pattern ${m.vdc.sound.pattern.toString(16).toUpperCase().padStart(6, '0')}  control ${hex8(m.vdc.sound.control)}`,
    '',
    ...Array.from({ length: 4 }, (_, i) =>
      `Sprite ${i}     Y ${hex8(regs[i * 4])}  X ${hex8(regs[i * 4 + 1])}  attribute ${hex8(regs[i * 4 + 2])}  shape ${list(regs, 0x80 + i * 8, 8)}`),
    ...Array.from({ length: 12 }, (_, i) => `Character ${String(i).padEnd(3)}${character(0x10 + i * 4)}`),
    ...Array.from({ length: 4 }, (_, i) => [
      `Row of four ${i}  Y ${hex8(regs[0x40 + i * 16])}  X ${hex8(regs[0x41 + i * 16])}  pointers and attributes ` +
        Array.from({ length: 4 }, (_, j) => list(regs, 0x42 + i * 16 + j * 4, 2)).join(', '),
    ]).flat(),
    '',
    `Grid across  ${list(regs, 0xC0, 9)}  bottom ${list(regs, 0xD0, 9)}`,
    `Grid down    ${list(regs, 0xE0, 10)}`,
  ].join('\n');
}

const ACCESS_MODES = [
  'write', 'read', 'write, cursor stays', 'read, cursor stays', 'write slice', 'read slice', 'not used', 'not used',
];
const COLOURS = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'];

function dumpPage(mix: PictureMixer): string {
  const { page } = mix;
  const { r } = page;
  const colours = (bits: number): string => COLOURS.filter((_, i) => (bits >> i) & 1).join(', ') || 'none';
  const flags = [
    r & R_ON ? 'display on' : 'display off',
    r & R_SERVICE_ROW ? 'service row on' : 'service row off',
    r & R_50HZ ? '250 lines' : '210 lines',
    ...(r & R_CURSOR ? ['cursor'] : []),
    ...(r & R_BLINK ? ['blinking'] : []),
    ...(r & R_BOXING ? ['boxing'] : []),
    ...(r & R_CONCEAL ? ['concealing'] : []),
  ];
  return [
    `R display    ${hex8(r)}  ${flags.join(', ')}`,
    `M access     ${hex8(page.m)}  ${ACCESS_MODES[page.m >> 5]}, slice ${page.m & 0x0F}`,
    `Y0 first row ${hex8(page.y0)}  row ${page.y0 & 0x1F}${page.y0 & 0x20 ? ', zoomed' : ''}`,
    `Cursor       column ${page.x}, row ${page.y}${page.busy ? '   busy' : ''}`,
    `Bright and solid page colours: ${colours(~mix.dimPage & 0xFF)}`,
    `8245 colours in front:         ${colours(mix.frontVdc)}`,
    `Border       ${mix.border ? 'black' : 'shows the 8245'}`,
  ].join('\n');
}

export function videopacChips(m: VideopacMachine): readonly ChipSection[] {
  const { mix } = m;
  return [{
    name: 'vdc',
    description: `Intel ${m.timing.ntsc ? '8244' : '8245'} video and sound chip`,
    dump: () => dumpVdc(m),
  }, ...(mix ? [{
    name: 'page',
    description: 'Thomson EF9340/41 text chips, and how their picture mixes with the 8245\'s',
    dump: () => dumpPage(mix),
  }] : [])];
}
