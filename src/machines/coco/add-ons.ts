/**
 * The CoCo's add-ons, as the Peripherals pane lists them: the FD-500 disk
 * controller cartridge, and on the CoCo 3 the 512K RAM upgrade. Pure data; its live fit (ROM load, then a power cycle)
 * is in `ui/add-ons.tsx`.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const COCO_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'fdc', label: 'Disk controller', category: 'storage', setting: 'coco-fdc', fit: 'live',
    title: 'FD-500 disk controller cartridge (WD1793 + Disk Extended Color BASIC 1.1): drives 0-3. It fills the cartridge port.',
    romFailId: 'cocodisk',
  },
];

export const COCO3_ADD_ONS: readonly PeripheralInfo[] = [
  ...COCO_ADD_ONS,
  {
    id: 'ram512k', label: '512K RAM', category: 'memory', setting: 'coco3-512k', fit: 'live',
    title: 'The 512K RAM upgrade (blocks $00-$3F) in place of the stock 128K. Changing it switches the machine off and on.',
  },
];
