/** The Apple III's memory map, clock and drives as `chip_state` sections. Every
 *  dump reads the machine's own state, so it throws no switch. */

import type { ChipSection } from '@/debug/chip-state.ts';
import type { M6522 } from '@/cores/m6522.ts';
import type { Apple3Machine } from './apple3-machine.ts';
import {
  APPLE3_TICKS_PER_LINE, ENV_1MHZ, ENV_IO, ENV_NORMAL_STACK, ENV_PRIMARY_ROM, ENV_PROTECT, ENV_RESET, ENV_ROM, ENV_VIDEO,
} from './constants.ts';

const hex = (v: number, w = 2): string => '$' + v.toString(16).toUpperCase().padStart(w, '0');
const onOff = (v: number | boolean): string => (v ? 'on' : 'off');

function dumpMap(m: Apple3Machine): string {
  const { env, zeroPage, bank, banks, extended, native } = m.memory;
  const stack = env & ENV_NORMAL_STACK ? 1 : zeroPage ^ 1;
  return [
    `Environment ($FFDF) ${hex(env)}: ${env & ENV_1MHZ ? '1' : '2'} MHz  I/O ${onOff(env & ENV_IO)}  video ${onOff(env & ENV_VIDEO)}  `
      + `RESET key ${onOff(env & ENV_RESET)}  write protect ${onOff(env & ENV_PROTECT)}  `
      + `ROM ${onOff(env & ENV_ROM)}${env & ENV_PRIMARY_ROM ? '' : ' (second bank)'}`,
    `Zero page ($FFD0) ${hex(zeroPage)}00  stack ${hex(stack)}00  X bytes ${extended ? `at ${hex(zeroPage ^ 0x0C)}00` : 'off'}`,
    `$2000-$9FFF ($FFEF) user bank ${bank} of ${banks}`,
    `Mode: ${native ? 'Apple ///' : 'Apple ][ emulation'}`,
  ].join('\n');
}

function dumpVia(via: M6522, a: string, b: string): string {
  return [
    `Port A (${a}) OR ${hex(via.ora)} DDR ${hex(via.ddra)} pins ${hex(via.peek(1))}   port B (${b}) OR ${hex(via.orb)} DDR ${hex(via.ddrb)} pins ${hex(via.peek(0))}`,
    `T1 ${hex(via.t1Counter, 4)} latch ${hex(via.t1Latch, 4)}   T2 ${hex(via.t2Counter, 4)}${via.acr & 0x20 ? ' counting lines' : ''}`,
    `ACR ${hex(via.acr)}  PCR ${hex(via.pcr)}  IFR ${hex(via.ifr)}  IER ${hex(via.ier)}  IRQ ${onOff(via.irq)}`,
  ].join('\n');
}

const MODES = [
  '40-column text', '40-column colour text', '80-column text', '80-column text',
  '280x192', '280x192 in colour', '560x192', '140x192 in 16 colours',
];

function dumpVideo(m: Apple3Machine): string {
  const v = m.video;
  const { t } = m.beam();
  return [
    `Mode ${hex(v.mode, 1)}: ${MODES[(v.mode & 3) | (v.mode & 8) >> 1]}, page ${v.page2 ? 2 : 1}`,
    `Smooth scroll ${onOff(v.smoothScroll)} by ${v.scroll}  font download ${onOff(v.download)}`,
    `Beam on line ${Math.floor(t / APPLE3_TICKS_PER_LINE)}, tick ${t % APPLE3_TICKS_PER_LINE}`,
  ].join('\n');
}

function dumpClock(m: Apple3Machine): string {
  const t = m.clock.getTime();
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${two(t.month)}-${two(t.day)} ${two(t.hour)}:${two(t.min)}:${two(t.sec)}  day ${t.weekday + 1} of the week\n`
    + `Latches ${[...m.clock.latches].map(v => hex(v)).join(' ')}  interrupt ${onOff(m.clock.irq)}`;
}

function dumpDrives(m: Apple3Machine): string {
  const d = m.disk;
  return `Selected: ${d.selection}  motor ${onOff(d.motorOn)}\n`
    + Array.from({ length: d.fitted }, (_, n) => `.D${n + 1} track ${d.getUnitQuarterTrack(n) / 4}${d.getDiskImage(n) ? '' : ' (empty)'}`).join('  ');
}

export function apple3Chips(m: Apple3Machine): readonly ChipSection[] {
  return [
    { name: 'map', description: 'Environment, zero page and bank registers', dump: () => dumpMap(m) },
    { name: 'dvia', description: 'VIA at $FFD0: environment and zero page', dump: () => dumpVia(m.dVia, 'environment', 'zero page') },
    { name: 'evia', description: 'VIA at $FFE0: bank, interrupts and DAC', dump: () => dumpVia(m.eVia, 'bank, IRQs', 'DAC') },
    { name: 'video', description: 'Video mode, smooth scroll and the beam', dump: () => dumpVideo(m) },
    { name: 'clock', description: 'MM58167 real-time clock', dump: () => dumpClock(m) },
    { name: 'drives', description: 'Drive selection and head positions', dump: () => dumpDrives(m) },
  ];
}
