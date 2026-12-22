/**
 * The Apple I's chips for the debugger's `chip_state`: the 6820 PIA that joins
 * the keyboard and the video terminal to the CPU, the terminal itself, and the
 * Apple Cassette Interface when one is fitted.
 *
 * Everything is read from the chips' own state, never through the bus: reading
 * KBD would clear the key-waiting flag, and touching the ACI's I/O page would
 * toggle the tape output. The PIA's port B pin 7 is the terminal's busy line,
 * which the board drives continuously; the dump puts its present level on the
 * pin, as the bus read does, so the pins shown are the ones a read would see.
 *
 * Wiring (Apple-1 Operation Manual and the Woz Monitor listing): the PIA's
 * registers are KBD $D010, KBDCR $D011, DSP $D012, DSPCR $D013. The keyboard
 * puts its 7-bit code on port A with bit 7 high and strobes CA1, which sets
 * KBDCR bit 7 until KBD is read (bit 7 is low only before the first key). The Monitor makes PB0-6 outputs (DDR $7F) for
 * the character and reads PB7, high while the terminal is busy; the terminal
 * takes one character per 1/60 s. The ACI's ROM is at $C100-$C1FF and any access
 * to $C000-$C0FF toggles its output flip-flop; the input is bit 7 of a read.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import type { HexFormat } from '@/debug/chips/format.ts';
import { piaLines } from '@/debug/chips/m6820.ts';
import type { Apple1Machine } from './apple1-machine.ts';
import { APPLE1_CPU_CLOCK, APPLE1_PIA_BASE, APPLE1_TERMINAL_COLS, APPLE1_TERMINAL_ROWS } from './constants.ts';

/** The Apple I's own notation, as its manual and the Monitor write hex: $D010. */
export const dollarHex: HexFormat = (v, digits = 2) => `$${(v >>> 0).toString(16).toUpperCase().padStart(digits, '0')}`;
const hx = dollarHex;

/** PB7: the terminal's busy line. */
const DISPLAY_BUSY = 0x80;

function keyName(code: number): string {
  if (code === 0x0D) return 'RETURN';
  if (code === 0x1B) return 'ESC';
  if (code === 0x5F) return '"_" (rub out)';
  if (code < 0x20) return `CTRL-${String.fromCharCode(code + 0x40)}`;
  return `"${String.fromCharCode(code)}"`;
}

function dumpPia(m: Apple1Machine): string {
  const p = m.pia;
  // The busy line is a pin the terminal drives; put its present level there,
  // as the bus read does, so `pins` is what a read of DSP would see.
  p.portBInput = m.displayBusy ? DISPLAY_BUSY : 0;
  const key = p.portAInput & 0x7F;
  const lines = piaLines(p, {
    hex: hx,
    base: APPLE1_PIA_BASE,
    ports: ['KBD: the keyboard', 'DSP: the terminal (PB0-6 the character, PB7 busy)'],
    lines: ['key strobe', 'not connected', 'not connected', 'display write strobe'],
  });
  lines.push(
    (p.portAInput & 0x80) === 0
      ? 'keyboard: no key since reset'
      : `keyboard: last key ${hx(key)} ${keyName(key)}; ${p.cra & 0x80 ? 'waiting to be read (KBDCR bit 7)' : 'already read'}`,
    `display: PB7 ${m.displayBusy ? 'high, the terminal is busy' : 'low, the terminal is ready'}`,
    'IRQA and IRQB are not connected: the Monitor polls the flags',
  );
  return lines.join('\n');
}

function dumpTerminal(m: Apple1Machine): string {
  const t = m.terminal;
  const cycles = m.displayBusyCycles;
  return [
    `${APPLE1_TERMINAL_COLS}×${APPLE1_TERMINAL_ROWS} characters; cursor at column ${t.col}, row ${t.row}, ${m.cursorShown ? 'shown' : 'hidden'} in its blink`,
    cycles > 0
      ? `busy: takes its next character in ${cycles} cycles (${((cycles * 1000) / APPLE1_CPU_CLOCK).toFixed(1)} ms)`
      : 'ready for the next character',
  ].join('\n');
}

function dumpAci(m: Apple1Machine): string {
  const rom = m.memory.aciRom;
  const loaded = rom.some(b => b !== 0);
  const c = m.cassette;
  return [
    `ROM at $C100-$C1FF ${loaded ? 'mapped' : 'mapped but not loaded (reads 0)'}; I/O page $C000-$C0FF`,
    `output flip-flop ${m.aciOutputLevel} (every access to $C0xx toggles it)`,
    `input (bit 7 of a $C0xx read) ${c.inputBit}: ${c.loaded ? `a tape is in, ${c.playing ? 'playing' : 'stopped'}` : 'no tape'}`,
  ].join('\n');
}

export function apple1Chips(m: Apple1Machine): ChipSection[] {
  const chips: ChipSection[] = [
    { name: 'pia', description: 'The 6820 PIA ($D010-$D013): the keyboard on port A, the terminal on port B', dump: () => dumpPia(m) },
    { name: 'terminal', description: 'The video terminal: the cursor and whether it is still busy with the last character', dump: () => dumpTerminal(m) },
  ];
  if (m.options.aci) {
    chips.push({ name: 'aci', description: 'The Apple Cassette Interface ($C000-$C1FF): its ROM, the output flip-flop and the tape input', dump: () => dumpAci(m) });
  }
  return chips;
}
