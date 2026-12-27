/**
 * The C64's ROM sockets: BASIC, the KERNAL and the character ROM, each
 * independently overridable. The cartridge slot takes `.crt` files.
 */

import { CbmRomService, cbmRomSockets } from '@/machines/shared/cbm/rom-service.ts';
import type { C64Machine } from '../c64-machine.ts';
import { parseCrt, type C64Cartridge } from '../cartridge.ts';
import { C64_ROM_CHIP_SIZES, C64_ROM_SLOT_LABELS } from '../models.ts';

export function c64RomService(m: C64Machine): CbmRomService<C64Cartridge> {
  return new CbmRomService(m, cbmRomSockets(C64_ROM_SLOT_LABELS, C64_ROM_CHIP_SIZES), parseCrt);
}
