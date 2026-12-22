/**
 * TRS-80 Color Computer descriptors: pure metadata, headless-safe (no
 * solid-js, no reactive state). The machines import this; the registry's entry
 * (descriptor.ts) adds the factory.
 */

import type {
  MachineDescriptor, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { cocoModelInfo } from './models.ts';
import { COCO3_ADD_ONS, COCO_ADD_ONS } from './add-ons.ts';
import {
  COCO3_BORDER_TOP, COCO3_NARROW_BORDER_LEFT, COCO3_PIXEL_ASPECT_X,
  COCO3_SCREEN_HEIGHT, COCO3_SCREEN_WIDTH,
  COCO_ACTIVE_HEIGHT, COCO_ACTIVE_WIDTH, COCO_BORDER_LEFT, COCO_BORDER_TOP,
  COCO_PIXEL_ASPECT_X, COCO_SCREEN_HEIGHT, COCO_SCREEN_WIDTH,
} from './constants.ts';

const COCO_UI: MachineUiCapabilities = {
  hiddenPanes: ['microdrive-panel', 'mouse-panel', 'sysvar-panel', 'font-panel'],
  // The SAM's map (services/inspect.ts).
  memoryLayout: true,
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
  statusLeds: ['kbd', 'ear', 'load', 'dsk', 'text'],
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

/** The CoCo 3: the GIME's monitor choice instead of the 6847's artifacts. */
const COCO3_UI: MachineUiCapabilities = {
  ...COCO_UI,
  peripherals: COCO3_ADD_ONS,
  colorMapChoice: {
    setting: 'coco3-monitor',
    options: [
      { value: 'cmp', label: 'Composite TV', title: 'Palette values as a television shows them (Super Extended BASIC starts in these colours)' },
      { value: 'rgb', label: 'RGB monitor', title: 'Palette values as the CM-8 RGB monitor shows them' },
    ],
  },
};

/** Where the CoCo 3's picture sits in its 768 × 244 frame this field: the
 *  CoCo 1/2 modes and the 512-wide GIME modes 128 pixels in, the 640-wide ones
 *  64; the body 192, 200 or 225 lines below a 25, 23 or 8-line top border. */
export interface Coco3Picture {
  readonly left: number;
  readonly width: number;
  readonly top: number;
  readonly height: number;
}

const COCO3_DEFAULT_PICTURE: Coco3Picture = {
  left: COCO3_NARROW_BORDER_LEFT, width: 512, top: COCO3_BORDER_TOP, height: COCO_ACTIVE_HEIGHT,
};

export function cocoDescriptor(
  model: MachineModel,
  _locale: MachineLocale = 'us',
  picture: Coco3Picture = COCO3_DEFAULT_PICTURE,
): MachineDescriptor {
  const coco3 = model === 'coco3';
  return {
    kind: 'coco',
    model,
    locale: 'us',
    cpuFamily: 'm6809',
    screen: coco3 ? {
      width: COCO3_SCREEN_WIDTH,
      height: COCO3_SCREEN_HEIGHT,
      pixelAspectX: COCO3_PIXEL_ASPECT_X,
      activeWidth: picture.width,
      activeHeight: picture.height,
      borderLeft: picture.left,
      borderTop: picture.top,
    } : {
      width: COCO_SCREEN_WIDTH,
      height: COCO_SCREEN_HEIGHT,
      pixelAspectX: COCO_PIXEL_ASPECT_X,
      activeWidth: COCO_ACTIVE_WIDTH,
      activeHeight: COCO_ACTIVE_HEIGHT,
      borderLeft: COCO_BORDER_LEFT,
      borderTop: COCO_BORDER_TOP,
    },
    ui: { ...(coco3 ? COCO3_UI : COCO_UI), systemRomLabel: cocoModelInfo(model).romLabel },
  };
}
