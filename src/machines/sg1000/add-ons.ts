/**
 * The SC-3000's add-ons, as the Peripherals pane lists them, and the ROM the
 * SF-7000 needs. The console has none.
 */

import type { AuxRomRequest, PeripheralInfo } from '@/machines/machine.ts';
import type { Sf7000 } from './sf7000.ts';

export const SF7000_SETTING = 'sc3000-sf7000';
/** Hosted under the ROM base (`roms/sega/`): 8K, CRC-32 D76810B8. */
export const SF7000_ROM = 'sega/sf7000.rom';

export const SC3000_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'sf7000', label: 'SF-7000 disk drive', category: 'storage', setting: SF7000_SETTING, fit: 'rebuild',
    title: 'A 3" disk drive and 64K of RAM, in the cartridge slot in place of a cartridge. '
      + 'It starts from a system disk, such as Disk BASIC. Changing it restarts the machine.',
    romFailId: 'sf7000',
  },
];

export function sf7000RomRequest(unit: Sf7000): AuxRomRequest {
  return {
    expectedBytes: 0x2000,
    cacheKey: 'sf7000-rom', source: SF7000_ROM,
    fetchingMsg: 'Fetching SF-7000 ROM…',
    loadedMsg: n => `SF-7000 ROM loaded (${n} bytes)`,
    failMsg: 'Failed to load the SF-7000 ROM', failId: 'sf7000',
    apply: data => unit.loadRom(data), awaitLoad: true,
  };
}
