/**
 * The VIC-20's add-ons, as the Peripherals pane lists them: expansion RAM on
 * the cartridge port and the disk drive on the serial bus. Pure data; RAM is
 * fitted with the power off, so each change rebuilds the machine.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import { VIC20_RAM_CHOICES, VIC20_RAM_LABELS } from './options.ts';

export const VIC20_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'drive', label: 'Disk drive', category: 'storage', setting: 'vic20-drive', fit: 'rebuild',
    title: 'Plug a disk drive (device 8) into the serial bus: a 1541, 1541-II, 1571 or 1581, chosen in the Drives pane',
  },
  {
    id: 'ram', label: 'RAM', category: 'memory', setting: 'vic20-ram', fit: 'rebuild',
    title: 'Expansion RAM on the cartridge port. 3K fills $0400-$0FFF; 8K, 16K and 24K '
      + 'fill BLK1-3 ($2000-$7FFF). Programs say which they need.',
    choices: VIC20_RAM_CHOICES.map(c => ({ value: c, label: VIC20_RAM_LABELS[c] })),
  },
  {
    id: 'blk5', label: 'RAM $A000/BLK5', category: 'memory', setting: 'vic20-blk5', fit: 'rebuild',
    title: 'Fit 8K of RAM at $A000-$BFFF (BLK5), where cartridges usually go',
  },
];
