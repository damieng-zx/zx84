/**
 * What the shell is told about every Commodore 8-bit alike: the debugger, up to
 * four drives, the Datasette and what can be saved. Each machine's descriptor
 * spreads this and adds its own colours, ports, sound chip, ROMs and add-ons.
 */

import type { MachineUiCapabilities } from '@/machines/machine.ts';

/** The serial drives, in the order the Drives pane lists them. */
export const CBM_DRIVE_CHOICES = [
  { value: '1541', label: '1541', title: '5.25" GCR disks: .d64, .g64' },
  { value: '1541-II', label: '1541-II', title: 'The later 1541, with a corrected DOS ROM: .d64, .g64' },
  { value: '1571', label: '1571', title: '5.25" double-sided GCR disks: .d71, and the 1541\'s .d64, .g64' },
  { value: '1581', label: '1581', title: '3.5" 800K disks: .d81' },
] as const;

export const CBM_UI = {
  hiddenPanes: ['microdrive-panel', 'sysvar-panel', 'font-panel'],
  memoryLayout: true,
  trace: true,
  traceModes: ['full', 'portio'],
  accuracy: false,
  // Up to four drives, devices 8 to 11: the Hardware pane plugs the drives in or
  // out, and the Drives pane's "..." menu adds and removes them and picks each
  // one's model.
  builtinDisk: true,
  builtinDrives: 4,
  builtinDriveLabels: ['Drive 8', 'Drive 9', 'Drive 10', 'Drive 11'],
  driveModels: CBM_DRIVE_CHOICES,
  defaultDriveModels: ['1541'],
  joystick: true,
  fixedJoystick: false,
  joystickFireButtons: 1,
  cartridge: true,
  // A cartridge mounted from a file is kept across a reload (the slot has no
  // hidden default cartridge: there is no `bootCartridgeSource`).
  bootCartridge: true,
  romPages: 0,
  beeper: false,
  psgControls: [],
  statusLeds: ['kbd', 'load', 'dsk', 'chip', 'text'],
  keyboardBus: 'matrix',
  tape: 'deck',
  tapeSound: true,
  tapeExtensions: ['.tap', '.t64', '.prg', '.zip'],
  // 'tape-tap' downloads what the KERNAL has SAVEd to tape, as the machine's own .tap.
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: false,
  bootDisk: false,
  library: false,
  charset: 'spectrum',
  memoryMappedIo: true,
} as const satisfies Partial<MachineUiCapabilities>;
