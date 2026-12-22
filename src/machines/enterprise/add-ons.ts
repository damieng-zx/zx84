/**
 * The Enterprise's add-ons, as the Peripherals pane lists them: the EXDOS disk
 * card. Pure data; its ROM is fitted at build time, so toggling it rebuilds the
 * machine. Extension ROMs (EPDOS, ZozoTools, …) go in the ROM pane's sockets.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const ENTERPRISE_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'exdos', label: 'EXDOS disk card', category: 'storage', setting: 'enterprise-exdos', fit: 'rebuild',
    title: 'EXDOS disk card: a WD1770 and the EXDOS 1.3 ROM, four drives of '
      + 'disks (.img, .dsk, .hfe or .scp). A disk in A: boots when it is loaded.',
  },
];
