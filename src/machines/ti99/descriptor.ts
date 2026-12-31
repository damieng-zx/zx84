/**
 * TI-99/4A descriptor: metadata and the machine factory. Headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import { MSX_COLOR_MAP_CHOICE } from '@/machines/shared/msx-color-map.ts';
import { blankTiDisk } from '@/media/floppy/ti-disk.ts';
import type { MachineModel } from '@/models.ts';
import {
  TI99_ACTIVE_LINES, TI99_BORDER_LEFT, TI99_BORDER_TOP, TI99_FIRMWARE_SIZE, TI99_ROM_SIZE,
  TI99_SCREEN_HEIGHT, TI99_SCREEN_WIDTH,
} from './constants.ts';
import { TI99_DRIVES } from './disk-card.ts';
import { TI99_DRIVE_LABELS } from './services/disks.ts';
import { isTi99Model, TI99_ROMS, type Ti99Model } from './models.ts';
import { Ti99Machine } from './ti99-machine.ts';

const TI99_UI: MachineUiCapabilities = {
  hiddenPanes: [
    'microdrive-panel', 'mouse-panel', 'sysvar-panel', 'font-panel',
  ],
  memoryLayout: true,
  trace: true,
  traceModes: ['full', 'portio'],
  colorMapChoice: MSX_COLOR_MAP_CHOICE,
  accuracy: false,
  // TI's disk controller, a Peripherals-pane option: the Drives pane shows only
  // while it is fitted. Loading a disk fits it.
  builtinDisk: true,
  requires: { builtinDisk: 'ti99-disk' },
  builtinDrives: TI99_DRIVES,
  builtinDriveLabels: TI99_DRIVE_LABELS,
  blankDisk: { label: 'Blank 180K DS/40T (formatted)', name: 'blank.dsk', create: () => blankTiDisk(2) },
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 1,
  mouseTypes: [],
  cartridge: true,
  // Keeps the cartridge over a reload. Extended BASIC is the default one
  // (`RomService.bootCartridge`); the user can pick another, or none.
  bootCartridge: true,
  peripherals: [
    {
      id: 'ram32k', label: '32K memory', category: 'memory', setting: 'ti99-32k', fit: 'live',
      title: 'The 32K memory expansion, which some cartridges and nearly all assembly-language programs need. Changing it switches the console off and on.',
    },
    {
      id: 'speech', label: 'Speech synthesizer', category: 'sound', setting: 'ti99-speech', fit: 'live', romFailId: 'ti99speech',
      title: 'TI’s Solid State Speech Synthesizer, with its vocabulary of 373 words and phrases. Changing it switches the console off and on.',
    },
    {
      id: 'disk', label: 'Disk controller', category: 'storage', setting: 'ti99-disk', fit: 'live', romFailId: 'ti99disk',
      title: 'TI’s disk controller card with up to three single-density drives, DSK1 to DSK3. Changing it switches the console off and on.',
    },
  ],
  systemRomLabel: 'Console ROM + GROMs',
  romPages: 0,
  beeper: false,
  psgControls: ['sn-stereo', 'filter'],
  soundChip: 'TMS9919',
  statusLeds: ['kbd', 'chip', 'text'],
  keyboardBus: 'matrix',
  // The symbols are in places of the TI's own: the character picks the key.
  typedCharacters: true,
  tape: 'deck',
  tapeSound: false,
  tapeExtensions: ['.wav'],
  // 'tape-tap' downloads what the console has sent to the recorder (.wav).
  saveMenu: ['tape-tap', 'screenshot-png', 'screen-scr', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: true,
  memoryRegions: [
    { value: 'rom', label: 'Console ROM' },
    { value: 'grom', label: 'Console GROMs' },
    { value: 'cart-rom', label: 'Cartridge ROM' },
    { value: 'cart-grom', label: 'Cartridge GROMs' },
    { value: 'disk-rom', label: 'Disk controller ROM' },
    { value: 'vram', label: 'Video RAM' },
  ],
  charset: 'spectrum',
  memoryMappedIo: true,
};

/** The console's two TV standards are locales, as on the Commodore 64: 'us' is
 *  the NTSC machine (TMS9918A), every other the PAL one (TMS9929A). */
export function ti99Descriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  return {
    kind: 'ti99',
    model,
    locale,
    cpuFamily: 'tms9900',
    screen: {
      width: TI99_SCREEN_WIDTH,
      height: TI99_SCREEN_HEIGHT,
      pixelAspectX: 1,
      activeWidth: 256,
      activeHeight: TI99_ACTIVE_LINES,
      borderLeft: TI99_BORDER_LEFT,
      borderTop: TI99_BORDER_TOP,
    },
    ui: TI99_UI,
  };
}

/** The console ROM opens with its reset vector, whose workspace is in the
 *  scratch pad, and GROM 0 with the byte that marks a GROM in use. */
function isFirmware(data: Uint8Array): boolean {
  return data.length === TI99_FIRMWARE_SIZE && data[0] === 0x83 && data[TI99_ROM_SIZE] === 0xAA;
}

export const ti99Entry = {
  kind: 'ti99',
  models: ['ti99-4a'] as const,
  descriptor: ti99Descriptor,
  create(model: MachineModel, display: IScreenRenderer | null, locale?: MachineLocale) {
    return new Ti99Machine(model as Ti99Model, display, locale === 'us');
  },
  romSources() { return TI99_ROMS.map((rom) => rom.source); },
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    if (isFirmware(data)) return 'ti99-4a';
    // Either part on its own, only when it is already a TI.
    return isTi99Model(current) && TI99_ROMS.some((rom) => rom.size === data.length) ? current : null;
  },
} satisfies MachineEntry;
