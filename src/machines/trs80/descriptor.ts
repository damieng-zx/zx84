/**
 * TRS-80 registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import type { Trs80Model } from './models.ts';
import { Trs80Machine } from './trs80-machine.ts';
import {
  TRS80_ACTIVE_HEIGHT, TRS80_ACTIVE_WIDTH, TRS80_BORDER_LEFT, TRS80_BORDER_TOP,
  MCM6670P_SIZE, TRS80_M1_ROM_SIZE, TRS80_PIXEL_ASPECT_X, TRS80_SCREEN_HEIGHT, TRS80_SCREEN_WIDTH,
} from './constants.ts';

const TRS80_UI: MachineUiCapabilities = {
  // No microdrives, joystick, mouse, paging or system variables view yet.
  hiddenPanes: [
    'microdrive-panel', 'joystick-panel', 'mouse-panel',
    'font-panel', 'sysvar-panel', 'banks-panel', 'basic-panel', 'basic-vars-panel',
  ],
  memoryLayout: false,
  trace: true,
  accuracy: false,
  // The Expansion Interface's four drives, :0 to :3. Putting a disk in one
  // plugs the interface in (services/disks.ts).
  builtinDisk: true,
  builtinDrives: 4,
  builtinDriveLabels: [':0', ':1', ':2', ':3'],
  joystick: false,
  fixedJoystick: false,
  mouseTypes: [],
  cartridge: false,
  systemRomLabel: 'Level II ROM',
  romPages: 0,
  // The cassette output, played through an amplifier, is the only sound.
  beeper: true,
  psgControls: [],
  statusLeds: ['kbd', 'ear', 'load', 'beep', 'dsk', 'text'],
  keyboardBus: 'matrix',
  // Symbols are routed by the character typed (keyboard.ts).
  typedCharacters: true,
  tape: 'deck',
  // The cassette input is not wired to the output: loading is silent.
  tapeSound: false,
  // /CMD and tokenised BASIC load straight into memory (programs.ts).
  tapeExtensions: ['.cas', '.wav', '.cmd', '.bas', '.zip'],
  // 'tape-tap' downloads what the machine wrote to the cassette, as a .cas.
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [
    { value: 'rom0', label: 'ROM' },
    { value: 'vram', label: 'Video RAM' },
    { value: 'ram', label: 'RAM' },
  ],
  charset: 'spectrum',
  memoryMappedIo: true,
};

/** Descriptor for the TRS-80 — shared by the registry entry and the machine
 *  instance's own `descriptor` getter. */
export function trs80Descriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  return {
    kind: 'trs80',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: TRS80_SCREEN_WIDTH, height: TRS80_SCREEN_HEIGHT, pixelAspectX: TRS80_PIXEL_ASPECT_X,
      activeWidth: TRS80_ACTIVE_WIDTH, activeHeight: TRS80_ACTIVE_HEIGHT,
      borderLeft: TRS80_BORDER_LEFT, borderTop: TRS80_BORDER_TOP,
    },
    ui: TRS80_UI,
  };
}

const LEVEL2_ROM = 'trs80/level2.rom';
/** The MCM6670P character generator, appended after the Level II ROM. */
const M1_CHARGEN_ROM = 'trs80/mcm6670p.rom';

export const trs80Entry = {
  kind: 'trs80',
  models: ['trs80m1'] as const,
  descriptor: trs80Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Trs80Machine(model as Trs80Model, display);
  },
  romSources() {
    return [LEVEL2_ROM, M1_CHARGEN_ROM];
  },
  /** A 12K image is the Level II ROM (13K with the character generator
   *  appended), but only while the TRS-80 is active: neither size is
   *  distinctive enough to pull a drop away from another family. */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    if (current !== 'trs80m1') return null;
    return data.length === TRS80_M1_ROM_SIZE || data.length === TRS80_M1_ROM_SIZE + MCM6670P_SIZE
      ? current : null;
  },
} satisfies MachineEntry;
