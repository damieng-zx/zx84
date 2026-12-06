/**
 * Apple II family descriptor — pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no reactive
 * state).
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities, SoundDeviceInfo,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { apple2ModelInfo, type Apple2Model } from './models.ts';
import { Apple2Machine } from './apple2-machine.ts';
import { APPLE2_MOUSE_PADDLES } from './services/input.ts';
import { apple2AddOns } from './add-ons.ts';
import {
  APPLE2_ACTIVE_HEIGHT, APPLE2_ACTIVE_WIDTH, APPLE2_BORDER_LEFT, APPLE2_BORDER_TOP,
  APPLE2_PIXEL_ASPECT_X, APPLE2_SCREEN_HEIGHT, APPLE2_SCREEN_WIDTH,
} from './constants.ts';

const APPLE2_UI: MachineUiCapabilities = {
  hiddenPanes: [
    'microdrive-panel', 'sysvar-panel',
    'font-panel', 'banks-panel', 'basic-panel', 'basic-vars-panel',
  ],
  memoryLayout: false,
  trace: true,
  traceModes: ['full', 'portio'],
  colorMapChoice: {
    setting: 'apple2-video',
    options: [
      { value: 'mono', label: 'Mono' },
      { value: 'ntsc', label: 'Composite NTSC' },
      { value: 'pal', label: 'Composite PAL' },
    ],
  },
  accuracy: 'raster',
  builtinDisk: true,
  builtinDrives: 2,
  joystick: true,
  fixedJoystick: true,
  // The host mouse can drive a pair of paddles (Mouse pane; pointer captured).
  mouseTypes: [{ id: APPLE2_MOUSE_PADDLES, label: 'Mouse as paddles' }],
  cartridge: false,
  systemRomLabel: 'System ROM',
  romPages: 0,
  beeper: true,
  psgControls: [],
  statusLeds: ['kbd', 'dsk', 'beep', 'text'],
  keyboardBus: 'matrix',
  // The encoder resolves SHIFT itself, so the MCP's `type` sends the character
  // it wants and the machine's keyboard maps it to the byte the encoder emits.
  typedCharacters: true,
  tape: 'deck',
  tapeSound: false,
  tapeExtensions: ['.wav'],
  // 'tape-tap' downloads what the machine has written to its cassette output (.wav).
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [],
  charset: 'apple2',
  memoryMappedIo: true,
};

const SPEAKER: SoundDeviceInfo = { id: 'beeper', label: 'Speaker', volumeSetting: 'beeper-volume' };
const APPLE2_SPEAKER_ONLY: readonly SoundDeviceInfo[] = [SPEAKER];
const APPLE2_SOUND_DEVICES: readonly SoundDeviceInfo[] = [
  SPEAKER,
  { id: 'psg', label: 'Mockingboard', volumeSetting: 'psg-volume', enabledSetting: 'apple2-mockingboard' },
];

export function apple2Descriptor(
  model: MachineModel,
  locale: MachineLocale = 'uk',
): MachineDescriptor {
  return {
    kind: 'apple2',
    model,
    locale,
    cpuFamily: 'm6502',
    screen: {
      width: APPLE2_SCREEN_WIDTH,
      height: APPLE2_SCREEN_HEIGHT,
      pixelAspectX: APPLE2_PIXEL_ASPECT_X,
      activeWidth: APPLE2_ACTIVE_WIDTH,
      activeHeight: APPLE2_ACTIVE_HEIGHT,
      borderLeft: APPLE2_BORDER_LEFT,
      borderTop: APPLE2_BORDER_TOP,
    },
    ui: {
      ...APPLE2_UI,
      systemRomLabel: apple2ModelInfo(model).romLabel,
      peripherals: apple2AddOns(model),
      // The //c has no slots, so no Mockingboard to weigh against the speaker.
      soundDevices: apple2ModelInfo(model).iic ? APPLE2_SPEAKER_ONLY : APPLE2_SOUND_DEVICES,
      // Disk II lived on a plug-in controller card, a Hardware-pane switch —
      // except on the //c, which has the drive controller built in.
      ...(apple2ModelInfo(model).iic ? {} : { requires: { builtinDisk: 'apple2-disk2' } }),
    },
  };
}

export const apple2Entry = {
  kind: 'apple2',
  models: ['apple2', 'apple2-plus', 'apple2e', 'apple2e-enhanced', 'apple2c'] as const,
  descriptor: apple2Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Apple2Machine(model as Apple2Model, display);
  },
  romSources(model: MachineModel) {
    return [apple2ModelInfo(model).romSource];
  },
} satisfies MachineEntry;
