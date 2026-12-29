/**
 * The Plus/4's add-ons, as the Peripherals pane lists them: the disk drives
 * and a 256K RAM board. Pure data; each change rebuilds the
 * machine.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const PLUS4_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'drive', label: 'Disk drive', category: 'storage', setting: 'plus4-drive', fit: 'rebuild',
    title: 'Plug in a disk drive (device 8): a 1541, 1541-II, 1571 or 1581 on the serial bus, or a 1551 on the expansion port, chosen in the Drives pane',
  },
  {
    id: 'ram', label: 'RAM expansion', category: 'memory', setting: 'plus4-expansion', fit: 'rebuild',
    title: 'Fit a 256K RAM board: the Hannes/Solder 64K banking, or the CSORY 16K window (both use $FD15/$FD16)',
    choices: [
      { value: 'none', label: 'None' },
      { value: 'hannes', label: 'Hannes 256K' },
      { value: 'csory', label: 'CSORY 256K' },
    ],
  },
];
