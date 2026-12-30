/**
 * Sharp MZ-80 registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { isMz80Model, type Mz80Model } from './models.ts';
import { Mz80Machine } from './mz80-machine.ts';
import { mz80Variant } from './variants.ts';
import {
  MZ80_ACTIVE_HEIGHT, MZ80_ACTIVE_WIDTH, MZ80_BORDER_LEFT, MZ80_BORDER_TOP, MZ80_CHARGEN_SIZE,
  MZ80_PIXEL_ASPECT_X, MZ80_ROM_SIZE, MZ80_SCREEN_HEIGHT, MZ80_SCREEN_WIDTH,
} from './constants.ts';

const MZ80_UI: MachineUiCapabilities = {
  // The BASIC listing comes with a later phase.
  hiddenPanes: [
    'microdrive-panel', 'joystick-panel', 'mouse-panel',
    'font-panel', 'sysvar-panel', 'basic-panel', 'basic-vars-panel',
  ],
  memoryLayout: true,
  trace: true,
  // Every line is drawn as the beam leaves it; there is no coarser step.
  accuracy: false,
  builtinDisk: false,
  joystick: false,
  fixedJoystick: false,
  mouseTypes: [],
  cartridge: false,
  systemRomLabel: 'Monitor ROM',
  romPages: 0,
  beeper: true,
  psgControls: [],
  statusLeds: ['kbd', 'ear', 'load', 'beep', 'text'],
  keyboardBus: 'ppi',
  // Symbols are routed by the character typed (keyboard.ts).
  typedCharacters: true,
  tape: 'deck',
  tapeSound: false,
  tapeExtensions: ['.mzf', '.m12', '.mzt', '.wav', '.zip'],
  // 'tape-tap' downloads what the machine wrote to its cassette, as an .mzf.
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: false,
  bootDisk: false,
  library: false,
  memoryRegions: [
    { value: 'rom0', label: 'Monitor ROM' },
    { value: 'ram', label: 'RAM' },
    { value: 'vram', label: 'Video RAM' },
  ],
  charset: 'spectrum',
  memoryMappedIo: true,
};

/** Descriptor for the MZ-80 — shared by the registry entry and the machine
 *  instance's own `descriptor` getter. */
export function mz80Descriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  const v = mz80Variant(isMz80Model(model) ? model : 'mz80k');
  return {
    kind: 'mz80',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: MZ80_SCREEN_WIDTH, height: MZ80_SCREEN_HEIGHT, pixelAspectX: MZ80_PIXEL_ASPECT_X,
      activeWidth: MZ80_ACTIVE_WIDTH, activeHeight: MZ80_ACTIVE_HEIGHT,
      borderLeft: MZ80_BORDER_LEFT, borderTop: MZ80_BORDER_TOP,
    },
    ui: { ...MZ80_UI, systemRomLabel: v.systemRomLabel },
  };
}

export const mz80Entry = {
  kind: 'mz80',
  models: ['mz80k'] as const,
  descriptor: mz80Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Mz80Machine(model as Mz80Model, display);
  },
  /** The monitor ROM, then the character generator appended after it. */
  romSources(model: MachineModel) {
    return mz80Variant(isMz80Model(model) ? model : 'mz80k').romSources;
  },
  /** The monitor is 4K, 6K with its character generator. Only while an MZ-80
   *  is active: neither size says whose ROM it is. */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    if (!isMz80Model(current)) return null;
    return data.length === MZ80_ROM_SIZE || data.length === MZ80_ROM_SIZE + MZ80_CHARGEN_SIZE ? current : null;
  },
} satisfies MachineEntry;
