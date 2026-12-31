/**
 * Einstein registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { isEinsteinModel, type EinsteinModel } from './models.ts';
import {
  EINSTEIN_SCREEN_WIDTH, EINSTEIN_SCREEN_HEIGHT, EINSTEIN_BORDER_LEFT, EINSTEIN_BORDER_TOP,
  EINSTEIN_256_SCREEN_WIDTH, EINSTEIN_256_SCREEN_HEIGHT,
  EINSTEIN_256_BORDER_LEFT, EINSTEIN_256_BORDER_TOP,
} from './constants.ts';

const EINSTEIN_UI: MachineUiCapabilities = {
  // The Einstein is disk-only: it has no cassette transport (the deck is inert,
  // no tape service, no tape port I/O — see services/index.ts + frame-probe.ts),
  // so the tape pane is hidden and no tape media is advertised. It has no
  // system-variables view either.
  hiddenPanes: ['tape-panel', 'sysvar-panel'],
  memoryLayout: true,
  trace: true,
  colorMapChoice: {
    setting: 'einstein-color-map',
    options: [
      { value: 'mame', label: 'MAME' },
      { value: 'accurate', label: 'Accurate' },
      { value: 'naive', label: 'Naive' },
      { value: 'damieng', label: 'DamienG', title: 'Bold colours and warm yellows, on true black' },
      { value: 'magazine', label: 'Magazine', title: 'Muted and dusky, softened towards purple' },
    ],
  },
  accuracy: false,
  builtinDisk: true,
  builtinDrives: 2,
  // Two joystick ports: analogue through the ADC0844 on the TC-01, digital
  // on the 256; one fire button each.
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 1,
  mouseTypes: [],
  cartridge: false,
  systemRomLabel: 'ROM',
  romPages: 0,
  beeper: false,
  psgControls: ['stereo', 'filter'],
  soundChip: 'AY-3-8910',
  statusLeds: ['kbd', 'chip', 'dsk', 'text'],
  keyboardBus: 'ula',
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'screen-scr', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: false,
  bootDisk: true,
  library: true,
  memoryRegions: [{ value: 'rom0', label: 'ROM 0' }],
  charset: 'spectrum',
};

/** Only the TC-01 has the user I/O socket the speech synthesiser plugs into. */
const TC01_UI: MachineUiCapabilities = {
  ...EINSTEIN_UI,
  soundDevices: [
    { id: 'psg', label: 'AY-3-8910', volumeSetting: 'beeper-volume' },
    { id: 'speech', label: 'Speech', volumeSetting: 'einstein-speech-volume', enabledSetting: 'einstein-speech', maxVolume: 200 },
  ],
  peripherals: [
    {
      id: 'speech', label: 'Speech synthesiser', category: 'sound', setting: 'einstein-speech', fit: 'live', romFailId: 'einstein-speech',
      title: 'The J&K speech synthesiser, an SP0256-AL2 in a box on the user I/O socket. Programs written for it speak through it.',
    },
  ],
};

/** Descriptor for the Einstein — shared by the registry entry and the machine
 *  instance's own `descriptor` getter. Screen geometry is per-model: the
 *  TC-01's TMS9929A drives a 256×192 active area, the 256's V9938 a 512×212
 *  one. Both fill the same physical raster window, so the 256's buffer pixels
 *  are half as wide — its 256-pixel modes (the GRAPHIC 2 the MOS boots in)
 *  double into the buffer, exactly as the CPC does, and `pixelAspectX:
 *  0.5` presents the 576-wide buffer at its true 288. Leaving it at 1 draws
 *  every 256-mode screen stretched to twice its width. */
export function einsteinDescriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  const is256 = model === 'einstein-256';
  return {
    kind: 'einstein',
    model,
    locale,
    cpuFamily: 'z80',
    screen: is256
      ? {
        width: EINSTEIN_256_SCREEN_WIDTH, height: EINSTEIN_256_SCREEN_HEIGHT, pixelAspectX: 0.5,
        activeWidth: 512, activeHeight: 212,
        borderLeft: EINSTEIN_256_BORDER_LEFT, borderTop: EINSTEIN_256_BORDER_TOP,
      }
      : {
        width: EINSTEIN_SCREEN_WIDTH, height: EINSTEIN_SCREEN_HEIGHT, pixelAspectX: 1,
        activeWidth: 256, activeHeight: 192,
        borderLeft: EINSTEIN_BORDER_LEFT, borderTop: EINSTEIN_BORDER_TOP,
      },
    ui: is256 ? EINSTEIN_UI : TC01_UI,
  };
}

export const einsteinEntry = {
  kind: 'einstein',
  models: ['einstein-tc01', 'einstein-256'] as const,
  descriptor: einsteinDescriptor,
  async load() {
    const { EinsteinMachine } = await import('./einstein-machine.ts');
    return (model, display) => new EinsteinMachine(model as EinsteinModel, display);
  },
  romSources(model: MachineModel, _locale?: MachineLocale) {
    return model === 'einstein-256'
      ? ['einstein/mos21.rom']
      : ['einstein/mos12.rom'];
  },
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    if (!isEinsteinModel(current)) return null;
    if (data.length === 0x4000) return 'einstein-256';
    if (data.length === 0x2000) return 'einstein-tc01';
    return null;
  },
} satisfies MachineEntry;
