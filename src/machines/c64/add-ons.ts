/**
 * The C64's add-ons, as the Peripherals pane lists them: the disk drive on the
 * serial bus. Pure data; plugging it in or out rebuilds the machine (a disk in
 * the drive carries across). Which drive it is, a 1541, 1571 or 1581, is the
 * Drives pane's Model menu.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const C64_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'drive', label: 'Disk drive', category: 'storage', setting: 'c64-drive', fit: 'rebuild',
    title: 'Plug a disk drive (device 8) into the serial bus: a 1541, 1541-II, 1571 or 1581, chosen in the Drives pane',
  },
];
