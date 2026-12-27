/**
 * The VIC-20's ROM sockets: BASIC, the KERNAL and the character ROM, each
 * independently overridable. The cartridge slot takes `.crt` files and raw or
 * load-address ROM images.
 */

import { CbmRomService, cbmRomSockets } from '@/machines/shared/cbm/rom-service.ts';
import { parseVic20Cartridge, type Vic20Cartridge } from '../cartridge.ts';
import { VIC20_ROM_CHIP_SIZES, VIC20_ROM_SLOT_LABELS } from '../models.ts';
import type { Vic20Machine } from '../vic20-machine.ts';

export function vic20RomService(m: Vic20Machine): CbmRomService<Vic20Cartridge> {
  return new CbmRomService(m, cbmRomSockets(VIC20_ROM_SLOT_LABELS, VIC20_ROM_CHIP_SIZES), parseVic20Cartridge);
}
