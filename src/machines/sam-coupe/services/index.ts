import type { MachineServices, MemoryMapSnapshot } from '@/machines/machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import type { SamCoupeMachine } from '../sam-coupe.ts';

function memoryMap({ memory, asic }: SamCoupeMachine): MemoryMapSnapshot {
  const ranges = ['0000-3FFF', '4000-7FFF', '8000-BFFF', 'C000-FFFF'];
  return {
    slots: [3, 2, 1, 0].map(slot => {
      const page = memory.pages[slot];
      const screen = page === asic.page || (asic.mode >= 3 && page === asic.page + 1);
      return {
        range: ranges[slot],
        read: page >= 0 ? 'RAM ' + page : page === -3 ? 'Unmapped' : 'ROM' + (-1 - page),
        write: memory.writable[slot] ? undefined : 'Disabled',
        flags: screen ? ['screen'] : [],
      };
    }),
    registers: [
      { name: 'LMPR', value: memory.lmpr.toString(16) },
      { name: 'HMPR', value: memory.hmpr.toString(16) },
      { name: 'VMPR', value: asic.vmpr.toString(16) },
    ],
  };
}

export function samServices(m: SamCoupeMachine): MachineServices {
  return {
    roms: new SingleRomService(m, () => m.host),
    input: m.keyboard,
    debug: new Z80DebugService(m),
    inspect: { memoryMap: () => memoryMap(m) },
    disks: null, tape: null, snapshots: null,
    media: {
      accepts: () => [],
      async mount() { return { ok: false, message: 'SAM media support is unavailable' }; },
    },
    probe: {
      sample(out) {
        out.keyboard = m.keyboardRead ? 1 : 0;
        out.beeper = m.speakerChanged ? 1 : 0;
        out.tracingActive = m.traceActive;
        out.joystick = out.mouse = out.tapeIn = out.tapeLoad = out.psg = out.videoFx = out.disk = 0;
        out.tapeTurbo = out.tapeLoaded = out.tapePlaying = out.tapeFinished = out.fastRomLoading = false;
        out.tapePaused = true;
        out.tapePosition = out.mdvCount = out.mdvMotorMask = 0;
        out.casBlock = out.floppySlot = out.floppyProfile = -1;
        out.columns = out.replayFrame = out.replayTotal = out.floppyTrack = 0;
        out.floppyMotor = false;
        out.formattedSlot = -1;
        out.driveLed.fill(-1);
        out.driveTrack.fill(0);
        out.driveDirty.fill(0);
        out.driveSector.fill(-1);
        out.mdvSector.fill(-1);
      },
    },
  };
}
