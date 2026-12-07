/**
 * TRS-80 registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { isTrs80Model, type Trs80Model } from './models.ts';
import { Trs80Machine } from './trs80-machine.ts';
import { trs80Variant } from './variants.ts';
import {
  TRS80_ACTIVE_HEIGHT, TRS80_BORDER_LEFT, TRS80_BORDER_TOP, TRS80_SCREEN_HEIGHT,
} from './constants.ts';

const TRS80_UI: MachineUiCapabilities = {
  // No microdrives, joystick, mouse, paging or system variables view yet.
  hiddenPanes: [
    'microdrive-panel', 'joystick-panel', 'mouse-panel',
    'font-panel', 'sysvar-panel', 'banks-panel',
  ],
  memoryLayout: false,
  trace: true,
  // The Model I's video RAM snow (video.ts); the Model III's ROM turns on
  // the video waits that prevent it, so it has no step to offer.
  accuracy: false,
  // Four drives, :0 to :3: the Model I's Expansion Interface's, or the
  // Model III's own. Putting a disk in one fits them (services/disks.ts).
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
  // The LDOS option's system disk in :0 (services/disks.ts).
  bootDisk: true,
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
  const v = trs80Variant(isTrs80Model(model) ? model : 'trs80m1');
  return {
    kind: 'trs80',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: v.screenWidth, height: TRS80_SCREEN_HEIGHT, pixelAspectX: v.pixelAspectX,
      activeWidth: v.activeWidth, activeHeight: TRS80_ACTIVE_HEIGHT,
      borderLeft: TRS80_BORDER_LEFT, borderTop: TRS80_BORDER_TOP,
    },
    ui: { ...TRS80_UI, systemRomLabel: v.systemRomLabel, accuracy: v.model3 ? false : 'snow' },
  };
}

export const trs80Entry = {
  kind: 'trs80',
  models: ['trs80m1', 'trs80m3'] as const,
  descriptor: trs80Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Trs80Machine(model as Trs80Model, display);
  },
  /** The system ROM, then the character generator appended after it. */
  romSources(model: MachineModel) {
    return trs80Variant(isTrs80Model(model) ? model : 'trs80m1').romSources;
  },
  /** The Level II ROM is 12K (13K with its character generator appended);
   *  the Model III's is 14K (16K). Only while a TRS-80 is active: none of
   *  those sizes is distinctive enough to pull a drop away from another
   *  family. */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    if (!isTrs80Model(current)) return null;
    for (const model of ['trs80m1', 'trs80m3'] as const) {
      const v = trs80Variant(model);
      if (data.length === v.romSize || data.length === v.romSize + v.chargenSize) return model;
    }
    return null;
  },
} satisfies MachineEntry;
