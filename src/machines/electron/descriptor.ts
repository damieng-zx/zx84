/**
 * Acorn Electron descriptor — pure metadata plus the machine factory.
 *
 * Imported only by `registry.ts`; stays headless-safe (no solid-js, no reactive
 * state) because the MCP server, Node tests and the headless harness import it.
 */

import type { IScreenRenderer } from '@/display/renderer.ts';
import type {
  MachineDescriptor, MachineEntry, MachineLocale, MachineUiCapabilities,
} from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';
import { ACORN_UI } from '@/machines/shared/acorn/ui-capabilities.ts';
import type { ElectronModel } from './models.ts';
import { ElectronMachine } from './electron-machine.ts';
import { ELECTRON_ADD_ONS } from './add-ons.ts';
import {
  ELECTRON_ACTIVE_HEIGHT, ELECTRON_ACTIVE_WIDTH, ELECTRON_BORDER_LEFT, ELECTRON_BORDER_TOP,
  ELECTRON_PIXEL_ASPECT_X, ELECTRON_SCREEN_HEIGHT, ELECTRON_SCREEN_WIDTH,
} from './constants.ts';

const ELECTRON_UI: MachineUiCapabilities = {
  ...ACORN_UI,
  // The Plus 3's disc drives, and the Plus 1's cartridge slot and analogue port,
  // are Hardware-pane peripherals: the capabilities are declared here and the
  // panes show them only while the matching setting is on.
  requires: { builtinDisk: 'electron-plus3', cartridge: 'electron-plus1', joystick: 'electron-plus1' },
  cartridge: true,
  systemRomLabel: 'OS + BASIC ROM',
  // The ULA's 1-bit speaker; nothing to balance it against.
  beeper: true,
  psgControls: [],
  statusLeds: ['kbd', 'load', 'dsk', 'beep', 'text'],
  peripherals: ELECTRON_ADD_ONS,
  // 'tape-tap' downloads whatever the OS has SAVEd to the cassette port (.uef);
  // 'printer-txt' what was sent to the Plus 1's printer port.
  saveMenu: ['tape-tap', 'printer-txt', 'screenshot-png', 'ram-bin'],
};

export function electronDescriptor(
  model: MachineModel,
  locale: MachineLocale = 'uk',
): MachineDescriptor {
  return {
    kind: 'electron',
    model,
    locale,
    cpuFamily: 'm6502',
    screen: {
      width: ELECTRON_SCREEN_WIDTH,
      height: ELECTRON_SCREEN_HEIGHT,
      // The 640-pixel modes put two buffer pixels in the width of one TV
      // scanline's worth of height: show them at half width (1x = 384×288).
      pixelAspectX: ELECTRON_PIXEL_ASPECT_X,
      activeWidth: ELECTRON_ACTIVE_WIDTH,
      activeHeight: ELECTRON_ACTIVE_HEIGHT,
      borderLeft: ELECTRON_BORDER_LEFT,
      borderTop: ELECTRON_BORDER_TOP,
    },
    ui: ELECTRON_UI,
  };
}

export const electronEntry = {
  kind: 'electron',
  models: ['electron'] as const,
  descriptor: electronDescriptor,
  create(model: MachineModel, display: IScreenRenderer | null) {
    return new ElectronMachine(model as ElectronModel, display);
  },
  // Concatenated in the order ElectronMemory.loadRom expects: 16K BASIC, then
  // the 16K OS — the layout of the Electron's single 32K mask ROM.
  romSources() {
    return ['electron/basic.rom', 'electron/os.rom'];
  },
} satisfies MachineEntry;
