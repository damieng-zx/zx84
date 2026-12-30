/**
 * BBC Micro Model B descriptor — pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no reactive
 * state) because the MCP server, Node tests and the headless harness import it.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { isBbcCompact, isBbcMaster, isBbcPlus, type BbcModel } from './models.ts';
import { ACORN_UI } from '@/machines/shared/acorn/ui-capabilities.ts';
import { BbcMachine } from './bbc-machine.ts';
import { BBC_ADD_ONS, BBC_PLUS_ADD_ONS } from './add-ons.ts';
import {
  BBC_ACTIVE_WIDTH, BBC_BORDER_LEFT, BBC_LAYOUT_1X, BBC_SCREEN_WIDTH, type BbcLayout,
} from './constants.ts';

const BBC_B_UI: MachineUiCapabilities = {
  ...ACORN_UI,
  // The disc interface was an upgrade: either 8271 DFS, the later 1770, or
  // nothing at all. Only 'none' means the drives are not there.
  requires: { builtinDisk: { setting: 'bbc-disk-system', when: ['acorn', '1770'] } },
  cartridge: false,
  systemRomLabel: 'OS + BASIC ROMs',
  beeper: false,
  psgControls: ['sn-stereo', 'filter'],
  soundChip: 'SN76489',
  statusLeds: ['kbd', 'load', 'dsk', 'chip', 'text'],
  peripherals: BBC_ADD_ONS,
  // 'tape-tap' downloads whatever the OS has SAVEd to the cassette port (.uef).
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
};

/** The Model A leaves the analogue port unfitted, so it offers no joystick. */
const BBC_A_UI: MachineUiCapabilities = {
  ...BBC_B_UI,
  joystick: false,
};

const BBC_PLUS_UI: MachineUiCapabilities = {
  ...BBC_B_UI,
  peripherals: BBC_PLUS_ADD_ONS,
};

/** The Master has its RAM and its disc interface on the board: nothing to fit. */
const BBC_MASTER_UI: MachineUiCapabilities = {
  ...BBC_B_UI,
  requires: undefined,
  systemRomLabel: 'Master ROM (OS, filing systems and languages)',
  peripherals: [],
};

/** The Compact has no cassette port, and one digital joystick. */
const BBC_COMPACT_UI: MachineUiCapabilities = {
  ...BBC_MASTER_UI,
  hiddenPanes: [...BBC_MASTER_UI.hiddenPanes, 'tape-panel'],
  tape: undefined,
  tapeExtensions: [],
  statusLeds: ['kbd', 'dsk', 'chip', 'text'],
  joystickPlayers: 1,
  systemRomLabel: 'Master Compact ROM (OS, ADFS, BASIC and utilities)',
  saveMenu: ['screenshot-png', 'ram-bin'],
};

const uiFor = (model: MachineModel): MachineUiCapabilities => {
  if (model === 'bbc-a') return BBC_A_UI;
  if (isBbcCompact(model)) return BBC_COMPACT_UI;
  if (isBbcMaster(model)) return BBC_MASTER_UI;
  return isBbcPlus(model) ? BBC_PLUS_UI : BBC_B_UI;
};

export function bbcDescriptor(
  model: MachineModel,
  locale: MachineLocale = 'uk',
  layout: BbcLayout = BBC_LAYOUT_1X,
): MachineDescriptor {
  return {
    kind: 'bbc',
    model,
    locale,
    cpuFamily: 'm6502',
    screen: {
      width: BBC_SCREEN_WIDTH,
      height: layout.screenHeight,
      // At 1x: one buffer line per scanline and 640 pixels across, so a buffer
      // pixel is half as wide as it is tall: show it at half width (1x =
      // 384×288), like the CPC, which shares the 6845 and PAL timing. From 2x
      // the buffer has two lines per scanline and pixels are square (4:3).
      pixelAspectX: layout.pixelAspectX,
      oversample: layout.vscale,
      activeWidth: BBC_ACTIVE_WIDTH,
      activeHeight: layout.activeHeight,
      borderLeft: BBC_BORDER_LEFT,
      borderTop: layout.borderTop,
    },
    ui: uiFor(model),
  };
}

export const bbcEntry = {
  kind: 'bbc',
  models: ['bbc-b', 'bbc-a', 'bbc-b-plus', 'bbc-master', 'bbc-compact'] as const,
  descriptor: bbcDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new BbcMachine(model as BbcModel, display);
  },
  // Concatenated in the order BbcMemory.loadRom expects: 16K OS then 16K BASIC.
  // The B+ had the two in one 32K chip, with OS 2.00 and the same BASIC II.
  // A Master's ROM is one file, OS first (see BBC_MASTER_ROMS and BBC_COMPACT_ROMS).
  romSources(model: MachineModel) {
    if (isBbcCompact(model)) return ['bbc/mos510.rom'];
    if (isBbcMaster(model)) return ['bbc/mos320.rom'];
    return [isBbcPlus(model) ? 'bbc/os20.rom' : 'bbc/os12.rom', 'bbc/basic2.rom'];
  },
} satisfies MachineEntry;
