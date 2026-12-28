/**
 * What the shell is told about the BBC Micro and the Electron alike. Each
 * machine's descriptor spreads this and adds its own ROMs, sound, lights, save
 * menu and add-ons.
 */

import type { MachineUiCapabilities } from '@/machines/machine.ts';
import { ACORN_TAPE_EXTENSIONS } from '@/machines/shared/acorn-tape-service.ts';

export const ACORN_UI = {
  // No microdrive or mouse, and nothing to show in the Spectrum-style
  // sysvar/font/banks panes.
  hiddenPanes: [
    'microdrive-panel', 'mouse-panel',
    'sysvar-panel', 'font-panel', 'banks-panel',
  ],
  memoryLayout: false,
  trace: true,
  traceModes: ['full', 'portio'],
  // The same eight colours on both: one PAL / Measured choice for the two.
  colorMapChoice: {
    setting: 'bbc-color-map',
    options: [
      { value: 'pal', label: 'PAL' },
      { value: 'measured', label: 'Measured' },
    ],
  },
  accuracy: 'raster',
  // The disc interface was an upgrade on both; each descriptor's `requires`
  // says which setting fits it.
  builtinDisk: true,
  builtinDrives: 2,
  // The analogue port: two proportional sticks, one fire button each.
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 1,
  mouseTypes: [],
  romPages: 0,
  keyboardBus: 'matrix',
  tape: 'deck',
  tapeSound: false,
  tapeExtensions: ACORN_TAPE_EXTENSIONS,
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [],
  charset: 'bbc',
  memoryMappedIo: true,
} as const satisfies Partial<MachineUiCapabilities>;
