/**
 * Assembles the Atari service surface — the only way the shell, UI and MCP
 * server reach the machine's internals.
 *
 * Two drives (D1:/D2:, of the selected model) and the program recorder are
 * served through the native SIO fast path. Snapshots are zx84's own `.a8state`
 * (snapshots/atari-state.ts); no other emulator's format is read or written.
 * The 5200 has no serial bus, so it offers neither drives nor a recorder.
 */

import { M6502DebugService } from '@/debug/m6502/service.ts';
import type { MachineServices } from '@/machines/machine.ts';
import { NativeSnapshotService } from '@/machines/shared/native-state.ts';
import type { AtariMachine } from '../atari-machine.ts';
import { ATARI_STATE } from '../snapshots/atari-state.ts';
import type { AtariDiskService } from './disks.ts';
import { AtariFrameProbe } from './frame-probe.ts';
import { AtariInspection } from './inspect.ts';
import { AtariInputService } from './input.ts';
import { AtariMediaService } from './media.ts';
import { Atari5200MediaService } from './media-5200.ts';
import { AtariRomService } from './roms.ts';
import { AtariTapeService } from './tape.ts';

export interface AtariServices extends MachineServices {
  readonly media: AtariMediaService | Atari5200MediaService;
  readonly roms: AtariRomService;
  readonly tape: AtariTapeService | null;
  readonly disks: AtariDiskService | null;
  readonly snapshots: NativeSnapshotService;
  readonly input: AtariInputService;
  readonly probe: AtariFrameProbe;
  readonly inspect: AtariInspection;
}

export function createAtariServices(machine: AtariMachine): AtariServices {
  const roms = new AtariRomService(machine, () => machine.host);
  const console = machine.controllers !== null;
  const tape = console ? null : new AtariTapeService(machine);
  return {
    media: tape ? new AtariMediaService(roms, machine.drives, tape, machine) : new Atari5200MediaService(roms, machine),
    roms,
    disks: console ? null : machine.drives,
    tape,
    snapshots: new NativeSnapshotService(ATARI_STATE, machine, () => machine.host),
    input: new AtariInputService(machine),
    probe: new AtariFrameProbe(machine),
    inspect: new AtariInspection(machine),
    debug: new M6502DebugService(machine),
  };
}
