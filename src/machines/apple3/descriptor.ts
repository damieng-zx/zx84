/** Apple III family descriptor: metadata and the factory. Headless-safe. */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { APPLE3_MAX_DRIVES } from './apple3-disk.ts';
import { Apple3Machine } from './apple3-machine.ts';
import { APPLE3_ROM_SOURCE, type Apple3Model } from './models.ts';
import {
  APPLE3_ACTIVE_HEIGHT, APPLE3_ACTIVE_WIDTH, APPLE3_BORDER_LEFT, APPLE3_BORDER_TOP,
  APPLE3_PIXEL_ASPECT_X, APPLE3_SCREEN_HEIGHT, APPLE3_SCREEN_WIDTH,
} from './constants.ts';

const APPLE3_UI: MachineUiCapabilities = {
  hiddenPanes: [
    'microdrive-panel', 'sysvar-panel', 'tape-panel',
    'font-panel', 'banks-panel', 'basic-panel', 'basic-vars-panel',
  ],
  memoryLayout: false,
  trace: true,
  traceModes: ['full', 'portio'],
  colorMapChoice: {
    setting: 'apple3-video',
    options: [
      { value: 'color', label: 'RGB color' },
      { value: 'grey', label: 'Black and white' },
    ],
  },
  accuracy: false,
  builtinDisk: true,
  builtinDrives: APPLE3_MAX_DRIVES,
  builtinDriveLabels: ['.D1', '.D2', '.D3', '.D4'],
  joystick: true,
  fixedJoystick: true,
  mouseTypes: [],
  cartridge: false,
  systemRomLabel: 'Boot ROM',
  romPages: 0,
  beeper: true,
  soundDevices: [
    { id: 'beeper', label: 'Speaker', volumeSetting: 'beeper-volume' },
    { id: 'dac', label: 'DAC', volumeSetting: 'dac-volume', maxVolume: 200 },
  ],
  peripherals: [],
  psgControls: [],
  statusLeds: ['kbd', 'dsk', 'beep', 'text'],
  keyboardBus: 'matrix',
  typedCharacters: true,
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [],
  charset: 'apple2',
  memoryMappedIo: true,
};

export function apple3Descriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  return {
    kind: 'apple3',
    model,
    locale,
    cpuFamily: 'm6502',
    screen: {
      width: APPLE3_SCREEN_WIDTH,
      height: APPLE3_SCREEN_HEIGHT,
      pixelAspectX: APPLE3_PIXEL_ASPECT_X,
      activeWidth: APPLE3_ACTIVE_WIDTH,
      activeHeight: APPLE3_ACTIVE_HEIGHT,
      borderLeft: APPLE3_BORDER_LEFT,
      borderTop: APPLE3_BORDER_TOP,
    },
    ui: APPLE3_UI,
  };
}

export const apple3Entry = {
  kind: 'apple3',
  models: ['apple3', 'apple3-plus'] as const,
  descriptor: apple3Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Apple3Machine(model as Apple3Model, display);
  },
  romSources() { return [APPLE3_ROM_SOURCE]; },
} satisfies MachineEntry;
