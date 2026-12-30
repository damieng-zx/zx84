/** The Osborne 1's add-ons, as the Peripherals pane lists them. Pure data. */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const OSBORNE_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'double-density', label: 'Double density', category: 'storage', setting: 'osborne-double-density', fit: 'live',
    title: 'The double-density disk board: 200K a disk instead of 100K. Without it, double-density disks cannot be read',
  },
];
