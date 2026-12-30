/**
 * Atari 400/800/XL descriptor — pure metadata plus the machine factory.
 *
 * The machines differ in RAM, OS ROM and where BASIC lives (see models.ts).
 * The region is a separate axis (identical logic, different crystal and TV
 * standard) carried by the locale: `'us'` is NTSC, the default PAL.
 *
 * The firmware is the open-source AltirraOS and Altirra BASIC (see
 * models.ts); none of Atari's own images are fetched. On the 400, 800 and
 * 1200XL BASIC is a cartridge, not firmware: `bootCartridge` lets the shell
 * hidden-mount `atari/altirra-basic.rom` when the slot is empty, exactly as it
 * does for the CPC Plus. The 600XL and 800XL have it in ROM, so their system
 * image is the OS followed by BASIC.
 *
 * The 5200 is the console of the family: a BIOS, a cartridge slot and two
 * controllers, with no keyboard, drives, recorder or BASIC. It is NTSC only.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { AtariMachine } from './atari-machine.ts';
import { ATARI_DRIVE_MODELS, ATARI_MAX_DRIVES, DEFAULT_DRIVE_MODELS } from './drive-models.ts';
import {
  ATARI_ACTIVE_HEIGHT, ATARI_ACTIVE_WIDTH, ATARI_BORDER_LEFT, ATARI_BORDER_TOP,
  ATARI_PIXEL_ASPECT_X, ATARI_SCREEN_HEIGHT, ATARI_SCREEN_WIDTH,
} from './constants.ts';
import {
  ATARI_BASIC, ATARI_MODELS, ATARI_OS_SIZE, ATARI_XL_OS_SIZE, atariFirmware, atariFirmwareChoice, atariInfo,
  atariLightPort, atariRegionFor, isAtari5200, isAtariModel, ATARI_5200_BIOS_SIZE, type AtariModel,
} from './models.ts';
import { atariLightSensorTypes } from './light-gun.ts';
import { atariPaletteOptions } from './palette.ts';

/**
 * The panes the Atari has no hardware for: the mouse, Sinclair sysvars and
 * Spectrum font hunt never apply. The Banks pane stays: the memory map is
 * real. So do the BASIC panes, which read Atari BASIC's tables.
 */
const HIDDEN = [
  'microdrive-panel', 'mouse-panel',
  'sysvar-panel', 'font-panel',
];

const BASE_UI: MachineUiCapabilities = {
  hiddenPanes: HIDDEN,
  memoryLayout: true,
  trace: true,
  traceModes: ['full', 'portio'],
  // The palette list is the region's (see palette.ts): `uiFor` supplies it per
  // model below.
  colorMapChoice: { setting: 'atari-color-map', options: () => atariPaletteOptions(false) },
  accuracy: false,
  frameBlendHint: 'flicker modes such as HIP and RIP',
  builtinDisk: true,
  // Up to four drives on the SIO bus, each with its own model; the default
  // is two (see drive-models.ts).
  builtinDrives: ATARI_MAX_DRIVES,
  builtinDriveLabels: ['D1:', 'D2:', 'D3:', 'D4:'],
  driveModels: ATARI_DRIVE_MODELS,
  defaultDriveModels: DEFAULT_DRIVE_MODELS,
  joystick: true,
  // Two CX40 ports wired straight to PIA port A and GTIA's triggers: no
  // interface to choose, and one fire button.
  fixedJoystick: true,
  joystickFireButtons: 1,
  mouseTypes: [],
  cartridge: true,
  systemRomLabel: 'OS ROM',
  // The OS and BASIC are the two sockets the service lists (see services/roms.ts).
  systemRomSlot: false,
  romPages: 0,
  // GTIA's CONSOL bit 3 drives the 400/800's internal speaker (the XL's goes
  // to the TV sound through POKEY): the BEEP LED, with POKEY on the sound-chip
  // side. Each has its own Sound-pane volume.
  beeper: true,
  soundChip: 'POKEY',
  soundDevices: [
    { id: 'beeper', label: 'Speaker', volumeSetting: 'beeper-volume' },
    { id: 'psg', label: 'POKEY', volumeSetting: 'psg-volume' },
  ],
  psgControls: [],
  statusLeds: ['kbd', 'load', 'dsk', 'chip', 'beep', 'text'],
  keyboardBus: 'matrix',
  // The 410/1010 program recorder, as an instant-load cassette over SIO.
  tape: 'instant',
  tapeSound: false,
  tapeExtensions: ['.cas', '.zip'],
  // 'tape-tap' downloads what the OS has saved to cassette (as .cas).
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  bootCartridge: true,
  library: false,
  memoryRegions: [
    { value: 'rom-os', label: 'OS ROM' },
    { value: 'rom-fp', label: 'Floating-point ROM' },
  ],
  charset: 'spectrum',
};

const XL_MEMORY_REGIONS = [
  { value: 'rom-os-c000', label: 'OS ROM ($C000)' },
  { value: 'rom-self-test', label: 'Self-test ROM' },
];

const CONSOLE_UI: MachineUiCapabilities = {
  hiddenPanes: [...HIDDEN, 'tape-panel', 'drive-panel', 'basic-panel', 'basic-vars-panel'],
  memoryLayout: true,
  trace: true,
  traceModes: ['full', 'portio'],
  colorMapChoice: { setting: 'atari-color-map', options: () => atariPaletteOptions(false) },
  accuracy: false,
  frameBlendHint: BASE_UI.frameBlendHint,
  builtinDisk: false,
  // An analogue stick and two fire buttons on each controller, the lower of
  // them the one games fire with. The keypad is the Keyboard pane.
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 2,
  mouseTypes: [],
  cartridge: true,
  systemRomLabel: 'BIOS',
  systemRomSlot: false,
  romPages: 0,
  beeper: true,
  soundChip: 'POKEY',
  soundDevices: BASE_UI.soundDevices,
  psgControls: [],
  statusLeds: ['kbd', 'chip', 'beep', 'text'],
  keyboardBus: 'matrix',
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [{ value: 'rom-bios', label: 'BIOS' }],
  charset: 'spectrum',
};

function uiFor(model: AtariModel, pal: boolean): MachineUiCapabilities {
  if (isAtari5200(model)) return CONSOLE_UI;
  const info = atariInfo(model);
  // The palettes are the region's: NTSC and PAL GTIAs encode colour
  // differently (see palette.ts).
  const base: MachineUiCapabilities = {
    ...BASE_UI,
    colorMapChoice: { setting: 'atari-color-map', options: () => atariPaletteOptions(pal) },
    lightSensorTypes: atariLightSensorTypes(atariLightPort(model) + 1),
  };
  if (!info.xl) return base;
  return {
    ...base,
    peripherals: [{
      id: 'vbxe', label: 'VBXE', category: 'video', setting: 'atari-vbxe', fit: 'rebuild',
      title: 'VideoBoard XE FX 1.26a with 512 KB video RAM. Changing the board restarts the Atari.',
      choices: [
        { value: 'none', label: 'Off' },
        { value: 'd640', label: 'FX 1.26a ($D640)' },
        { value: 'd740', label: 'FX 1.26a ($D740)' },
      ],
    }],
    bootCartridge: !info.builtinBasic,
    memoryRegions: [
      ...BASE_UI.memoryRegions,
      ...XL_MEMORY_REGIONS,
      ...Array.from({ length: 8 }, (_, i) => ({
        value: 'vbxe-' + i, label: 'VBXE VRAM ' + i, ram: true,
        needs: { setting: 'atari-vbxe', when: ['d640', 'd740'] },
      })),
      ...(info.builtinBasic ? [{ value: 'rom-basic', label: 'BASIC ROM' }] : []),
    ],
  };
}

export function atariDescriptor(
  model: MachineModel,
  locale: MachineLocale = 'uk',
  vbxe: 'square' | 'tv' | null = null,
): MachineDescriptor {
  const scale = vbxe ? 2 : 1;
  const ui = uiFor(model as AtariModel, atariRegionFor(model as AtariModel, locale) === 'pal');
  return {
    kind: 'atari',
    model,
    locale,
    cpuFamily: 'm6502',
    screen: {
      width: ATARI_SCREEN_WIDTH * scale,
      height: ATARI_SCREEN_HEIGHT,
      // VBXE stores two horizontal samples per pixel of a 320-wide game.
      // Square pixels keep both samples aligned at 2x. TV fits 320x192 to 4:3.
      pixelAspectX: (vbxe === 'square' ? 1 : ATARI_PIXEL_ASPECT_X) / scale,
      aspectChoice: vbxe ? {
        setting: 'atari-vbxe-aspect',
        options: [
          { value: 'square', label: 'Square pixels' },
          { value: 'tv', label: 'TV (4:3)' },
        ],
      } : undefined,
      activeWidth: ATARI_ACTIVE_WIDTH * scale,
      activeHeight: ATARI_ACTIVE_HEIGHT,
      borderLeft: ATARI_BORDER_LEFT * scale,
      borderTop: ATARI_BORDER_TOP,
    },
    ui,
  };
}

/** A 5200 BIOS: 2K that opens with a character set (whose first glyph is the
 *  space, all blank) and starts and takes its NMIs in the code after it. */
function is5200Bios(data: Uint8Array): boolean {
  return data.length === ATARI_5200_BIOS_SIZE
    && data.subarray(0, 8).every(b => b === 0)
    && data[0x7FB] >= 0xFC && data[0x7FD] >= 0xFC;
}

export const atariEntry = {
  kind: 'atari',
  models: ATARI_MODELS,
  descriptor: atariDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null, locale?: MachineLocale) {
    return new AtariMachine(model as AtariModel, display, atariRegionFor(model as AtariModel, locale));
  },
  firmware(model: MachineModel) {
    return atariFirmwareChoice(model as AtariModel);
  },
  /** The OS (10K on the 400/800, 16K on the XLs, the 5200's 2K BIOS), then
   *  internal BASIC on the 600XL/800XL/XE. The same images serve both regions. */
  romSources(model: MachineModel, _locale?: MachineLocale, firmware?: string) {
    const info = atariInfo(model as AtariModel);
    const set = atariFirmware(model as AtariModel, firmware);
    return info.builtinBasic ? [info.os[set].source, ATARI_BASIC[set].source] : [info.os[set].source];
  },
  /** BASIC is a cartridge on the 400/800/1200XL; mount it when the slot is
   *  empty. */
  bootCartridgeSource(model: MachineModel, _locale?: MachineLocale, firmware?: string) {
    const info = atariInfo(model as AtariModel);
    return info.console || info.builtinBasic ? undefined : ATARI_BASIC[atariFirmware(model as AtariModel, firmware)].source;
  },
  /**
   * A 10K image is a 400/800 OS and a 16K image an XL OS (each serving both
   * regions); an 8K image dropped on the ROM pane is a BASIC cartridge, not a
   * system ROM, so it is left to the media path rather than being installed
   * as firmware.
   */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    const computer = isAtariModel(current) && !isAtari5200(current);
    const currentXl = computer && atariInfo(current).xl;
    if (data.length === ATARI_OS_SIZE) {
      return computer && !currentXl ? current : 'atari800';
    }
    if (data.length === ATARI_XL_OS_SIZE) return currentXl ? current : 'atari800xl';
    if (is5200Bios(data)) return 'atari5200';
    return null;
  },
} satisfies MachineEntry;
