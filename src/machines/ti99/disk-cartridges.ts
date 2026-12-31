/**
 * The cartridges that disks are for. The console has the one picked in the
 * Hardware pane in its port while the user has nothing of their own in there.
 *
 * They are Texas Instruments' and others', so zx84 does not host them: each comes
 * from the set on archive.org the library uses, and the browser keeps it.
 */

import type { BootCartridgeRequest } from '@/machines/machine.ts';
import { parseTiDumps, tiMenu, tiOnlyCartridge } from '@/media/cartridge/ti-cartridge.ts';
import { unzip } from '@/media/zip.ts';
import { packTiCartridge } from './cartridge.ts';

export type DiskCartridgeId = 'extended-basic' | 'editor-assembler' | 'plato' | 'adventure' | 'tunnels-of-doom';

/** What nearly all disks and most listings are for. */
export const EXTENDED_BASIC_ID: DiskCartridgeId = 'extended-basic';

export interface DiskCartridge {
  readonly id: DiskCartridgeId;
  readonly label: string;
  /** What it calls itself in the console's menu. Other makers' versions count. */
  readonly menu: RegExp;
  /** Its zips in TOSEC's set, one for each chip. */
  readonly zips: readonly string[];
}

export const DISK_CARTRIDGES: readonly DiskCartridge[] = [
  {
    id: 'extended-basic', label: 'Extended BASIC', menu: /\b(?:EXTENDED |X-)BASIC\b/i,
    zips: ['Extended Basic v110 (1981)(Texas Instruments)[PHM 3026].zip'],
  },
  {
    id: 'editor-assembler', label: 'Editor/Assembler', menu: /\bEDITOR\/ASSEMBLER\b/i,
    zips: [1, 2].map(part => `Editor-Assembler (1981)(Texas Instruments)(Part ${part} of 2)[PHM 3055].zip`),
  },
  {
    id: 'plato', label: 'PLATO Interpreter', menu: /\bPLATO\b/i,
    zips: [1, 2].map(part => `Plato Interpreter (1982)(Control Data)(Part ${part} of 2)[PHM 3122].zip`),
  },
  {
    id: 'adventure', label: 'Adventure', menu: /^ADVENTURE\b/i,
    zips: ['Adventure (1981)(Adventure International)[PHM 3041].zip'],
  },
  {
    id: 'tunnels-of-doom', label: 'Tunnels of Doom', menu: /\bTUNNELS OF DOOM\b/i,
    zips: ['Tunnels of Doom (1982)(Texas Instruments).zip'],
  },
];

/** The one with this id, or null for 'none' and anything else. */
export const diskCartridge = (id: string): DiskCartridge | null => DISK_CARTRIDGES.find(c => c.id === id) ?? null;

/** The console numbers its menu from 1, TI BASIC, and Libre99's keeps to that
 *  though it has none: a cartridge's own programs start at 2. */
const FIRST_CARTRIDGE_ENTRY = 2;

/** Which of them this cartridge GROM is, and the key that picks it from the
 *  console's menu. Null for any other cartridge. */
export function identifyDiskCartridge(grom: Uint8Array): { cartridge: DiskCartridge; key: string } | null {
  const names = tiMenu(grom);
  for (const cartridge of DISK_CARTRIDGES) {
    const entry = names.findIndex(name => cartridge.menu.test(name.trim()));
    if (entry >= 0) return { cartridge, key: String(FIRST_CARTRIDGE_ENTRY + entry) };
  }
  return null;
}

// Each inner zip is taken out of the large one by archive.org.
const SET = 'https://archive.org/download/Texas_Instruments_TI-99_4a_TOSEC_2012_04_23/Texas_Instruments_TI-99_4a_TOSEC_2012_04_23.zip/';

/** Where to have it from, and how to make sure that is what came. */
export function diskCartridgeRequest({ id, label, zips }: DiskCartridge): BootCartridgeRequest {
  return {
    label,
    sources: zips.map(zip => SET + encodeURIComponent(`Texas Instruments TI-99 4A [TOSEC]/Command Modules/${zip}`)),
    async unpack(downloads) {
      const chips = tiOnlyCartridge((await Promise.all(downloads.map(data => unzip(data, [''])))).flat());
      const cartridge = chips && parseTiDumps(chips);
      if (!cartridge || cartridge.note !== '' || identifyDiskCartridge(cartridge.grom)?.cartridge.id !== id) {
        throw new Error(`That is not ${label}`);
      }
      return packTiCartridge(cartridge);
    },
  };
}
