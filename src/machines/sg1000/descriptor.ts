/**
 * SG-1000 / SC-3000 registry entry: pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { blankSf7 } from '@/media/floppy/sf7-disk.ts';
import { SC3000_ADD_ONS, SF7000_SETTING } from './add-ons.ts';
import type { Sg1000Model } from './models.ts';
import { isSc3000 } from './models.ts';
import { Sg1000Machine } from './sg1000-machine.ts';
import { SG_SCREEN_WIDTH, SG_SCREEN_HEIGHT, SG_BORDER_LEFT, SG_BORDER_TOP } from './constants.ts';

const NO_PANES = ['microdrive-panel', 'sysvar-panel', 'font-panel', 'banks-panel',
  'basic-vars-panel'] as const;

const SG1000_UI: MachineUiCapabilities = {
  hiddenPanes: [...NO_PANES, 'basic-panel', 'keyboard-panel', 'tape-panel', 'drive-panel'],
  memoryLayout: false,       // fixed address space, nothing to page
  trace: true,
  // No colour choice: the model's VDP fixes the colours.
  accuracy: false,
  frameBlendHint: 'sprites flickered to show more than four on a line',
  builtinDisk: false,
  joystick: true,
  fixedJoystick: true,
  joystickButtonLabels: ['L', 'R'],
  // The tablet is in that one cartridge, and nothing else sees the mouse.
  mouseTypes: [{ id: 'tablet', label: 'Terebi Oekaki pen' }],
  cartridge: true,
  // The cartridge is the only ROM there is.
  systemRomLabel: 'Cartridge',
  systemRomSlot: false,
  bootCartridge: true,
  romPages: 0,
  beeper: false,             // PSG only: the beeper half of the mixer is muted
  psgControls: ['filter'],
  soundChip: 'SN76489AN',
  statusLeds: ['chip', 'text'],
  keyboardBus: 'matrix',
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [{ value: 'cart', label: 'Cartridge ROM' }],
  charset: 'spectrum',
};

const SC3000_UI: MachineUiCapabilities = {
  ...SG1000_UI,
  hiddenPanes: [...NO_PANES],
  statusLeds: ['kbd', 'load', 'dsk', 'chip', 'text'],
  // The SF-7000 is the disk drive, and it goes where a cartridge would.
  builtinDisk: true,
  builtinDrives: 1,
  requires: { builtinDisk: SF7000_SETTING, cartridge: { setting: SF7000_SETTING, when: ['false'] } },
  peripherals: SC3000_ADD_ONS,
  blankDisk: { label: 'Blank 160K, formatted for Disk BASIC', name: 'blank.sf7', create: blankSf7 },
  memoryRegions: [{ value: 'cart', label: 'Cartridge ROM' }, { value: 'rom-disk', label: 'SF-7000 ROM' }],
  // The keyboard is laid out like no PC's: the character decides the key.
  typedCharacters: true,
  tape: 'deck',
  tapeExtensions: ['.wav', '.bit', '.csw', '.tzx'],
  // 'tape-tap' downloads what the program last SAVEd to cassette (as .wav).
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
};

/** Descriptor shared by the registry entry and the machine's own `descriptor`. */
export function sg1000Descriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  return {
    kind: 'sg1000',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: SG_SCREEN_WIDTH, height: SG_SCREEN_HEIGHT, pixelAspectX: 1,
      activeWidth: 256, activeHeight: 192,
      borderLeft: SG_BORDER_LEFT, borderTop: SG_BORDER_TOP,
    },
    ui: isSc3000(model) ? SC3000_UI : SG1000_UI,
  };
}

export const sg1000Entry = {
  kind: 'sg1000',
  models: ['sg1000', 'sc3000', 'sc3000-pal'] as const,
  descriptor: sg1000Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new Sg1000Machine(model as Sg1000Model, display);
  },
  // Nothing on the board: all code comes from the cartridge.
  romSources() { return []; },
  /** BASIC Level III, in the slot when no other cartridge is. */
  bootCartridgeSource(model: MachineModel) {
    return model === 'sc3000' ? 'sega/basic3-japan.rom' : model === 'sc3000-pal' ? 'sega/basic3-export.rom' : undefined;
  },
} satisfies MachineEntry;
