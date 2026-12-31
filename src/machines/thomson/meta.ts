import type { MachineDescriptor, PeripheralInfo } from '@/machines/machine.ts';
import { blankThomsonDisk } from '@/media/floppy/thomson-disk.ts';
import {
  ACTIVE_LINES, ACTIVE_WIDTH, BORDER_LEFT, BORDER_TOP, PIXEL_ASPECT_X, SCREEN_HEIGHT, SCREEN_WIDTH,
} from './constants.ts';
import { THOMSON_PEN } from './light-pen.ts';

/** Whether the BASIC cartridge is in the TO7/70's slot when the user's is not. */
export const TO770_BASIC_SETTING = 'thomson-basic-cartridge';

export const GAME_EXTENSION_SETTING = 'thomson-game-extension';
export const RAM_EXTENSION_SETTING = 'thomson-ram-64k';
export const DISK_SETTING = 'thomson-disk';

/** DOS counts each side of a disk as a drive. */
export const DRIVE_LABELS = ['Drives 0 and 1', 'Drives 2 and 3'] as const;

const ADD_ONS: readonly PeripheralInfo[] = [
  {
    id: 'game', label: 'Joysticks and sound', category: 'sound', setting: GAME_EXTENSION_SETTING, fit: 'live',
    title: 'The games and music extension: two joysticks and a 6-bit sound converter (DAC). Many games are silent or have no joystick without it.',
  },
  {
    id: 'ram64k', label: '64K RAM', category: 'memory', setting: RAM_EXTENSION_SETTING, fit: 'live',
    title: 'The 64K RAM extension, as four banks of 16K. Changing it switches the machine off and on.',
  },
  {
    id: 'disk', label: 'Disk drives', category: 'storage', setting: DISK_SETTING, fit: 'live',
    title: 'The CD 90-640 disk controller and two double-sided drives. Changing it switches the machine off and on.',
  },
];

export const mo5Descriptor: MachineDescriptor = {
  kind: 'thomson',
  model: 'mo5',
  locale: 'fr',
  cpuFamily: 'm6809',
  screen: {
    width: SCREEN_WIDTH, height: SCREEN_HEIGHT, pixelAspectX: PIXEL_ASPECT_X,
    activeWidth: ACTIVE_WIDTH, activeHeight: ACTIVE_LINES,
    borderLeft: BORDER_LEFT, borderTop: BORDER_TOP,
  },
  ui: {
    hiddenPanes: ['microdrive-panel', 'mouse-panel', 'sysvar-panel', 'font-panel'],
    memoryLayout: true, memoryMappedIo: true,
    memoryRegions: [
      { value: 'video-colours', label: 'Video RAM: colours', ram: true },
      { value: 'video-pixels', label: 'Video RAM: pixels', ram: true },
      { value: 'rom', label: 'BASIC and monitor ROM' },
      { value: 'cartridge', label: 'Cartridge' },
      { value: 'disk-rom', label: 'Disk controller ROM' },
    ],
    trace: true, traceModes: ['full', 'portio'], accuracy: false,
    builtinDisk: true, builtinDrives: DRIVE_LABELS.length, builtinDriveLabels: DRIVE_LABELS, bootDisk: false,
    blankDisk: { label: 'Blank 320K (both sides formatted)', name: 'blank.fd', create: blankThomsonDisk },
    joystick: true, fixedJoystick: true, joystickFireButtons: 2, mouseTypes: [], lightSensorTypes: [THOMSON_PEN],
    requires: { joystick: GAME_EXTENSION_SETTING, builtinDisk: DISK_SETTING },
    peripherals: ADD_ONS,
    cartridge: true, systemRomLabel: 'MO5 BASIC and monitor (16K)', romPages: 0,
    beeper: true,
    soundDevices: [
      { id: 'beeper', label: 'Buzzer', volumeSetting: 'beeper-volume' },
      { id: 'dac', label: 'DAC', volumeSetting: 'dac-volume', enabledSetting: GAME_EXTENSION_SETTING, maxVolume: 200 },
    ],
    psgControls: [],
    statusLeds: ['kbd', 'ear', 'load', 'dsk', 'text', 'beep'], keyboardBus: 'matrix', typedCharacters: true,
    tapeSound: false, tapeExtensions: ['.k7', '.wav', '.zip'], fastRomLoading: true,
    // 'tape-tap' downloads what the machine has saved to tape, as a .k7.
    saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
    zipPolicy: 'media', persistMedia: true, library: false, charset: 'spectrum',
  },
};

export const to770Descriptor: MachineDescriptor = {
  ...mo5Descriptor,
  model: 'to770',
  ui: {
    ...mo5Descriptor.ui,
    memoryRegions: [
      ...mo5Descriptor.ui.memoryRegions.filter((region) => region.ram),
      { value: 'rom', label: 'Monitor ROM' },
      { value: 'cartridge', label: 'Cartridge' },
      { value: 'disk-rom', label: 'Disk controller ROM' },
    ],
    systemRomLabel: 'TO7/70 monitor (6K)',
    bootCartridge: true,
    peripherals: [...ADD_ONS, {
      id: 'basic', label: 'BASIC 1.0', category: 'expansion', setting: TO770_BASIC_SETTING, fit: 'rebuild',
      title: 'Put the Microsoft BASIC cartridge that came with the TO7/70 in its slot while no other cartridge is there. Without it the machine starts with an empty menu.',
    }],
  },
};
