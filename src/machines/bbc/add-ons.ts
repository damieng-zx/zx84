/**
 * The BBC Micro's add-ons, as the Peripherals pane lists them: the disc
 * interface (the 8271 or 1770 DFS upgrade) and sideways RAM boards. Pure data;
 * both are fitted at build time, so each change rebuilds the machine. The
 * sideways RAM rows share one setting (a socket bit mask), so their switches
 * are drawn by `ui/add-ons.tsx`.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import { BBC_SWR_GROUPS } from './models.ts';

export const BBC_ADD_ONS: readonly PeripheralInfo[] = [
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

/** The B+'s: its board has the disc interface, with either controller. Its RAM
 *  is a size, not a part: see `ui/hardware-section.tsx`. */
export const BBC_PLUS_ADD_ONS: readonly PeripheralInfo[] = BBC_ADD_ONS.filter(p => p.id === 'disk');
