/**
 * MSX registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { isMsxModel, type MsxModel } from './models.ts';
import { createMsxConfig } from './config.ts';
import { MsxMachine } from './msx-machine.ts';
import { MSX_ADD_ONS } from './add-ons.ts';
import {
  MSX_SCREEN_WIDTH, MSX_SCREEN_HEIGHT, MSX_BORDER_LEFT, MSX_BORDER_TOP,
} from './constants.ts';

const MSX_UI: MachineUiCapabilities = {
  // No system-variables view (only the Spectrum contributes one).
  hiddenPanes: ['sysvar-panel'],
  memoryLayout: true,
  trace: true,
  colorMapChoice: {
    setting: 'msx-color-map',
    options: [
      { value: 'pal', label: 'PAL' },
      { value: 'ntsc', label: 'NTSC' },
    ],
  },
  accuracy: false,
  frameBlendHint: 'sprites flickered to show more than four on a line',
  // The floppy interface is a Hardware-pane option: the Drives pane shows only
  // while it is fitted (see the `requires` gate below).
  builtinDisk: true,
  requires: { builtinDisk: 'msx-floppy' },
  builtinDrives: 2,
  joystick: true,
  fixedJoystick: true,
  mouseTypes: [],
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
  peripherals: MSX_ADD_ONS,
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
  memoryRegions: [
    { value: 'rom0', label: 'ROM 0' },
    { value: 'rom-firmware', label: 'Data Bank ROM' },
    { value: 'rom-disk', label: 'Disk ROM' },
  ],
  charset: 'spectrum',
};

/** Descriptor for an MSX model — shared by the registry entry and the machine
 *  instance's own `descriptor` getter. */
export function msxDescriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  return {
    kind: 'msx',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: MSX_SCREEN_WIDTH, height: MSX_SCREEN_HEIGHT, pixelAspectX: 1,
      activeWidth: 256, activeHeight: 192,
      borderLeft: MSX_BORDER_LEFT, borderTop: MSX_BORDER_TOP,
    },
    ui: MSX_UI,
  };
}

export const msxEntry = {
  kind: 'msx',
  models: ['hx-10', 'hb-55', 'hb-55p'] as const,
  descriptor: msxDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new MsxMachine(model as MsxModel, display);
  },
  romSources(model?: MachineModel, _locale?: MachineLocale) {
    return [createMsxConfig(model !== undefined && isMsxModel(model) ? model : 'hx-10').biosSource];
  },
} satisfies MachineEntry;
