/**
 * Singleton state for the MCP server.
 *
 * `state.spec`/`state.model`/`state.romData` are populated by `initMachine()`
 * — call (and await) it before touching the singletons.
 *
 * Concrete-machine narrowing lives in `./concrete.ts` (the single sanctioned
 * module); everything here is machine-blind.
 */

import type { Machine, MachineLocale } from '../src/machines/machine.ts';
import { entryForModel } from '../src/machines/registry.ts';
import type { MachineModel } from '../src/models.ts';
import type { AtariFirmware } from '../src/machines/atari/models.ts';
import { SymbolTable } from '../src/debug/symbols.ts';
import { fetchROM, fetchBootCartridge } from './rom-fetch.ts';
import { wireFdcLog } from './fdc-log.ts';
import { installTrapHook } from './traps.ts';
import { applyHeadlessKnobs } from './concrete.ts';
import { createMcpHost } from './host.ts';
import { hex16 as h16 } from '../src/utils/hex.ts';

interface State {
  model: MachineModel;
  /** Machine locale. TV-standard models use 'us' for NTSC, the NC150 its language. */
  locale?: MachineLocale;
  spec: Machine;
  romData: Uint8Array;
}

// Populated by initMachine(); consumers must await initMachine before access.
export const state = {} as State;

/** Session-wide choices made on the command line. They outlive the machine:
 *  every machine `initMachine` builds, including through the `model` tool,
 *  gets them. */
export const session = {
  /** `--fast`: draw each frame once at its end and mix no audio. Neither
   *  reaches the program, so timing and memory are those of a normal run;
   *  only mid-frame raster effects are missing from the picture. */
  fast: false,
};

export const symbols = new SymbolTable();

export interface InitMachineOptions {
  /** Dragon 32 disk controller cartridge. */
  dragonDos?: boolean;
  /** SAM Coupé internal RAM. Defaults to 512K. */
  samRam?: '256k' | '512k';
  atariVbxe?: 'none' | 'd640' | 'd740';
  /** Whose OS and BASIC (or 5200 BIOS) an Atari starts with; the model's
   *  default when absent. */
  atariFirmware?: AtariFirmware;
  /** Build the machine for this locale. TV-standard models default to PAL, the
   *  NC150 to English. */
  locale?: MachineLocale;
  /** ZX80/ZX81 RAM pack. Ignored by other machine families. */
  zx8x16kRam?: boolean;
  /** ZX81 user-defined character RAM mapped at $3000-$3FFF. */
  zx81UdgRam?: boolean;
  /** ZX81 128-character UDG board mapped at $3000. */
  zx81Udg128Ram?: boolean;
  /** ZX81 refresh-readable WRX bitmap RAM mapped at $2000-$3FFF. */
  zx81WrxHires?: boolean;
  /** ZX81 Memotech high-resolution graphics board. */
  zx81MemotechHrg?: boolean;
  /** ZX81 QuickSilva high-resolution graphics board. */
  zx81QuickSilvaHrg?: boolean;
  /** Acorn Electron Plus 1 (cartridges, printer, analogue sticks). Fitted at
   *  build time, so changing it rebuilds the machine. */
  electronPlus1?: boolean;
  /** Acorn Electron Plus 3 (WD1770 disc interface + ADFS). */
  electronPlus3?: boolean;
  /** The Plus 3's drives run the ACP 1770 DFS instead of ADFS (needs the Plus 3). */
  electronDfs?: boolean;
}

export async function initMachine(m: MachineModel, options: InitMachineOptions = {}): Promise<string> {
  // Tear down the machine being replaced (headless this just cancels timers
  // and closes audio/turbo plumbing) — including when a mount triggered this
  // rebuild via host.requestModel, mid-mount on the OLD machine; its service
  // returns needsReplay immediately afterwards and touches nothing more.
  state.spec?.destroy();
  state.model = m;
  state.romData = await fetchROM(m, options.atariFirmware, options.locale);
  // Machines with no on-board ROM (CPC Plus / GX4000) have empty romSources and
  // boot from a hidden default cartridge instead; fetch it via the generic
  // entry hook and install it as the boot image (loadROM routes a .CPR through
  // memory.loadCartridge). Mirrors the shell's applyBootCartridge.
  if (state.romData.length === 0) {
    const cartSource = entryForModel(m).bootCartridgeSource?.(m);
    if (cartSource) state.romData = await fetchBootCartridge(cartSource);
  }
  state.locale = options.locale;
  const create = await entryForModel(m).load();
  const machine = create(m, null, options.locale);
  machine.attachHost(createMcpHost());
  const ramNote = await applyHeadlessKnobs(machine, options);
  machine.services.roms.installSystemRom(state.romData);
  machine.reset();
  state.spec = machine;
  wireFdcLog(state.spec);
  installTrapHook(state.spec);
  return `Machine ready: ${m.toUpperCase()}${ramNote} PC=${h16(state.spec.services.debug.pc)}`;
}
