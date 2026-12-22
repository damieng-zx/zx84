/**
 * The Lynx's add-ons, as the Peripherals pane lists them: the FD1793 disk
 * interface of the 96K and 128K. Pure data; switching it off removes the DOS
 * ROM socket and hides the Drives pane, so the machine rebuilds.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const LYNX_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'fdc', label: 'Floppy disks', category: 'storage', setting: 'lynx-fdc', fit: 'rebuild',
    title: 'Fit the FD1793 disk interface and load its DOS ROM',
  },
];
