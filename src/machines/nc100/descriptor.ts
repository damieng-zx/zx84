/**
 * Amstrad NC100, NC150 and NC200 descriptor — pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no reactive
 * state).
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { ncLanguage, type Nc100Model } from './models.ts';
import { Nc100Machine } from './nc100-machine.ts';
import { ncBoard } from './board.ts';
import { ENGLISH_NC150_SOURCES } from './english-nc150.ts';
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
  const language = ncLanguage(model as Nc100Model, locale);
  return {
    kind: 'nc100',
    model,
    // Only the NC150 has others than English.
    locale: language === 'en' ? 'uk' : language,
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

/** Where the 512K firmwares keep the name they answer a program asking which
 *  machine this is: at 400Ch on the NC150, 4012h on the NC200. */
const NAME_FROM = 0x4000, NAME_TO = 0x4030;

function modelNamedIn(rom: Uint8Array): Nc100Model | null {
  const text = String.fromCharCode(...rom.subarray(NAME_FROM, NAME_TO));
  return (['nc150', 'nc200'] as const).find(model => text.includes(ncBoard(model).name)) ?? null;
}

export const nc100Entry = {
  kind: 'nc100',
  models: ['nc100', 'nc150', 'nc200'] as const,
  descriptor: nc100Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null, locale?: MachineLocale) {
    return new Nc100Machine(model as Nc100Model, display, ncLanguage(model as Nc100Model, locale));
  },
  /** The firmware is one image: 256K, or 512K for the NC150 and NC200. The English
   *  NC150's is made from two. */
  romSources(model: MachineModel, locale?: MachineLocale) {
    if (model === 'nc150') {
      const language = ncLanguage(model, locale);
      return language === 'en' ? [...ENGLISH_NC150_SOURCES] : [`amstrad/nc150-${language}.rom`];
    }
    return [model === 'nc200' ? 'amstrad/nc200.rom' : 'amstrad/nc100.rom'];
  },
  /** A 256K image is an NC100's ROM, and a 128K one repeats to fill the socket. A
   *  512K one may be another machine's, so the NC150's or NC200's has to say so. */
  detectModelForRom(data: Uint8Array): MachineModel | null {
    if (data.length === NC200_ROM_SIZE) return modelNamedIn(data);
    return data.length === NC100_ROM_SIZE || data.length === NC100_ROM_SIZE / 2 ? 'nc100' : null;
  },
} satisfies MachineEntry;
