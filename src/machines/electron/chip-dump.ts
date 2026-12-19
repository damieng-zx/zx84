/**
 * The Electron's chips for the debugger's `chip_state`: the ULA (interrupts,
 * screen, palette, sound, cassette), the ROM paging it does, and the Plus 1's
 * analogue and printer ports when one is fitted.
 *
 * Everything is read from the ULA's own state, never through &FE00: a dump
 * clears neither the power-on-reset flag nor the receive-full flag. Register
 * meanings follow the Acorn Electron Advanced User Guide (sheila &FE00-&FE0F).
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ampersandHex as hx, hertz, setBits } from '@/debug/chips/format.ts';
import { ELECTRON_CPU_CLOCK } from './constants.ts';
import { COMMS_SOUND, COMMS_TAPE_IN, COMMS_TAPE_OUT, MODE_BPP, MODE_DISPEND, MODE_SIZE } from './electron-ula.ts';
import type { ElectronMachine } from './electron-machine.ts';
import { ELECTRON_BASIC_PAGE, ELECTRON_KEYBOARD_PAGE } from './models.ts';

/** Colour index r | g<<1 | b<<2, as the ULA's pens hold it. */
const COLOUR_NAMES = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white'] as const;

/** Interrupt status and enable bits (&FE00), bit 0 up. */
const INT_BITS = ['IRQ', 'power-on reset', 'display end', 'real-time clock', 'receive full', 'transmit empty', 'high tone', null];

const COMMS = { [COMMS_TAPE_IN]: 'cassette input', [COMMS_SOUND]: 'sound', [COMMS_TAPE_OUT]: 'cassette output' } as Record<number, string>;

/** Pixels across per mode (the ULA treats 7 as 6). */
const MODE_WIDTH = [640, 320, 160, 640, 320, 160, 320, 320] as const;

/** The pen a logical colour uses. A 16-colour pixel's four bits are the pen
 *  number; a 4-colour pixel's two bits are pen bits 3 and 1 (pens 0, 2, 8, 10);
 *  a 2-colour pixel's one bit is pen bit 3 (pens 0 and 8), as the ULA's
 *  renderer reads them. */
function logicalPen(bpp: number, colour: number): number {
  if (bpp === 1) return colour << 3;
  if (bpp === 2) return ((colour & 2) << 2) | ((colour & 1) << 1);
  return colour;
}

function dumpUla(m: ElectronMachine): string {
  const u = m.ula;
  const mode = u.dispMode & 7;
  const colours = 1 << MODE_BPP[mode];
  const size = MODE_SIZE[mode];
  const lines = [
    `&FE00 interrupt status ${hx(u.intStatus)}: ${setBits(u.intStatus, INT_BITS)}`,
    `      enabled ${hx(u.intControl)}: ${setBits(u.intControl & 0x7C, INT_BITS)}`,
    `&FE07 mode ${mode}${mode === 7 ? ' (shown as mode 6)' : ''}: ${MODE_WIDTH[mode]}×${MODE_DISPEND[mode]} pixels, ${colours} colours`,
    `&FE02-3 screen starts at ${hx(u.screenStart, 4)}; the ${size / 1024}K screen wraps ${hx(0x8000 - size, 4)}-&7FFF`,
    `beam: display address ${hx(u.screenAddr, 4)}, line ${u.screenRa} of the character row`,
    `&FE07 comms ${COMMS[u.commsMode] ?? `mode ${u.commsMode}`}, cassette motor ${u.cassMotor ? 'on' : 'off'}, ` +
      `caps lock LED ${u.capsLock ? 'on' : 'off'}`,
    `&FE06 divider ${u.divider}: ${u.commsMode === COMMS_SOUND ? `sounding ${hertz(ELECTRON_CPU_CLOCK / (64 * (u.divider + 1)))}` : 'silent outside sound mode'}`,
    `&FE04 cassette data ${hx(u.tapeByte)}`,
    `palette (${colours} logical colours):`,
  ];
  const cells = Array.from({ length: colours }, (_, i) => `${String(i).padStart(2)} ${COLOUR_NAMES[u.pens[logicalPen(MODE_BPP[mode], i)] & 7]}`);
  for (let i = 0; i < cells.length; i += 4) lines.push('  ' + cells.slice(i, i + 4).map(c => c.padEnd(12)).join('').trimEnd());
  return lines.join('\n');
}

function pageContents(m: ElectronMachine, page: number): string {
  if (page === ELECTRON_KEYBOARD_PAGE || page === ELECTRON_KEYBOARD_PAGE + 1) return 'the keyboard';
  if (page === ELECTRON_BASIC_PAGE || page === ELECTRON_BASIC_PAGE + 1) return 'BASIC';
  if (m.memory.expansion[page]) return 'an expansion ROM';
  if (m.memory.roms[page]) return 'a sideways ROM';
  return 'nothing (reads &FF)';
}

function dumpPaging(m: ElectronMachine): string {
  const page = m.memory.romPage & 15;
  const lines = [`&FE05 ROM page ${page} at &8000: ${pageContents(m, page)}`];
  const fitted: string[] = [];
  for (let p = 0; p < 16; p++) {
    if (p === ELECTRON_KEYBOARD_PAGE || p === ELECTRON_KEYBOARD_PAGE + 1 || p === ELECTRON_BASIC_PAGE || p === ELECTRON_BASIC_PAGE + 1) continue;
    if (m.memory.expansion[p] || m.memory.roms[p]) fitted.push(`${p} ${pageContents(m, p)}`);
  }
  lines.push(`pages 8-9 the keyboard, 10-11 BASIC${fitted.length > 0 ? `; ${fitted.join(', ')}` : '; no other ROMs'}`);
  return lines.join('\n');
}

function dumpPlus1(m: ElectronMachine): string {
  const p = m.plus1;
  return [
    `ADC channel ${p.adcChannel + 1} last started; inputs ${p.adc.map(v => hx(v)).join(' ')}`,
    `fire 1 ${p.fire[0] ? 'pressed' : 'up'}, fire 2 ${p.fire[1] ? 'pressed' : 'up'}`,
    `printer: ${p.printed.length} bytes sent`,
  ].join('\n');
}

export function electronChips(m: ElectronMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'ula', description: 'The ULA (&FE00-&FE0F): interrupts, screen, palette, sound and cassette', dump: () => dumpUla(m) },
    { name: 'paging', description: 'The ROM the ULA\'s page register (&FE05) puts at &8000', dump: () => dumpPaging(m) },
  ];
  if (m.plus1Fitted) {
    chips.push({ name: 'plus1', description: 'The Plus 1 (&FC70-&FC72): ADC0844 joystick channels, fire buttons and printer port', dump: () => dumpPlus1(m) });
  }
  return chips;
}
