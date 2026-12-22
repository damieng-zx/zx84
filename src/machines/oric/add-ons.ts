/**
 * The Oric's add-ons, as the Peripherals pane lists them: the Microdisc. Pure
 * data; fitting it changes the memory map (its boot EPROM takes $E000) and the
 * drives, so the machine rebuilds.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const ORIC_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'microdisc', label: 'Microdisc', category: 'storage', setting: 'oric-microdisc', fit: 'rebuild',
    title: 'Microdisc: a Western Digital WD1793 floppy controller with its own 8 KB boot EPROM, '
      + 'which maps 8 KB of ROM at $E000 and lets the overlay RAM at $C000 replace the BASIC ROM. '
      + 'That is what a Sedoric disk boots through.',
  },
];
