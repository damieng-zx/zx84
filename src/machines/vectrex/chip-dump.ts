/**
 * The Vectrex's chips for the debugger's `chip_state`: the 6522 VIA with what
 * each of its lines drives on this board, the AY-3-8912, the analogue board
 * (integrators, sample-and-holds, mux, ramp, zero, blank, comparator), and the
 * cartridge when one is fitted.
 *
 * Everything is read from the chips' own state, never through the bus: no VIA
 * flag is cleared (`peek`, not `read`), the PSG's bus is not driven, and the
 * VIA and analogue board are not clocked up to the CPU first. The wiring
 * follows the repair manual and the GCE programmer's notes, as analog.ts and
 * psg-bus.ts set it out:
 *
 *   - port A: the DAC (signed, $80 most negative) and the PSG's data bus;
 *   - PB0 mux inhibit (0 = the selected S/H follows the DAC), PB1-2 the mux
 *     channel (0 Y, 1 XY offset, 2 Z, 3 sound), PB3 PSG BC1, PB4 PSG BDIR,
 *     PB5 the comparator (in), PB6 the cartridge's bank line, PB7 /RAMP;
 *   - CA1 controller 2's button 4, CA2 /ZERO, CB2 /BLANK (the shift register).
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ayLines } from '@/debug/chips/ay-3-891x.ts';
import type { HexFormat } from '@/debug/chips/format.ts';
import { viaLines } from '@/debug/chips/m6522.ts';
import { brightness } from './analog.ts';
import { VECTREX_CART_WINDOW, VECTREX_CPU_CLOCK } from './constants.ts';
import type { VectrexMachine } from './vectrex-machine.ts';

/** Motorola notation: $3F. */
const hx: HexFormat = (v, digits = 2) => '$' + (v >>> 0).toString(16).toUpperCase().padStart(digits, '0');

const signed8 = (v: number): number => (v & 0x80 ? (v & 0xFF) - 256 : v & 0xFF);
const sign = (v: number): string => (v > 0 ? `+${v}` : `${v}`);

/** The mux channels on the 4052's X half (the DAC's side). */
const MUX_X = ['Y axis S/H', 'XY offset S/H', 'Z (brightness) S/H', 'sound (to the speaker)'] as const;
/** The pots on its Y half (the comparator's side). */
const MUX_Y = ['controller 1 X', 'controller 1 Y', 'controller 2 X', 'controller 2 Y'] as const;
/** BDIR, BC1 → what the PSG does. */
const PSG_BUS = ['inactive', 'read the selected register onto port A', 'write port A into the selected register', 'latch port A as the register number'] as const;

/** The level PB0-7 sits at: ORB where DDRB is an output, the pin otherwise. */
function portB(m: VectrexMachine): number { return m.via.peek(0); }

/** Buttons 1-4 of each controller held down, from the PSG port's active-low lines. */
function buttonText(buttons: number): string {
  const held = (player: number): string => {
    const down = [1, 2, 3, 4].filter(n => (buttons & (1 << (player * 4 + n - 1))) === 0);
    return down.length > 0 ? `button${down.length > 1 ? 's' : ''} ${down.join(', ')} down` : 'no buttons';
  };
  return `controller 1 ${held(0)}, controller 2 ${held(1)}`;
}

function dumpVia(m: VectrexMachine): string {
  const via = m.via;
  const b = portB(m);
  const dac = signed8(via.portAPins);
  const mux = (b >> 1) & 3;
  const psg = PSG_BUS[(((b >> 4) & 1) << 1) | ((b >> 3) & 1)];
  const t1Ramp = (via.acr & 0x80) !== 0;
  return viaLines(via, {
    hex: hx, base: 0xD000, clockHz: VECTREX_CPU_CLOCK,
    ports: [
      `DAC ${sign(dac)}, and the PSG's data bus`,
      'mux, PSG bus, comparator, cart bank, /RAMP',
    ],
    pins: ['/ZERO', 'controller 2 button 4', '/BLANK', 'not connected'],
    notes: [
      `  PB0 mux ${b & 0x01 ? 'inhibited: the S/Hs hold' : `on: ${MUX_X[mux]} follows the DAC`}; ` +
        `PB1-2 channel ${mux} (${MUX_X[mux]}; comparator sees ${MUX_Y[mux]})`,
      `  PB3-4 PSG BC1 ${(b >> 3) & 1}, BDIR ${(b >> 4) & 1}: ${psg}`,
      `  PB5 comparator ${b & 0x20 ? 'high: the pot is above the DAC' : 'low: the pot is not above the DAC'}`,
      `  PB6 cart bank line ${b & 0x40 ? 'high' : 'low'}${via.ddrb & 0x40 ? '' : ' (an input, on its pull-up)'}`,
      `  PB7 /RAMP ${b & 0x80 ? 'high: integrators stopped' : 'low: integrators running'}${t1Ramp ? ' (driven by T1)' : ''}`,
      `  CA2 /ZERO ${via.ca2Out ? 'high' : 'low: integrators held at the centre'}; ` +
        `CB2 /BLANK ${via.cb2Out ? 'high: beam on' : 'low: beam blanked'}`,
    ],
  }).join('\n');
}

function dumpPsg(m: VectrexMachine): string {
  return ayLines(m.psg.ay, {
    hex: hx, ports: 1,
    portA: `the buttons, ${hx(m.psg.buttonLines)}: ${buttonText(m.psg.buttonLines)}`,
  }).join('\n');
}

function dumpAnalog(m: VectrexMachine): string {
  const a = m.analog;
  const via = m.via;
  const b = portB(m);
  const tu = a.tuning;
  const dac = signed8(via.portAPins);
  const mux = (b >> 1) & 3;
  const half = tu.unitsPerHalfWidth;
  const pos = (v: number): string => (v / half).toFixed(3);
  const sh = (v: number): string => sign(Math.round(v));
  const z = Math.round(a.zSH);
  const lit = via.cb2Out && z > 0;
  const ramp = (b & 0x80) === 0;
  const zero = !via.ca2Out;
  const motion = zero
    ? 'zeroing: both integrators discharging towards the centre'
    : ramp
      ? `ramping: X moves ${sign(dac - Math.round(a.offsetSH))}, Y ${sign(Math.round(a.ySH - a.offsetSH))} a cycle (DAC - offset, Y S/H - offset)`
      : 'still: /RAMP is high';
  return [
    `beam at x ${pos(a.x)}, y ${pos(a.y)} (in half screen widths from the centre; the edges are ±1, the top and bottom ±1.25)`,
    `  ${motion}`,
    `DAC ${hx(via.portAPins & 0xFF)} (${sign(dac)}): always the X integrator's input`,
    `S/H  Y ${sh(a.ySH)}  XY offset ${sh(a.offsetSH)}  Z ${sh(a.zSH)}  sound ${sign(a.soundLevel)}`,
    `mux ${b & 0x01 ? 'inhibited' : 'on'}, channel ${mux}: ${MUX_X[mux]} / ${MUX_Y[mux]}`,
    `beam ${lit ? `on, brightness ${z} (${Math.round(brightness(Math.min(z, 127), tu) * 100)}% of full)` : via.cb2Out ? 'unblanked but dark (Z at or below 0)' : 'blanked (/BLANK low)'}`,
    `pots  1X ${sign(a.pots[0])}  1Y ${sign(a.pots[1])}  2X ${sign(a.pots[2])}  2Y ${sign(a.pots[3])}`,
    `comparator ${a.comparator ? 'high' : 'low'}: ${MUX_Y[mux]} (${sign(a.pots[mux])}) ${a.comparator ? 'is above' : 'is not above'} the DAC (${sign(dac)})`,
    `the board follows the VIA's pins after (cycles): ramp on ${tu.rampOnDelay}, off ${tu.rampOffDelay}; DAC to X ${tu.dacXDelay}; S/H ${tu.shDelay}; zero ${tu.zeroDelay}; blank ${tu.blankDelay}`,
  ].join('\n');
}

function dumpCart(m: VectrexMachine): string {
  const c = m.memory.cart;
  const kb = (n: number): string => `${n % 1024 === 0 ? n / 1024 : (n / 1024).toFixed(1)}K`;
  const lines = [
    `"${c.name || 'untitled'}", ${kb(c.size)}${c.hasHeader ? ', "g GCE" header: the executive runs it' : ', no "g GCE" header: the executive runs Mine Storm'}`,
  ];
  if (c.banked) {
    lines.push(`two 32K banks on PB6; bank ${c.bank} at $0000-$7FFF (image offset ${hx(c.bank * VECTREX_CART_WINDOW, 5)}), ` +
      `PB6 ${portB(m) & 0x40 ? 'high' : 'low'}`);
  } else if (c.size > VECTREX_CART_WINDOW) {
    lines.push(`flat from $0000 to ${hx(c.size - 1, 4)}, running on past $8000`);
  } else if (c.size < VECTREX_CART_WINDOW) {
    lines.push(`repeats every ${kb(c.size)} through $0000-$7FFF`);
  } else {
    lines.push('fills $0000-$7FFF');
  }
  return lines.join('\n');
}

export function vectrexChips(m: VectrexMachine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'via', description: 'The 6522 VIA ($D000-$D7FF): DAC and PSG bus, mux, ramp, zero, blank, timers', dump: () => dumpVia(m) },
    { name: 'psg', description: 'The AY-3-8912 (through the VIA): three tones, noise, envelope, and the buttons on port A', dump: () => dumpPsg(m) },
    { name: 'analog', description: 'The analogue board: integrators, sample-and-holds, mux, beam and comparator', dump: () => dumpAnalog(m) },
  ];
  if (m.memory.cart.fitted) {
    chips.push({ name: 'cart', description: 'The cartridge ($0000-$7FFF): size, layout and the bank PB6 selects', dump: () => dumpCart(m) });
  }
  return chips;
}
