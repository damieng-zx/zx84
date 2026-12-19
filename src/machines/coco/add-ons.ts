/**
 * The CoCo's add-ons, as the Peripherals pane lists them: the FD-500 disk
 * controller cartridge. Pure data; its live fit (ROM load, then a power cycle)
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
