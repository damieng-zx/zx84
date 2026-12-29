/**
 * Amstrad NC100 and NC200 descriptor — pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no reactive
 * state).
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import type { Nc100Model } from './models.ts';
import { Nc100Machine } from './nc100-machine.ts';
import { ncBoard } from './board.ts';
import { CARD_EXTENSIONS, NC100_LCD_WIDTH, NC100_ROM_SIZE, NC200_ROM_SIZE } from './constants.ts';

const NC100_UI: MachineUiCapabilities = {
  hiddenPanes: [
    'tape-panel', 'microdrive-panel', 'mouse-panel', 'sysvar-panel',
    'font-panel', 'basic-panel', 'basic-vars-panel',
  ],
  memoryLayout: true,
  trace: true,
  // The LCD reads RAM continuously and has no raster effects to model.
  accuracy: false,
  builtinDisk: false,
  cardDrive: { label: 'Card:', extensions: CARD_EXTENSIONS, sizes: [16, 32, 64, 128, 256, 512, 1024].map(k => k * 1024) },
  joystick: false,
  fixedJoystick: false,
  mouseTypes: [],
  cartridge: false,
  systemRomLabel: 'System ROM',
  romPages: 0,
  beeper: true,
  psgControls: [],
  statusLeds: ['kbd', 'beep', 'text'],
  keyboardBus: 'matrix',
  typedCharacters: true,
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: false,
  bootDisk: false,
  library: false,
  memoryRegions: [{ value: 'rom-system', label: 'System ROM' }],
  charset: 'spectrum',
};

const NC200_UI: MachineUiCapabilities = {
  ...NC100_UI,
  builtinDisk: true,
  builtinDrives: 1,
  statusLeds: ['kbd', 'dsk', 'beep', 'text'],
  persistMedia: true,
};

export function nc100Descriptor(
  model: MachineModel,
  locale: MachineLocale = 'uk',
): MachineDescriptor {
  const height = ncBoard(model as Nc100Model).lcdLines;
  return {
    kind: 'nc100',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: NC100_LCD_WIDTH,
      height,
      pixelAspectX: 1,
      activeWidth: NC100_LCD_WIDTH,
      activeHeight: height,
      borderLeft: 0,
      borderTop: 0,
    },
    ui: model === 'nc200' ? NC200_UI : NC100_UI,
  };
}

/** Where the NC200's firmware keeps the name it answers a program asking which
 *  machine this is. */
const NC200_NAME_AT = 0x4010;

function isNc200Rom(rom: Uint8Array): boolean {
  return String.fromCharCode(...rom.subarray(NC200_NAME_AT, NC200_NAME_AT + 24)).includes('Amstrad NC200');
}

export const nc100Entry = {
  kind: 'nc100',
  models: ['nc100', 'nc200'] as const,
  descriptor: nc100Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Nc100Machine(model as Nc100Model, display);
  },
  /** The firmware is one image: 256K, or 512K for the NC200. */
  romSources(model: MachineModel) {
    return [model === 'nc200' ? 'amstrad/nc200.rom' : 'amstrad/nc100.rom'];
  },
  /** A 256K image is an NC100's ROM, and a 128K one repeats to fill the socket. A
   *  512K one may be an NC150's or another machine's, so the NC200's has to say so. */
  detectModelForRom(data: Uint8Array): MachineModel | null {
    if (data.length === NC200_ROM_SIZE) return isNc200Rom(data) ? 'nc200' : null;
    return data.length === NC100_ROM_SIZE || data.length === NC100_ROM_SIZE / 2 ? 'nc100' : null;
  },
} satisfies MachineEntry;
