/**
 * Amstrad NC100 descriptor — pure metadata plus the machine factory.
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
import { NC100_LCD_HEIGHT, NC100_LCD_WIDTH, NC100_ROM_SIZE } from './constants.ts';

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
  joystick: false,
  fixedJoystick: false,
  mouseTypes: [],
  cartridge: false,
  systemRomLabel: 'System ROM',
  romPages: 0,
  beeper: true,
  psgControls: [],
  statusLeds: ['kbd', 'beep'],
  keyboardBus: 'matrix',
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

export function nc100Descriptor(
  model: MachineModel,
  locale: MachineLocale = 'uk',
): MachineDescriptor {
  return {
    kind: 'nc100',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: NC100_LCD_WIDTH,
      height: NC100_LCD_HEIGHT,
      pixelAspectX: 1,
      activeWidth: NC100_LCD_WIDTH,
      activeHeight: NC100_LCD_HEIGHT,
      borderLeft: 0,
      borderTop: 0,
    },
    ui: NC100_UI,
  };
}

export const nc100Entry = {
  kind: 'nc100',
  models: ['nc100'] as const,
  descriptor: nc100Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Nc100Machine(model as Nc100Model, display);
  },
  /** The firmware is one 256K image. Not yet hosted: until it is, the ROM pane
   *  or a dropped file supplies it. */
  romSources() {
    return ['amstrad/nc100.rom'];
  },
  /** A 256K image is an NC100's ROM; a 128K one (the NC150's) repeats to fill the socket. */
  detectModelForRom(data: Uint8Array): MachineModel | null {
    return data.length === NC100_ROM_SIZE || data.length === NC100_ROM_SIZE / 2 ? 'nc100' : null;
  },
} satisfies MachineEntry;
