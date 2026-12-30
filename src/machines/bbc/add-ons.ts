/**
 * The BBC Micro's add-ons, as the Peripherals pane lists them: the disc
 * interface (the 8271 or 1770 DFS upgrade), sideways RAM boards and the second
 * processor. Pure data; all are fitted at build time, so each change rebuilds the machine. The
 * sideways RAM rows share one setting (a socket bit mask), so their switches
 * are drawn by `ui/add-ons.tsx`.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import { BBC_SWR_GROUPS } from './models.ts';

/** The Model A's, and part of the Model B's. */
export const BBC_A_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'disk', label: 'Disk system', category: 'storage', setting: 'bbc-disk-system', fit: 'rebuild',
    title: 'Which floppy disc interface is fitted — the original Intel 8271 Acorn DFS, '
      + 'the later WD1770 upgrade, or none. The interface ROM is loaded at build time.',
    choices: [
      { value: 'none', label: 'None', title: 'No disc interface fitted' },
      { value: 'acorn', label: 'Acorn DFS (8271)', title: 'Original Acorn DFS with the Intel 8271 controller (single density)' },
      { value: '1770', label: 'Acorn 1770 DFS', title: 'Later Acorn DFS with the WD1770 controller' },
    ],
  },
  ...BBC_SWR_GROUPS.map((group): PeripheralInfo => ({
    id: `swr${group.mask.toString(16)}`, label: `Sideways RAM, banks ${group.label}`, category: 'memory',
    setting: 'bbc-swr', fit: 'rebuild',
    title: `Fit sideways RAM in ROM sockets ${group.label}: the MOS sees four 16K banks it can write `
      + 'to once they are selected (utility ROMs such as *SRLOAD write them). The board also adds the '
      + 'rest of the sixteen ROM sockets to the BBC\'s own four. Load a ROM image into a '
      + 'bank from the ROM pane. The contents survive BREAK but not a rebuild.',
  })),
];

const NO_SECOND = { value: 'none', label: 'None', title: 'Nothing on the Tube connector' };
const SECOND_6502 = { value: '6502', label: '6502 (3 MHz)', title: 'Acorn\'s 6502 Second Processor: a 3 MHz 65C02 with 64K of RAM' };
const SECOND_Z80 = { value: 'z80', label: 'Z80 (6 MHz)', title: 'Acorn\'s Z80 Second Processor: a 6 MHz Z80B with 64K of RAM, for CP/M' };

const SECOND_PROCESSOR: PeripheralInfo = {
  id: 'tube', label: 'Second processor', category: 'expansion', setting: 'bbc-second-processor', fit: 'rebuild',
  // The BBC's half of the software is in the DFS ROM.
  needs: { setting: 'bbc-disk-system', when: ['acorn', '1770'] },
  title: 'A second computer on the Tube connector, with its own CPU and 64K of RAM. Languages and '
    + 'programs run on it, while the BBC looks after the keyboard, screen, sound and discs. '
    + 'Programs written straight to the BBC\'s own hardware or screen memory do not work with one fitted.',
  romFailId: 'bbc-tube',
  choices: [NO_SECOND, SECOND_6502, SECOND_Z80],
};

export const BBC_ADD_ONS: readonly PeripheralInfo[] = [...BBC_A_ADD_ONS, SECOND_PROCESSOR];

/** The B+'s: its board has the disc interface, with either controller. Its RAM
 *  is a size, not a part: see `ui/hardware-section.tsx`. */
export const BBC_PLUS_ADD_ONS: readonly PeripheralInfo[] = BBC_ADD_ONS.filter(p => p.category !== 'memory');

/** The Master's: the BBC's half of the software is in its OS, and the 65C102 goes
 *  inside it. The setting is its own, as the Model B has no room for that one. */
export const BBC_MASTER_ADD_ONS: readonly PeripheralInfo[] = [{
  ...SECOND_PROCESSOR,
  setting: 'bbc-master-second-processor',
  needs: undefined,
  title: `${SECOND_PROCESSOR.title} Changing this also sets the Master's *CONFIGURE options for it.`,
  choices: [
    NO_SECOND,
    { value: '65c102', label: '65C102 Turbo (4 MHz)', title: 'Acorn\'s 65C102 Co-Processor, fitted inside the Master: a 4 MHz 65C102 with 64K of RAM' },
    SECOND_6502,
    SECOND_Z80,
  ],
}];
