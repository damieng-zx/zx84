/**
 * Atari 2600 descriptor: metadata and the machine factory. Imported by the
 * registry, so it stays free of the UI.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { Atari2600Machine } from './atari2600-machine.ts';
import { PICTURE_WIDTH, TV_TIMING, type TvTiming } from './constants.ts';
import type { Atari2600Model } from './models.ts';

const UI: MachineUiCapabilities = {
  // A console: no keyboard, BASIC, system variables, font, text, tape or disk.
  hiddenPanes: [
    'microdrive-panel', 'sysvar-panel', 'font-panel',
    'basic-panel', 'basic-vars-panel', 'text-panel', 'tape-panel',
    'drive-panel',
  ],
  memoryLayout: true,
  trace: true,
  traceModes: ['full', 'portio'],
  accuracy: false,
  frameBlendHint: 'games that draw their objects on alternate frames',
  builtinDisk: false,
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 1,
  mouseTypes: [{ id: 'paddles', label: 'Paddles' }],
  cartridge: true,
  // No system ROM: the cartridge is all there is to boot from.
  systemRomLabel: 'Cartridge',
  systemRomSlot: false,
  bootCartridge: true,
  romPages: 0,
  beeper: false,
  soundChip: 'TIA',
  psgControls: [],
  statusLeds: ['chip'],
  keyboardBus: 'matrix',
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [],
  charset: 'spectrum',
  memoryMappedIo: true,
};

/** A model is bought for a TV standard; the live machine passes the one it is. */
export function atari2600Descriptor(model: MachineModel, timing: TvTiming = TV_TIMING.ntsc): MachineDescriptor {
  return {
    kind: 'atari2600',
    model,
    locale: timing.standard === 'pal' ? 'uk' : 'us',
    cpuFamily: 'm6502',
    screen: {
      width: PICTURE_WIDTH,
      height: timing.height,
      pixelAspectX: timing.pixelAspect,
      activeWidth: PICTURE_WIDTH,
      activeHeight: timing.height,
      borderLeft: 0,
      borderTop: 0,
    },
    ui: UI,
  };
}

export const atari2600Entry = {
  kind: 'atari2600',
  models: ['atari2600'] as const,
  descriptor: (model: MachineModel) => atari2600Descriptor(model),
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Atari2600Machine(model as Atari2600Model, display);
  },
  romSources() { return []; },
} satisfies MachineEntry;
