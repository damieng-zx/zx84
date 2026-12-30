/**
 * MSX registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import { V9938_WIDTH } from '@/cores/v9938.ts';
import { gunstickType } from '@/machines/shared/gunstick.ts';
import { MSX_COLOR_MAP_CHOICE } from '@/machines/shared/msx-color-map.ts';
import type { MachineModel } from '@/models.ts';
import { isMsxModel, type MsxModel } from './models.ts';
import { createMsxConfig } from './config.ts';
import { MsxMachine } from './msx-machine.ts';
import { MSX_ADD_ONS } from './add-ons.ts';
import {
  MSX_SCREEN_WIDTH, MSX_SCREEN_HEIGHT, MSX_BORDER_LEFT, MSX_BORDER_TOP,
  MSX2_ACTIVE_HEIGHT, MSX2_BORDER_LEFT, MSX2_BORDER_TOP, MSX2_SCREEN_HEIGHT, MSX2_SCREEN_WIDTH,
} from './constants.ts';

/** What every MSX has in common. */
const COMMON_UI: Omit<MachineUiCapabilities, 'colorMapChoice' | 'memoryRegions' | 'peripherals'> = {
  // No system-variables view (only the Spectrum contributes one).
  hiddenPanes: ['sysvar-panel'],
  memoryLayout: true,
  trace: true,
  accuracy: false,
  frameBlendHint: 'sprites flickered to show more than four on a line',
  builtinDisk: true,
  builtinDrives: 2,
  joystick: true,
  fixedJoystick: true,
  mouseTypes: [],
  lightSensorTypes: [gunstickType('joystick port 1')],
  cartridge: true,
  systemRomLabel: 'System ROM',
  romPages: 0,
  beeper: true,
  psgControls: ['stereo', 'filter'],
  // PSG (AY-3-8910) sound, cassette load, keyboard and OCR. The MSX has no
  // Spectrum-style EAR/rainbow/Kempston activity to indicate.
  soundChip: 'AY-3-8910',
  // The PPI's key-click line (port C bit 7) is a second, 1-bit sound source
  // beside the AY, and a Konami SCC cartridge brings a third through the
  // slot's sound input, so each gets its own Sound-pane volume. The SCC is a
  // line-level source and may be pushed past unity.
  soundDevices: [
    { id: 'beeper', label: 'Key click', volumeSetting: 'beeper-volume' },
    { id: 'psg', label: 'AY-3-8910', volumeSetting: 'psg-volume' },
    { id: 'scc', label: 'Konami SCC (cartridge)', volumeSetting: 'scc-volume', maxVolume: 200 },
  ],
  statusLeds: ['kbd', 'load', 'chip', 'text'],
  keyboardBus: 'ula',
  // A pulse-level recorder (PSG register 14 bit 7, motor relay on PPI port C
  // bit 4) with the BIOS TAPION/TAPIN traps as the fast path for .cas.
  tape: 'deck',
  fastRomLoading: true,
  tapeSound: false,
  tapeExtensions: ['.cas', '.tsx', '.tzx', '.wav', '.zip'],
  // 'tape-tap' downloads what the BIOS has saved to cassette (as .cas).
  saveMenu: ['tape-tap', 'screenshot-png', 'screen-scr', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: false,
  bootDisk: false,
  library: false,
  charset: 'spectrum',
};

const MSX_UI: MachineUiCapabilities = {
  ...COMMON_UI,
  colorMapChoice: MSX_COLOR_MAP_CHOICE,
  // The floppy interface is a cartridge, listed with the peripherals: the Drives
  // pane shows only while it is fitted.
  requires: { builtinDisk: 'msx-floppy' },
  peripherals: MSX_ADD_ONS,
  memoryRegions: [
    { value: 'rom0', label: 'ROM 0' },
    { value: 'rom-firmware', label: 'Data Bank ROM' },
    { value: 'rom-disk', label: 'Disk ROM' },
  ],
};

/** The MSX2 has no colour map to choose: software sets the V9938's palette. Its
 *  disk controller is on the board, with one drive and room for another. */
const MSX2_UI: MachineUiCapabilities = {
  ...COMMON_UI,
  defaultBuiltinDrives: 1,
  peripherals: [],
  memoryRegions: [
    { value: 'rom0', label: 'ROM 0' },
    { value: 'rom-sub', label: 'Sub ROM' },
    { value: 'rom-disk', label: 'Disk ROM' },
  ],
};

/** Descriptor for an MSX model — shared by the registry entry and the machine
 *  instance's own `descriptor` getter. The MSX2's buffer pixels are half as
 *  wide, so that its 512-pixel modes fit the same window. */
export function msxDescriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  const msx2 = isMsxModel(model) && createMsxConfig(model).vdp === 'v9938';
  return {
    kind: 'msx',
    model,
    locale,
    cpuFamily: 'z80',
    screen: msx2
      ? {
        width: MSX2_SCREEN_WIDTH, height: MSX2_SCREEN_HEIGHT, pixelAspectX: 0.5,
        activeWidth: V9938_WIDTH, activeHeight: MSX2_ACTIVE_HEIGHT,
        borderLeft: MSX2_BORDER_LEFT, borderTop: MSX2_BORDER_TOP,
      }
      : {
        width: MSX_SCREEN_WIDTH, height: MSX_SCREEN_HEIGHT, pixelAspectX: 1,
        activeWidth: 256, activeHeight: 192,
        borderLeft: MSX_BORDER_LEFT, borderTop: MSX_BORDER_TOP,
      },
    ui: msx2 ? MSX2_UI : MSX_UI,
  };
}

export const msxEntry = {
  kind: 'msx',
  models: ['hx-10', 'hb-55', 'hb-55p', 'nms-8245'] as const,
  descriptor: msxDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new MsxMachine(model as MsxModel, display);
  },
  romSources(model?: MachineModel, _locale?: MachineLocale) {
    return [createMsxConfig(model !== undefined && isMsxModel(model) ? model : 'hx-10').biosSource];
  },
} satisfies MachineEntry;
