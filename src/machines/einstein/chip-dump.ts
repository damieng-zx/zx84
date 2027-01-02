/**
 * The Einstein's chips for the debugger's `chip_state`: the video chip (the
 * TC-01's TMS9929A, the 256's V9938), the AY-3-8910 and the keyboard it scans,
 * the Z80 CTC as the board wires it, the TC-01's PIO and what is plugged into it,
 * the WD1770, and the board's own latches
 * (the ROM overlay, the keyboard/ADC/fire interrupt sources, the status port,
 * the ADC).
 *
 * Everything is read from the chips' own state, never through the ports: no
 * VDP status flag is cleared, port 0x24 is not touched (any access flips the
 * ROM overlay), port 0x20 is not read (that clears the keyboard interrupt),
 * and the WD1770 is read through `debugState`, not its status register. The
 * wiring follows the I/O decode in `einstein-io.ts` (MAME's einstein driver):
 * CTC channels 0-2 clocked by the 2 MHz system clock on CLK/TRG, ZC/TO0-1 the
 * 8251's transmit and receive clocks, ZC/TO2 chained to CLK/TRG3.
 */

import type { ChipSection } from '@/debug/chip-state.ts';
import { ayLines } from '@/debug/chips/ay-3-891x.ts';
import { cHex as hx, setBits } from '@/debug/chips/format.ts';
import { tmsLines } from '@/debug/chips/tms9918a.ts';
import { v9938Lines } from '@/debug/chips/v9938.ts';
import { wd179xLines } from '@/debug/chips/wd179x.ts';
import { ctcLines } from '@/debug/chips/z80-ctc.ts';
import { pioLines } from '@/debug/chips/z80-pio.ts';
import { Tms9918a } from '@/cores/tms9918a.ts';
import type { V9938 } from '@/cores/v9938.ts';
import {
  EINSTEIN_ADC_INT_VECTOR, EINSTEIN_CPU_CLOCK, EINSTEIN_FIRE_INT_VECTOR, EINSTEIN_INT_ADC,
  EINSTEIN_INT_FIRE, EINSTEIN_INT_KEY, EINSTEIN_KEY_INT_VECTOR, EINSTEIN_256_VDP_INT_VECTOR,
} from './constants.ts';
import type { EinsteinMachine } from './einstein-machine.ts';
import type { EinsteinSpeechUnit } from './speech-unit.ts';

/** The PSG's I/O ports carry the keyboard scan: port A selects rows, port B
 *  reads their columns. */
function dumpPsg(m: EinsteinMachine): string {
  const mask = m.keyboard.selectedRows;
  const rows = [0, 1, 2, 3, 4, 5, 6, 7].filter(r => (mask & (1 << r)) === 0);
  return [
    ...ayLines(m.ay, {
      hex: hx,
      portA: 'keyboard row select, a 0 selects a row',
      portB: 'keyboard columns, a 0 is a key down',
    }),
    rows.length === 0
      ? `keyboard: no row selected (mask ${hx(mask)})`
      : `keyboard: row${rows.length === 1 ? '' : 's'} ${rows.join(' ')} selected (mask ${hx(mask)}), ` +
        `columns read ${hx(m.keyboard.readColumns())}`,
  ].join('\n');
}

function dumpPaging(m: EinsteinMachine): string {
  const kb = m.config.romSizeKB;
  return m.memory.romPagedIn
    ? [
      `ROM overlay on: the ${kb}KB MOS reads at 0x0000` +
        `${m.config.romMirrored ? ` and again at ${hx(kb * 1024, 4)}` : ''}, and 0x4000-0x7FFF reads 0xFF`,
      'writes to 0x0000-0x7FFF land in the RAM underneath; 0x8000-0xFFFF is RAM',
      'port 0x24 (any read or write) pages the MOS out',
    ].join('\n')
    : [
      'ROM overlay off: all 64KB reads and writes RAM',
      'port 0x24 (any read or write) pages the MOS back in',
    ].join('\n');
}

/** The board's own interrupt sources, the status port and the ADC. */
function dumpBoard(m: EinsteinMachine): string {
  const is256 = m.config.vdp === 'v9938';
  const source = (bit: number, name: string, vector: number): string =>
    `  ${name.padEnd(9)} vector ${hx(vector)}  ${(m.boardIntMask & bit) !== 0 ? 'enabled' : 'masked'}, ` +
    `${(m.boardIntPending & bit) !== 0 ? 'requesting' : 'idle'}`;
  const status = m.keyboard.statusByte();
  const held = setBits(~status & 0xE3, ['fire 1', 'fire 2', null, null, null, 'GRAPH', 'CONTROL', 'SHIFT']);
  const lines = [
    'interrupt sources, in daisy-chain order (keyboard above the CTC, the rest below it):',
    source(EINSTEIN_INT_KEY, 'keyboard', EINSTEIN_KEY_INT_VECTOR) + ' (masked by port 0x20 bit 0)',
    source(EINSTEIN_INT_ADC, 'ADC', EINSTEIN_ADC_INT_VECTOR) + ' (port 0x21 bit 0)',
  ];
  if (is256) {
    const v = m.vdp as V9938;
    lines.push(`  ${'V9938'.padEnd(9)} vector ${hx(EINSTEIN_256_VDP_INT_VECTOR)}  ${m.vdpIntEnabled ? 'enabled' : 'masked'}, ` +
      `${v.interruptPending() ? 'requesting' : 'idle'} (port 0x80 bit 0)`);
  }
  lines.push(
    source(EINSTEIN_INT_FIRE, 'fire', EINSTEIN_FIRE_INT_VECTOR) + ' (port 0x25 bit 0)',
    `status port 0x20 reads ${hx(status)}: held ${held}; printer bits 2-4 idle`,
  );
  if (is256) {
    lines.push(
      `pseudo-ADC selection ${hx(m.pseudoAdc)}: joystick ${(m.pseudoAdc & 0x02) !== 0 ? 2 : 1} ` +
        `${(m.pseudoAdc & 0x05) === 0x05 ? 'Y' : (m.pseudoAdc & 0x05) === 0x04 ? 'X' : 'nothing (reads 0x7F)'}`,
      `ALPHA LOCK latch ${m.keyboard.alphaLockState ? 'on' : 'off'} (port 0x22 toggles it)`,
    );
  } else {
    lines.push(`ADC0844 MUX address ${hx(m.adcChannel)}, ${m.adcDoneAt >= 0 ? 'converting' : 'idle'}, last result ${hx(m.adcResult)}`);
  }
  return lines.join('\n');
}

function dumpSpeech(speech: EinsteinSpeechUnit): string {
  const { chip, accepted, lastSound } = speech;
  return [
    `PB6 ${chip.idle ? '0: standby' : '1: speaking'}; ${chip.ready ? 'room for a sound' : 'a sound is waiting'}`,
    `sounds taken ${accepted}${lastSound < 0 ? '' : `, the last ${lastSound}`}`,
  ].join('\n');
}

export function einsteinChips(m: EinsteinMachine): ChipSection[] {
  const vdp = m.vdp;
  const chips: ChipSection[] = [
    vdp instanceof Tms9918a
      ? { name: 'vdp', description: 'The TMS9929A VDP (0x08 data, 0x09 control): mode, tables, colours, status and sprites', dump: () => tmsLines(vdp, hx).join('\n') }
      : { name: 'vdp', description: 'The V9938 VDP (0x08-0x0B): mode, table addresses, line interrupt and the INT line', dump: () => v9938Lines(vdp, hx).join('\n') },
    { name: 'psg', description: 'The AY-3-8910 (0x02 select/read, 0x03 write): three tones, noise, envelope and the keyboard scan', dump: () => dumpPsg(m) },
    {
      name: 'ctc',
      description: 'The Z80 CTC (0x28-0x2B): the 2 MHz serial clocks and the channel 2 → 3 periodic interrupt',
      dump: () => ctcLines(m.ctc, {
        hex: hx,
        clockHz: EINSTEIN_CPU_CLOCK,
        inputs: ['the 2 MHz system clock', 'the 2 MHz system clock', 'the 2 MHz system clock', 'ZC/TO2'],
        outputs: ['the 8251\'s transmit clock', 'the 8251\'s receive clock', 'CLK/TRG3'],
      }).join('\n'),
    },
  ];
  const { pio, speech } = m;
  if (pio) {
    chips.push({
      name: 'pio',
      description: 'The Z80 PIO (0x30-0x33): the printer port and the user I/O socket',
      dump: () => pioLines(pio, hx, ['the printer', 'the user I/O socket']).join('\n'),
    });
  }
  if (speech?.fitted) {
    chips.push({
      name: 'speech',
      description: 'The speech synthesiser on the user I/O socket (0x32): its SP0256-AL2',
      dump: () => dumpSpeech(speech),
    });
  }
  if (m.config.hasFDC) {
    chips.push({
      name: 'fdc',
      description: 'The WD1770 floppy controller (0x18-0x1B, drive select latch 0x23)',
      dump: () => wd179xLines(m.fdc, hx, ['A', 'B'].slice(0, m.driveCount)).join('\n'),
    });
  }
  chips.push(
    { name: 'paging', description: 'The MOS ROM overlay on the low 32KB (port 0x24)', dump: () => dumpPaging(m) },
    {
      name: 'board',
      description: m.config.vdp === 'v9938'
        ? 'The board latches: interrupt sources and masks, status port 0x20, the pseudo-ADC and ALPHA LOCK'
        : 'The board latches: interrupt sources and masks, status port 0x20 and the ADC0844',
      dump: () => dumpBoard(m),
    },
  );
  return chips;
}
