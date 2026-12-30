/**
 * Vectrex descriptor — pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no reactive
 * state).
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { vectrexModelInfo, type VectrexModel } from './models.ts';
import { VECTREX_LIGHT_PENS } from './light-pen.ts';
import { VectrexMachine } from './vectrex-machine.ts';
import { VECTREX_ROM_SIZE, VECTREX_SCREEN_HEIGHT, VECTREX_SCREEN_WIDTH } from './constants.ts';

const VECTREX_UI: MachineUiCapabilities = {
  // A console with no keyboard, BASIC, system variables, font or text screen.
  hiddenPanes: [
    'microdrive-panel', 'mouse-panel', 'sysvar-panel', 'font-panel', 'banks-panel',
    'basic-panel', 'basic-vars-panel', 'keyboard-panel', 'text-panel', 'tape-panel',
    'drive-panel',
  ],
  memoryLayout: false,
  trace: true,
  traceModes: ['full', 'portio'],
  accuracy: false,
  builtinDisk: false,
  // Two fixed controller ports, each an analogue stick and four buttons. Fire
  // (Space, a gamepad's first fire) is button 4, the one most games shoot
  // with; fire 2-4 are buttons 3, 2 and 1. A/S/D/F are controller 1's 1-4.
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 4,
  joystickButtonLabels: ['B4', 'B3', 'B2', 'B1'],
  mouseTypes: [],
  lightSensorTypes: VECTREX_LIGHT_PENS,
  cartridge: true,
  systemRomLabel: 'System ROM',
  romPages: 0,
  beeper: false,
  // A mono speaker: the AY's stereo layout does not apply, its filter does.
  psgControls: ['filter'],
  soundChip: 'AY-3-8912',
  // The AY and the DAC (through mux channel 3) each get a volume; the DAC is
  // the louder source on the real board and may be pushed past unity.
  soundDevices: [
    { id: 'psg', label: 'AY-3-8912', volumeSetting: 'psg-volume' },
    { id: 'dac', label: 'DAC', volumeSetting: 'dac-volume', maxVolume: 200 },
  ],
  statusLeds: ['chip'],
  keyboardBus: 'matrix',
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: true,
  memoryRegions: [],
  charset: 'spectrum',
  memoryMappedIo: true,
};

export function vectrexDescriptor(
  model: MachineModel,
  locale: MachineLocale = 'uk',
): MachineDescriptor {
  return {
    kind: 'vectrex',
    model,
    locale,
    cpuFamily: 'm6809',
    screen: {
      width: VECTREX_SCREEN_WIDTH,
      height: VECTREX_SCREEN_HEIGHT,
      pixelAspectX: 1,
      activeWidth: VECTREX_SCREEN_WIDTH,
      activeHeight: VECTREX_SCREEN_HEIGHT,
      borderLeft: 0,
      borderTop: 0,
    },
    ui: { ...VECTREX_UI, systemRomLabel: vectrexModelInfo(model).romLabel },
  };
}

export const vectrexEntry = {
  kind: 'vectrex',
  models: ['vectrex'] as const,
  descriptor: vectrexDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new VectrexMachine(model as VectrexModel, display);
  },
  romSources(model: MachineModel) {
    return [...vectrexModelInfo(model).romSources];
  },
  /** The 8K system ROM: Mine Storm's "g GCE" cart header at the start and
   *  the executive's reset vector ($F000) at the end. Size alone would claim
   *  other machines' 8K ROMs. */
  detectModelForRom(data: Uint8Array): MachineModel | null {
    if (data.length !== VECTREX_ROM_SIZE) return null;
    const header = data[0] === 0x67 && data[1] === 0x20 && data[2] === 0x47 && data[3] === 0x43 && data[4] === 0x45;
    return header && data[0x1FFE] === 0xF0 && data[0x1FFF] === 0x00 ? 'vectrex' : null;
  },
} satisfies MachineEntry;
