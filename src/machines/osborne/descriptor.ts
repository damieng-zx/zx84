/**
 * Osborne registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { OSBORNE_ADD_ONS } from './add-ons.ts';
import { isOsborneModel, type OsborneModel } from './models.ts';
import { OsborneMachine } from './osborne-machine.ts';
import {
  OSB_ACTIVE_HEIGHT, OSB_ACTIVE_WIDTH, OSB_BORDER_LEFT, OSB_BORDER_TOP, OSB_CHARGEN_SIZE, OSB_DRIVES,
  OSB_PIXEL_ASPECT_X, OSB_ROM_SIZE, OSB_SCREEN_HEIGHT, OSB_SCREEN_WIDTH,
} from './constants.ts';

const OSBORNE_UI: MachineUiCapabilities = {
  hiddenPanes: [
    'microdrive-panel', 'joystick-panel', 'mouse-panel', 'tape-panel',
    'font-panel', 'sysvar-panel', 'banks-panel', 'basic-panel',
  ],
  memoryLayout: false,
  trace: true,
  accuracy: false,
  builtinDisk: true,
  builtinDrives: OSB_DRIVES,
  builtinDriveLabels: ['A:', 'B:'],
  joystick: false,
  fixedJoystick: false,
  mouseTypes: [],
  cartridge: false,
  systemRomLabel: 'Monitor ROM',
  romPages: 0,
  // The bell.
  beeper: true,
  psgControls: [],
  statusLeds: ['kbd', 'beep', 'dsk', 'text'],
  keyboardBus: 'matrix',
  // Symbols are routed by the character typed (keyboard.ts).
  typedCharacters: true,
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  // A single-density disk as CP/M formats one. COPY can format it again in
  // double density.
  blankDisk: { label: 'Blank 100K CP/M', name: 'blank.img', create: () => new Uint8Array(40 * 10 * 256).fill(0xE5) },
  persistMedia: true,
  peripherals: OSBORNE_ADD_ONS,
  // CP/M in drive A (services/disks.ts).
  bootDisk: true,
  library: false,
  memoryRegions: [
    { value: 'rom0', label: 'ROM' },
    { value: 'vram', label: 'Video RAM' },
    { value: 'dim', label: 'Dim RAM' },
    { value: 'ram', label: 'RAM' },
  ],
  charset: 'spectrum',
  memoryMappedIo: true,
};

export function osborneDescriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  return {
    kind: 'osborne',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: OSB_SCREEN_WIDTH, height: OSB_SCREEN_HEIGHT, pixelAspectX: OSB_PIXEL_ASPECT_X,
      activeWidth: OSB_ACTIVE_WIDTH, activeHeight: OSB_ACTIVE_HEIGHT,
      borderLeft: OSB_BORDER_LEFT, borderTop: OSB_BORDER_TOP,
    },
    ui: OSBORNE_UI,
  };
}

export const osborneEntry = {
  kind: 'osborne',
  models: ['osborne1'] as const,
  descriptor: osborneDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new OsborneMachine(model as OsborneModel, display);
  },
  /** Monitor ROM 1.44, then the character generator. */
  romSources() { return ['osborne/osborne1-144.rom', 'osborne/osborne1-char.rom']; },
  /** Only while an Osborne is active: 4K and 6K are common sizes. */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    if (!isOsborneModel(current)) return null;
    return data.length === OSB_ROM_SIZE || data.length === OSB_ROM_SIZE + OSB_CHARGEN_SIZE ? current : null;
  },
} satisfies MachineEntry;
