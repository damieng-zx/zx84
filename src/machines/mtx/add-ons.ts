/**
 * The MTX's add-ons, as the Peripherals pane lists them: the FDX/SDX floppy
 * subsystem and its 80-column display, the 512K RAM expansion, and the CP/M
 * set-up that needs them. Pure data; the fitting code (and CP/M holding the
 * floppy and 80 columns on) is in `ui/add-ons.tsx`.
 */

import type { PeripheralInfo } from '@/machines/machine.ts';

export const MTX_ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'floppy', label: 'Floppy (FDX)', category: 'storage', setting: 'mtx-floppy', fit: 'live',
    title: 'Fit the FDX/SDX floppy subsystem — drives B:/C: and the FDX Disk BASIC ROM (CP/M requires it)',
  },
  {
    id: 'cpm', label: 'CP/M', category: 'storage', setting: 'mtx-cpm', fit: 'live',
    title: 'Configure an MTX512 or RS128 with the FDX floppy and 80-column display for CP/M',
  },
  {
    id: 'ram512k', label: '512KB RAM', category: 'memory', setting: 'mtx-512k-ram', fit: 'live',
    title: 'Fit the 512 KiB SDX/FDX RAM expansion',
  },
  {
    id: 'col80', label: '80-columns', category: 'video', setting: 'mtx-80-column', fit: 'live',
    title: 'Fit the FDX 6845-based 80×24 colour display and show its monitor',
  },
];
