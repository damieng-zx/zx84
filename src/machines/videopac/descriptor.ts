/**
 * Videopac descriptor: pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts` and the machine; stays headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { crc32 } from '@/utils/crc32.ts';
import { VIDEOPAC_JOY_LEFT, VIDEOPAC_JOY_RIGHT } from './services/input.ts';
import { videopacModelInfo, type VideopacModel } from './models.ts';
import { videopacScreen } from './constants.ts';
import { VideopacMachine } from './videopac-machine.ts';

/** The BIOS inside each model's 8048. The G7000 and the Odyssey² have the same. */
const BIOS_CRC: ReadonlyMap<number, VideopacModel> = new Map([[0x8016A315, 'g7000'], [0xE20A9F41, 'g7400']]);

const VIDEOPAC_UI: MachineUiCapabilities = {
  hiddenPanes: [
    'microdrive-panel', 'mouse-panel', 'sysvar-panel', 'font-panel', 'banks-panel',
    'basic-panel', 'basic-vars-panel', 'text-panel', 'tape-panel',
    'drive-panel',
  ],
  memoryLayout: false,
  trace: true,
  traceModes: ['full', 'portio'],
  accuracy: false,
  builtinDisk: false,
  // Which joystick is player 1's differs from game to game, so each player picks.
  joystick: true,
  fixedJoystick: false,
  joystickFireButtons: 1,
  joystickTypes: [
    { id: VIDEOPAC_JOY_RIGHT, label: 'Right joystick' },
    { id: VIDEOPAC_JOY_LEFT, label: 'Left joystick' },
  ],
  mouseTypes: [],
  cartridge: true,
  // The slot has no default, but this is also what brings a game back on a reload.
  bootCartridge: true,
  systemRomLabel: 'BIOS',
  romPages: 0,
  beeper: false,
  psgControls: [],
  statusLeds: ['kbd', 'chip'],
  keyboardBus: 'matrix',
  typedCharacters: true,
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: false,
  bootDisk: false,
  library: false,
  memoryRegions: [
    { value: 'bios', label: 'BIOS' },
    { value: 'cartridge', label: 'Cartridge' },
    { value: 'internal', label: 'CPU RAM', ram: true },
    { value: 'external', label: 'External RAM', ram: true },
  ],
  charset: 'spectrum',
};

const UI_OF: Readonly<Record<VideopacModel, MachineUiCapabilities>> = {
  g7000: { ...VIDEOPAC_UI, soundChip: '8245' },
  odyssey2: { ...VIDEOPAC_UI, soundChip: '8244' },
  g7400: {
    ...VIDEOPAC_UI,
    soundChip: '8245',
    memoryRegions: [
      ...VIDEOPAC_UI.memoryRegions,
      { value: 'page-a', label: 'Page: attributes', ram: true },
      { value: 'page-b', label: 'Page: characters', ram: true },
      { value: 'page-own', label: 'Own characters', ram: true },
    ],
  },
};

export function videopacDescriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  const { ntsc, plus } = videopacModelInfo(model);
  return {
    kind: 'videopac',
    model,
    locale,
    cpuFamily: 'mcs48',
    screen: videopacScreen(ntsc, plus),
    ui: UI_OF[model as VideopacModel],
  };
}

export const videopacEntry = {
  kind: 'videopac',
  models: ['g7000', 'odyssey2', 'g7400'] as const,
  descriptor: videopacDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new VideopacMachine(model as VideopacModel, display);
  },
  romSources(model: MachineModel) { return [model === 'g7400' ? 'videopac/g7400-bios.rom' : 'videopac/g7000-bios.rom']; },
  detectModelForRom(data: Uint8Array): MachineModel | null {
    return data.length === 0x400 ? BIOS_CRC.get(crc32(data)) ?? null : null;
  },
} satisfies MachineEntry;
