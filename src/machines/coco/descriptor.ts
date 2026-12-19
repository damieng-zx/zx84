/**
 * TRS-80 Color Computer descriptor — pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no reactive
 * state).
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { cocoModelInfo, type CocoModel } from './models.ts';
import { CocoMachine } from './coco-machine.ts';
import { COCO_ADD_ONS } from './add-ons.ts';
import {
  COCO_ACTIVE_HEIGHT, COCO_ACTIVE_WIDTH, COCO_BORDER_LEFT, COCO_BORDER_TOP,
  COCO_PIXEL_ASPECT_X, COCO_ROM_CHIP_SIZE, COCO_SCREEN_HEIGHT, COCO_SCREEN_WIDTH,
} from './constants.ts';

const COCO_UI: MachineUiCapabilities = {
  // No BASIC token table for the listing panes yet.
  hiddenPanes: [
    'microdrive-panel', 'mouse-panel', 'sysvar-panel', 'font-panel', 'banks-panel',
    'basic-panel', 'basic-vars-panel',
  ],
  memoryLayout: false,
  // NTSC artifact colours in PMODE 4: which subcarrier phase the machine came
  // up in (a real CoCo picks one at power-on), or none.
  colorMapChoice: {
    setting: 'coco-artifact',
    options: [
      { value: 'red-blue', label: 'Artifacts: red first', title: 'NTSC artifact colours in PMODE 4, in the phase most games ask for' },
      { value: 'blue-red', label: 'Artifacts: blue first', title: 'NTSC artifact colours in PMODE 4, in the other phase (reset on a real CoCo until it is red)' },
      { value: 'off', label: 'No artifacts', title: 'PMODE 4 as plain buff and black pixels, as an RGB monitor would show it' },
    ],
  },
  trace: true,
  traceModes: ['full', 'portio'],
  accuracy: false,
  // Drives 0-3 on the FD-500 disk controller, a Peripherals-pane option: the
  // Drives pane shows only while it is fitted.
  builtinDisk: true,
  requires: { builtinDisk: 'coco-fdc' },
  builtinDrives: 4,
  builtinDriveLabels: ['Drive 0', 'Drive 1', 'Drive 2', 'Drive 3'],
  peripherals: COCO_ADD_ONS,
  // Two fixed analogue joystick ports, one fire button each: player 1 is the
  // right joystick (JOYSTK(0) and (1)), player 2 the left.
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 1,
  mouseTypes: [],
  cartridge: true,
  systemRomLabel: 'System ROM',
  romPages: 0,
  beeper: false,
  soundDevices: [],
  psgControls: [],
  statusLeds: ['kbd', 'dsk'],
  keyboardBus: 'matrix',
  tapeSound: false,
  tapeExtensions: ['.cas', '.wav', '.zip'],
  // 'tape-tap' downloads what the machine wrote to the cassette, as a .cas.
  saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
  zipPolicy: 'media',
  persistMedia: false,
  bootDisk: false,
  library: false,
  memoryRegions: [],
  charset: 'spectrum',
  memoryMappedIo: true,
};

export function cocoDescriptor(
  model: MachineModel,
  _locale: MachineLocale = 'us',
): MachineDescriptor {
  return {
    kind: 'coco',
    model,
    locale: 'us',
    cpuFamily: 'm6809',
    screen: {
      width: COCO_SCREEN_WIDTH,
      height: COCO_SCREEN_HEIGHT,
      pixelAspectX: COCO_PIXEL_ASPECT_X,
      activeWidth: COCO_ACTIVE_WIDTH,
      activeHeight: COCO_ACTIVE_HEIGHT,
      borderLeft: COCO_BORDER_LEFT,
      borderTop: COCO_BORDER_TOP,
    },
    ui: { ...COCO_UI, systemRomLabel: cocoModelInfo(model).romLabel },
  };
}

/** Color BASIC's reset vector ($BFFE in the chip) points into its own ROM. */
function basicResetInRom(data: Uint8Array, offset: number): boolean {
  const vec = (data[offset + 0x1FFE] << 8) | data[offset + 0x1FFF];
  return vec >= 0xA000 && vec < 0xC000;
}

export const cocoEntry = {
  kind: 'coco',
  models: ['coco2', 'coco2b'] as const,
  descriptor: cocoDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new CocoMachine(model as CocoModel, display);
  },
  romSources(model: MachineModel) {
    return [...cocoModelInfo(model).romSources];
  },
  /** Extended Color BASIC (its "EX" signature at $8000) followed by Color
   *  BASIC, or Color BASIC alone; either way the 6809 reset vector at the
   *  top of Color BASIC points into it. */
  detectModelForRom(data: Uint8Array, current: MachineModel): MachineModel | null {
    const chip = COCO_ROM_CHIP_SIZE;
    const keep = current === 'coco2' || current === 'coco2b' ? current : 'coco2';
    if (data.length === chip * 2 && data[0] === 0x45 && data[1] === 0x58 && basicResetInRom(data, chip)) return keep;
    if (data.length === chip && basicResetInRom(data, 0) && data[0] === 0xA1) return keep;
    return null;
  },
} satisfies MachineEntry;
