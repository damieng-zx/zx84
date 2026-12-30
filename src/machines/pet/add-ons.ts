/**
 * The PET's add-ons, as the Peripherals pane lists them. Both go in with the
 * power off, so each change builds the machine again. A 2001's RAM is its own,
 * and is chosen in the Hardware pane (`ui/hardware-section.tsx`).
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import type { PetModel } from './models.ts';

const DRIVE: PeripheralInfo = {
  id: 'drive', label: 'Disk drive', category: 'storage', setting: 'pet-drive', fit: 'rebuild',
  title: 'Plug a 2031 disk drive (device 8) into the IEEE-488 port. It takes 1541 disks: .d64 and .g64',
};

const BOARD_64K: PeripheralInfo = {
  id: 'ram-64k', label: '64K RAM board', category: 'memory', setting: 'pet-64k-board', fit: 'rebuild',
  title: 'The board that makes an 8032 an 8096: 64K more under the screen, the I/O and the ROMs, paged by $FFF0',
};

export function petAddOns(model: PetModel): readonly PeripheralInfo[] {
  switch (model) {
    case 'pet2001': return [];
    case 'pet8032': return [DRIVE, BOARD_64K];
    default: return [DRIVE];
  }
}
