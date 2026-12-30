/**
 * The Display pane's choice of colours for the machines that share the
 * `msx-color-map` setting: the MSX, the MTX and the TI-99/4A, which have the
 * same video chip.
 * The colours are `MSX_PALETTES`, in `cores/tms9918a.ts`.
 */

import type { DisplayChoice } from '@/machines/machine.ts';

export const MSX_COLOR_MAP_CHOICE: DisplayChoice = {
  setting: 'msx-color-map',
  options: [
    { value: 'pal', label: 'PAL' },
    { value: 'ntsc', label: 'NTSC' },
    { value: 'damieng', label: 'DamienG', title: 'Bold colours and warm yellows, on true black' },
    { value: 'magazine', label: 'Magazine', title: 'Muted and dusky, softened towards purple' },
  ],
};
