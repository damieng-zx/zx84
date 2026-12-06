/**
 * The CPC's add-ons, as the Peripherals pane lists them: the DDI-1 disk
 * interface (464), ParaDOS, a Dk'tronics-style RAM expansion and the Multiface
 * Two. Pure data, read through the descriptor; the Multiface's live fit and
 * its STOP button are in `ui/add-ons.tsx`. The board's own links and CRTC stay
 * in the Hardware pane.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { cpcHasDisk, type CpcModel } from './models.ts';
import { CPC_RAM_EXPANSIONS, cpcTakesClassicOptions, cpcTakesDdi1 } from './options.ts';

export function cpcAddOns(model: MachineModel): PeripheralInfo[] {
  const m = model as CpcModel;
  const list: PeripheralInfo[] = [];
  if (cpcTakesDdi1(m)) {
    list.push({
      id: 'ddi1', label: 'DDI-1 disk interface', category: 'storage', setting: 'cpc-ddi1', fit: 'rebuild',
      title: 'Fit the DDI-1 disk interface: a uPD765A with drives A: and B:, and AMSDOS in ROM 7',
    });
  }
  if (cpcHasDisk(m) || cpcTakesDdi1(m)) {
    list.push({
      id: 'parados', label: 'ParaDOS', category: 'storage', setting: 'cpc-parados', fit: 'rebuild',
      title: 'Use ParaDOS instead of AMSDOS in ROM 7',
      // On a 464 it replaces the DDI-1's AMSDOS, so it needs the DDI-1.
      needs: cpcHasDisk(m) ? undefined : 'cpc-ddi1',
      romFailId: 'parados',
    });
  }
  if (cpcTakesClassicOptions(m)) {
    list.push({
      id: 'ram', label: 'RAM expansion', category: 'memory', setting: 'cpc-ram-expansion', fit: 'rebuild',
      title: "A Dk'tronics-compatible RAM expansion, banked in 64K blocks by the Gate Array "
        + 'RAM command. On a 6128 its first 64K is hidden by the internal RAM (320K / 576K in all).',
      choices: CPC_RAM_EXPANSIONS.map(kb => kb === 0
        ? { value: 'none', label: 'None' }
        : { value: `${kb}k`, label: `${kb}K` }),
    });
  }
  list.push({
    id: 'multiface', label: 'Multiface Two', category: 'utility', setting: 'multiface', fit: 'live',
    title: 'Romantic Robot Multiface Two freeze/toolkit cartridge: the red STOP button stops the program',
    romFailId: 'multiface',
  });
  return list;
}
