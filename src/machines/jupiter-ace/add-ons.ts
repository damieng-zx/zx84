/**
 * The Jupiter Ace's add-ons, as the Peripherals pane lists them: Jupiter
 * Cantab's official RAM packs. Pure data; the FORTH ROM probes whatever is
 * fitted at boot and sets RAMTOP itself, so a change only rebuilds the machine.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const ACE_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'ram', label: 'RAM pack', category: 'memory', setting: 'ace-ram-pack', fit: 'rebuild',
    title: 'Official Jupiter Cantab RAM pack fitted behind the onboard 3K. '
      + 'The FORTH ROM probes the pack at boot and sets RAMTOP itself.',
    choices: [
      { value: 'none', label: 'None (stock 3K)', title: 'No RAM pack — 3KB total (1K main + 1K video + 1K char)' },
      { value: '16k', label: '16K (19K total)', title: 'Official 16K RAM pack: 0x4000-0x7FFF, 19K total' },
      { value: '48k', label: '48K (51K total)', title: 'Official 48K RAM pack: 0x4000-0xFFFF, 51K total' },
    ],
  },
];
