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
import type { BbcModel } from './models.ts';
import { ACORN_TAPE_EXTENSIONS } from '@/machines/shared/acorn-tape-service.ts';
import { BbcMachine } from './bbc-machine.ts';
import { BBC_ADD_ONS } from './add-ons.ts';
import {
  BBC_ACTIVE_WIDTH, BBC_BORDER_LEFT, BBC_LAYOUT_1X, BBC_SCREEN_WIDTH, type BbcLayout,
} from './constants.ts';

const BBC_B_UI: MachineUiCapabilities = {
  hiddenPanes: [
    'microdrive-panel', 'mouse-panel',
    'sysvar-panel', 'font-panel', 'banks-panel',
  ],
  memoryLayout: false,
  trace: true,
  traceModes: ['full', 'portio'],
  // Mode 7 / ULA palette control; 'bbc' selects the BBC palette family.
  colorMapChoice: {
    setting: 'bbc-color-map',
    options: [
      { value: 'pal', label: 'PAL' },
      { value: 'measured', label: 'Measured' },
    ],
  },
  accuracy: 'raster',
  builtinDisk: true,
  // The disc interface was an upgrade: either 8271 DFS, the later 1770, or
  // nothing at all. Only 'none' means the drives are not there.
  requires: { builtinDisk: { setting: 'bbc-disk-system', when: ['acorn', '1770'] } },
  builtinDrives: 2,
  // The analogue port: two proportional sticks on the uPD7002, one fire
  // button each on the System VIA.
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 1,
  mouseTypes: [],
  cartridge: false,
  systemRomLabel: 'OS + BASIC ROMs',
  romPages: 0,
  beeper: false,
  psgControls: ['sn-stereo', 'filter'],
  soundChip: 'SN76489',
  statusLeds: ['kbd', 'load', 'dsk', 'chip', 'text'],
  peripherals: BBC_ADD_ONS,
  keyboardBus: 'matrix',
  tape: 'deck',
  tapeSound: false,
  tapeExtensions: ACORN_TAPE_EXTENSIONS,
  // 'tape-tap' downloads whatever the OS has SAVEd to the cassette port (.uef).
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin', 'printer-txt'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [],
  charset: 'bbc',
  memoryMappedIo: true,
};

/** The Model A leaves the User VIA (printer and user ports) and the analogue
 *  port unfitted, so it offers no printer capture and no joystick. */
const BBC_A_UI: MachineUiCapabilities = {
  ...BBC_B_UI,
  joystick: false,
  saveMenu: BBC_B_UI.saveMenu.filter(item => item !== 'printer-txt'),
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
    ui: model === 'bbc-a' ? BBC_A_UI : BBC_B_UI,
  };
}

export const bbcEntry = {
  kind: 'bbc',
  models: ['bbc-b', 'bbc-a'] as const,
  descriptor: bbcDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new BbcMachine(model as BbcModel, display);
  },
  // Concatenated in the order BbcMemory.loadRom expects: 16K OS then 16K BASIC.
  romSources() {
    return ['bbc/os12.rom', 'bbc/basic2.rom'];
  },
} satisfies MachineEntry;
