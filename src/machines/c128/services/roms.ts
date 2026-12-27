/**
 * The C128's ROM sockets: BASIC low, BASIC high, the system ROM, the character
 * ROM, and C64 mode's BASIC and KERNAL, each independently overridable. The
 * cartridge slot takes a 64 cartridge (64 mode) or a 128 function ROM the 128
 * runs from (128 mode), as `.crt` or a bare 8K/16K/32K image.
 */

import { CbmRomService, cbmRomSockets } from '@/machines/shared/cbm/rom-service.ts';
import type { C128Machine, C128CartridgeItem } from '../c128-machine.ts';
import { parseC128Cartridge } from '../function-rom.ts';
import { C128_ROM_CHIP_SIZES, C128_ROM_SLOT_LABELS } from '../models.ts';

export function c128RomService(m: C128Machine): CbmRomService<C128CartridgeItem> {
  return new CbmRomService<C128CartridgeItem>(m, cbmRomSockets(C128_ROM_SLOT_LABELS, C128_ROM_CHIP_SIZES), (data, name) => {
    const parsed = parseC128Cartridge(data, name);
    return 'rom' in parsed ? { cart: parsed.rom } : parsed;
  });
}
