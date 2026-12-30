/**
 * The ColecoVision's add-ons, as the Peripherals pane lists them. Pure data.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const COLECOVISION_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'ram24k', label: '24K RAM', category: 'memory', setting: 'colecovision-24k-ram', fit: 'live',
    title: 'RAM at 0x2000-0x7FFF in place of the console\'s 1K, as an Adam gives a cartridge. '
      + 'The Dragon\'s Lair prototype and early Donkey Kong Arcade builds need it. Changing it restarts the console.',
  },
];
