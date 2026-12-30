/** The PET's chips for the debugger's `chip_state`. */

import type { M6522 } from '@/cores/m6522.ts';
import type { M6820 } from '@/cores/m6820.ts';
import type { ChipSection } from '@/debug/chip-state.ts';
import { cbmDriveChips } from '@/machines/shared/cbm/drive-services.ts';
import { hex16, hex8 } from '@/utils/hex.ts';
import { IEEE_ATN, IEEE_DATA_SHIFT, IEEE_DAV, IEEE_EOI, IEEE_NDAC, IEEE_NRFD } from './ieee-lines.ts';
import type { PetMachine } from './pet-machine.ts';

const LINES = [
  [IEEE_ATN, 'ATN'], [IEEE_DAV, 'DAV'], [IEEE_NRFD, 'NRFD'], [IEEE_NDAC, 'NDAC'], [IEEE_EOI, 'EOI'],
] as const;

/** Who holds which IEEE-488 lines low. */
function lines(v: number): string {
  const held = LINES.filter(([bit]) => (v & bit) !== 0).map(([, name]) => name).join(' ') || 'no control line';
  return `${held}, data $${hex8((v >> IEEE_DATA_SHIFT) & 0xFF)}`;
}

function dumpPia(pia: M6820, base: number, notes: string[]): string {
  const port = (name: string, i: 0 | 1, inputs: number, c2: boolean): string =>
    `Port ${name}  $${hex16(base + i * 2)} = $${hex8(pia.out[i])}  direction $${hex8(pia.ddr[i])}  pins in $${hex8(inputs)}  ` +
    `control $${hex8(pia.cr[i])}  C${name}2 ${c2 ? 'high' : 'low'}${(i === 0 ? pia.irqA : pia.irqB) ? '  interrupt' : ''}`;
  return [port('A', 0, pia.portAInput, pia.ca2), port('B', 1, pia.portBInput, pia.cb2), ...notes].join('\n');
}

function dumpVia(m: PetMachine, via: M6522): string {
  return [
    `Port B  $E840 = $${hex8(via.orb)}  direction $${hex8(via.ddrb)}  pins in $${hex8(via.portBInput)}`,
    `Port A  $E841 = $${hex8(via.ora)}  direction $${hex8(via.ddra)}  pins in $${hex8(via.portAInput)}`,
    `Timer 1  counter $${hex16(via.t1Counter)}  latch $${hex16(via.t1Latch)}  ${via.acr & 0x40 ? 'free-running' : 'one-shot'}`,
    `Timer 2  counter $${hex16(via.t2Counter)}  latch $${hex16(via.t2Latch)}`,
    `ACR $${hex8(via.acr)}  PCR $${hex8(via.pcr)}  SR $${hex8(via.sr)}  CB2 ${via.cb2Out ? 'high' : 'low'}`,
    `IFR $${hex8(via.ifr)}  IER $${hex8(via.ier)}${via.irq ? '  interrupt' : ''}`,
    `Characters ${m.video.lowerCase ? 'lower case' : 'graphics'}, retrace ${m.video.retrace ? 'high' : 'low'}`,
  ].join('\n');
}

export function petChips(m: PetMachine): ChipSection[] {
  const { crtc } = m;
  return [
    {
      name: 'pia1', description: 'PIA 1 ($E810): keyboard, cassette 1, retrace interrupt, EOI',
      dump: () => dumpPia(m.pia1, 0xE810, [`Cassette motor ${m.motorOn ? 'on' : 'off'}, button ${m.tapeSense ? 'down' : 'up'}`]),
    },
    {
      name: 'pia2', description: 'PIA 2 ($E820): IEEE-488 data, NDAC, DAV',
      dump: () => dumpPia(m.pia2, 0xE820, [`PET pulls ${lines(m.serialOut)}`, `Drives pull ${lines(m.iec.drivePulls)}`]),
    },
    {
      name: 'via', description: 'VIA ($E840): IEEE-488 ATN and NRFD, character set, sound, user port, timers',
      dump: () => dumpVia(m, m.via),
    },
    ...(crtc ? [{
      name: 'crtc', description: 'The 6845 ($E880): size, timing and start of the screen',
      dump: () => [
        `R0-R17  ${[...crtc.regs].map((v) => hex8(v)).join(' ')}`,
        `${m.video.cyclesPerLine} cycles × ${m.video.lines} lines, start $${hex16(0x8000 + m.video.textStart * (m.board.columns / 40))}, ` +
          `${m.video.reversed ? 'reversed' : 'normal'}, line ${m.video.rasterLine}`,
      ].join('\n'),
    }] : []),
    ...cbmDriveChips(m.drives),
  ];
}
