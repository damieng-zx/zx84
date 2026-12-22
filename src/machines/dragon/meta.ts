import type { MachineModel } from '@/models.ts';
import type { MachineDescriptor } from '@/machines/machine.ts';
import {
  SAM_ACTIVE_HEIGHT, SAM_ACTIVE_WIDTH, SAM_BORDER_LEFT, SAM_BORDER_TOP,
  SAM_PIXEL_ASPECT_X, SAM_SCREEN_HEIGHT, SAM_SCREEN_WIDTH,
} from '@/machines/shared/sam/constants.ts';

export const DRAGON_DRIVE_LABELS = ['Drive 1', 'Drive 2', 'Drive 3', 'Drive 4'] as const;

const dragonDescriptor: MachineDescriptor = {
  kind: 'dragon',
  model: 'dragon32',
  locale: 'uk',
  cpuFamily: 'm6809',
  screen: {
    width: SAM_SCREEN_WIDTH, height: SAM_SCREEN_HEIGHT, pixelAspectX: SAM_PIXEL_ASPECT_X,
    activeWidth: SAM_ACTIVE_WIDTH, activeHeight: SAM_ACTIVE_HEIGHT,
    borderLeft: SAM_BORDER_LEFT, borderTop: SAM_BORDER_TOP,
  },
  ui: {
    hiddenPanes: ['microdrive-panel', 'mouse-panel', 'sysvar-panel', 'font-panel'],
    memoryLayout: true, memoryMappedIo: true, memoryRegions: [],
    trace: true, traceModes: ['full', 'portio'], accuracy: false,
    builtinDisk: true, bootDisk: false, builtinDrives: 4,
    builtinDriveLabels: DRAGON_DRIVE_LABELS,
    requires: { builtinDisk: 'dragon-fdc' },
    peripherals: [{
      id: 'fdc', label: 'DragonDOS 1.0', category: 'storage', setting: 'dragon-fdc', fit: 'live',
      title: 'Fit the WD2797 disk controller and drives 1–4. This replaces the cartridge and power-cycles the Dragon.',
      romFailId: 'dragondos',
    }],
    joystick: true, fixedJoystick: true, joystickFireButtons: 1, mouseTypes: [],
    cartridge: true, systemRomLabel: 'Dragon 32 BASIC (16K)', romPages: 0,
    beeper: false, soundDevices: [], psgControls: [],
    statusLeds: ['kbd', 'ear', 'load', 'dsk', 'text'], keyboardBus: 'matrix',
    tape: 'deck', tapeSound: false, tapeExtensions: ['.cas', '.wav', '.zip'],
    saveMenu: ['tape-tap', 'screenshot-png', 'ram-bin'],
    zipPolicy: 'media', persistMedia: false, library: false, charset: 'spectrum',
  },
};

const dragon64Descriptor: MachineDescriptor = {
  ...dragonDescriptor, model: 'dragon64',
  ui: { ...dragonDescriptor.ui, systemRomLabel: 'Dragon 64 BASIC (2 × 16K)' },
};

function ntscVariant(pal: MachineDescriptor): MachineDescriptor {
  return {
    ...pal, locale: 'us',
    ui: {
      ...pal.ui,
      colorMapChoice: {
        setting: 'dragon-artifact',
        options: [
          { value: 'red-blue', label: 'Artifacts: red first', title: 'Show left-lit pixel pairs in red in PMODE 4' },
          { value: 'blue-red', label: 'Artifacts: blue first', title: 'Reverse the NTSC colour phase in PMODE 4' },
          { value: 'off', label: 'No artifacts', title: 'Show the original buff and black pixels' },
        ],
      },
    },
  };
}

const ntsc32 = ntscVariant(dragonDescriptor);
const ntsc64 = ntscVariant(dragon64Descriptor);

export function dragonDescriptorFor(model: MachineModel, ntsc: boolean): MachineDescriptor {
  if (model === 'dragon64') return ntsc ? ntsc64 : dragon64Descriptor;
  return ntsc ? ntsc32 : dragonDescriptor;
}
