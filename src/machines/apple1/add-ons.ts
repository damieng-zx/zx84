/**
 * The Apple I's add-ons, as the Peripherals pane lists them: the 4K RAM card
 * Apple BASIC loads into, and the Apple Cassette Interface. Pure data; RAM and
 * the ACI's ROM are fitted at build time, so each change rebuilds the machine.
 * The RAM on the board itself stays in the Hardware pane.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const APPLE1_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'aci', label: 'Cassette Interface (ACI)', category: 'storage', setting: 'apple1-aci', fit: 'rebuild',
    title: 'Fit the Apple Cassette Interface: a tape port (load .wav recordings) and its ROM at $C100',
  },
  {
    id: 'basic-ram', label: 'BASIC RAM card (4K at $E000)', category: 'memory', setting: 'apple1-basic-ram', fit: 'rebuild',
    title: 'Fit a 4K RAM card at $E000-$EFFF, where Apple BASIC is loaded from tape',
  },
];
