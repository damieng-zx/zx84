/**
 * The MSX's add-ons, as the Peripherals pane lists them: the floppy disk
 * interface cartridge. Pure data; its live fit (ROM load then reset) is in
 * `ui/add-ons.tsx`.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const MSX_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'floppy', label: 'Disk interface', category: 'storage', setting: 'msx-floppy', fit: 'live',
    title: 'Floppy disk interface (WD2793 + Disk BASIC ROM in slot 3) — drives A:/B:',
    romFailId: 'msxdisk',
  },
];
