import type { IScreenRenderer } from '@/display/renderer.ts';
import type { MachineDescriptor, MachineEntry, MachineUiCapabilities } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { WIDTH, HEIGHT } from './asic.ts';
import { SamCoupeMachine } from './sam-coupe.ts';
import { ONE_MEG_PAGES } from './memory.ts';
import { isSamCoupeModel } from './models.ts';
import { tapeExtensions } from './services/tape.ts';

const ui: MachineUiCapabilities = {
  hiddenPanes: ['microdrive-panel', 'font-panel', 'sysvar-panel'],
  memoryLayout: true,
  peripherals: [{
    id: 'one-meg', category: 'memory', setting: 'sam-one-meg', fit: 'rebuild',
    label: '1Mb RAM',
    title: 'Fit the One Meg external RAM pack as unit 1. Changing this restarts the SAM.',
  }],
  trace: true,
  accuracy: false,
  builtinDisk: true,
  builtinDrives: 2,
  builtinDriveLabels: ['1', '2'],
  builtinDriveHints: [
    'Space at colour bars, then Page Up (F9) or BOOT',
    'In SAMDOS, type LOAD "d2:filename"',
  ],
  blankDisk: { label: 'Blank 800K MGT', name: 'blank.mgt', create: () => new Uint8Array(819200) },
  joystick: true,
  fixedJoystick: true,
  joystickFireButtons: 1,
  joystickButtonLabels: ['Fire'],
  mouseTypes: [{ id: 'samco', label: 'SAMCo mouse' }],
  cartridge: false,
  systemRomLabel: 'SAM ROM',
  romPages: 0,
  beeper: true,
  psgControls: [],
  soundChip: 'SAA1099',
  soundDevices: [
    { id: 'beeper', label: 'Speaker', volumeSetting: 'beeper-volume' },
    { id: 'psg', label: 'SAA1099', volumeSetting: 'psg-volume' },
  ],
  statusLeds: ['kbd', 'mouse', 'ear', 'load', 'text', 'beep', 'chip', 'dsk'],
  keyboardBus: 'matrix',
  typedCharacters: true,
  tape: 'deck',
  tapeSound: false,
  tapeExtensions,
  saveMenu: ['screenshot-png', 'ram-bin', 'tape-tap'],
  zipPolicy: 'media',
  persistMedia: true,
  bootDisk: false,
  library: false,
  memoryRegions: [
    { value: 'rom0', label: 'ROM0' }, { value: 'rom1', label: 'ROM1' },
    ...Array.from({ length: ONE_MEG_PAGES }, (_, i) => ({
      value: 'ext' + i, label: 'External ' + i, needs: 'sam-one-meg', ram: true,
    })),
  ],
  charset: 'spectrum',
};

export function samDescriptor(model: MachineModel): MachineDescriptor {
  return {
    kind: 'sam-coupe', model, locale: 'uk', cpuFamily: 'z80',
    screen: {
      width: WIDTH, height: HEIGHT, pixelAspectX: 0.5,
      activeWidth: 512, activeHeight: 192, borderLeft: 56, borderTop: 48,
    },
    ui,
  };
}

export const samCoupeEntry = {
  kind: 'sam-coupe',
  models: ['sam-coupe-256', 'sam-coupe-512'] as const,
  descriptor: samDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    if (!isSamCoupeModel(model)) throw new Error('Unknown SAM Coupé model');
    return new SamCoupeMachine(model, display);
  },
  romSources() { return ['mgt/sam30-plc.rom']; },
  detectModelForRom(data: Uint8Array, current: MachineModel) {
    return isSamCoupeModel(current) && data.length === 0x8000 ? current : null;
  },
} satisfies MachineEntry;
