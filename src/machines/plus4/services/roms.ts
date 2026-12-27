/**
 * The Plus/4's ROM sockets: the KERNAL and BASIC (and, on the Plus/4, the two
 * 3+1 function ROMs), each independently overridable. The cartridge slot takes
 * `.crt` files and raw ROM images.
 */

import { CbmRomService, cbmRomSockets } from '@/machines/shared/cbm/rom-service.ts';
import { parsePlus4Cartridge, type Plus4Cartridge } from '../cartridge.ts';
import { plus4RomChipSizes, plus4RomSlotLabels } from '../models.ts';
import type { Plus4Machine } from '../plus4-machine.ts';

export function plus4RomService(m: Plus4Machine): CbmRomService<Plus4Cartridge> {
  return new CbmRomService(m, cbmRomSockets(plus4RomSlotLabels(m.model), plus4RomChipSizes(m.model)), parsePlus4Cartridge);
}
