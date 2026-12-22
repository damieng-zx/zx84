/**
 * The Electron's add-ons, as the Peripherals pane lists them: the Plus 1 and
 * Plus 3 expansions, and the DFS ROM that can replace the Plus 3's ADFS. Pure
 * data; each loads a ROM at build time, so each change rebuilds the machine.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const ELECTRON_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'plus3', label: 'Plus 3 (disc drives)', category: 'storage', setting: 'electron-plus3', fit: 'rebuild',
    title: 'Acorn Plus 3: a WD1770 disc interface with the ADFS ROM and two drives '
      + '(.adf, .adl, .ads, .adm discs; SHIFT+BREAK boots drive 0).',
  },
  {
    id: 'dfs', label: 'DFS instead of ADFS (.ssd/.dsd)', category: 'storage', setting: 'electron-dfs', fit: 'rebuild',
    title: 'Swap the ADFS ROM on the Plus 3 for the ACP 1770 DFS, so the drives read Acorn DFS '
      + 'discs (.ssd, .dsd) instead of ADFS ones; SHIFT+BREAK boots drive 0. This DFS keeps its '
      + 'workspace in main RAM (&0E00-&18FF, PAGE &1900), as on a real Plus 3, so discs made for '
      + 'the Slogger Pegasus 400 (private workspace RAM, PAGE &E00) that load files over that '
      + 'range and then use the disc again can fail.',
    needs: 'electron-plus3',
  },
  {
    id: 'plus1', label: 'Plus 1 (cartridges)', category: 'expansion', setting: 'electron-plus1', fit: 'rebuild',
    title: 'Acorn Plus 1: two ROM cartridge slots (load a .rom from the ROM pane; '
      + 'SHIFT+BREAK runs it), the printer port and the analogue joystick ports.',
  },
];
