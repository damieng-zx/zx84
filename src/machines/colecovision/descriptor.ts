/**
 * Colecovision registry entry — pure metadata + factory.
 * Imported only by `machines/registry.ts`; must stay headless-safe.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import type { ColecovisionModel } from './models.ts';
import { COLECOVISION_ADD_ONS } from './add-ons.ts';
import { ColecovisionMachine } from './colecovision-machine.ts';
import {
  CV_SCREEN_WIDTH, CV_SCREEN_HEIGHT, CV_BORDER_LEFT, CV_BORDER_TOP,
} from './constants.ts';

const CV_UI: MachineUiCapabilities = {
  // A console with no keyboard bus, BASIC, system variables, tape or disk. The
  // Keyboard pane shows the first controller's keypad.
  hiddenPanes: [
    'microdrive-panel', 'sysvar-panel', 'font-panel', 'banks-panel',
    'basic-panel', 'basic-vars-panel', 'tape-panel', 'drive-panel',
  ],
  memoryLayout: false,
  trace: true,
  // No colour choice: the model's VDP (TMS9928A/TMS9929A) fixes the colours.
  accuracy: false,
  frameBlendHint: 'sprites flickered to show more than four on a line',
  builtinDisk: false,
  joystick: true,
  fixedJoystick: true,
  // The Super Action Controller's purple and blue buttons are the last two.
  joystickFireButtons: 4,
  joystickButtonLabels: ['L', 'R', 'P', 'B'],
  mouseTypes: [{ id: 'spinner', label: 'Roller, ball or wheel' }],
  cartridge: true,
  systemRomLabel: 'BIOS ROM',
  romPages: 0,
  beeper: false,             // PSG only — the beeper half of the mixer is muted
  psgControls: ['filter'],
  soundChip: 'SN76489AN',
  statusLeds: ['chip', 'text'],
  peripherals: COLECOVISION_ADD_ONS,
  keyboardBus: 'matrix',     // hand controllers, not a keyboard bus
  // No cassette hardware — no `tape` capability, no tape extensions.
  tapeSound: false,
  tapeExtensions: [],
  saveMenu: ['screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: false,
  bootDisk: false,
  library: false,
  memoryRegions: [{ value: 'bios', label: 'BIOS ROM' }],
  charset: 'spectrum',
};

/** Descriptor for the Colecovision — shared by the registry entry and the
 *  machine instance's own `descriptor` getter. */
export function colecovisionDescriptor(model: MachineModel, locale: MachineLocale = 'uk'): MachineDescriptor {
  return {
    kind: 'colecovision',
    model,
    locale,
    cpuFamily: 'z80',
    screen: {
      width: CV_SCREEN_WIDTH, height: CV_SCREEN_HEIGHT, pixelAspectX: 1,
      activeWidth: 256, activeHeight: 192,
      borderLeft: CV_BORDER_LEFT, borderTop: CV_BORDER_TOP,
    },
    ui: CV_UI,
  };
}

export const colecovisionEntry = {
  kind: 'colecovision',
  models: ['colecovision', 'colecovision-pal'] as const,
  descriptor: colecovisionDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new ColecovisionMachine(model as ColecovisionModel, display);
  },
  /** Both BIOSes start `LD SP,nnnn`, have a JP at the NMI vector, and give
   *  their field rate at 0x0069. */
  detectModelForRom(data: Uint8Array): MachineModel | null {
    if (data.length !== 0x2000 || data[0] !== 0x31 || data[0x66] !== 0xC3) return null;
    return data[0x69] === 60 ? 'colecovision' : data[0x69] === 50 ? 'colecovision-pal' : null;
  },
  romSources(model: MachineModel, _locale?: MachineLocale) {
    return [model === 'colecovision-pal' ? 'colecovision/pal-bios.rom' : 'colecovision/ntsc-bios.rom'];
  },
} satisfies MachineEntry;
