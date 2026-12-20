import type { MachineServices, MemoryMapSnapshot } from '@/machines/machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import { fixedDrive } from '@/media/floppy/floppy-sound.ts';
import { SamDisks } from './disks.ts';
import type { SamCoupeMachine } from '../sam-coupe.ts';

const profile = fixedDrive('3.5inch');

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
  const disks = new SamDisks(m);
  return {
    roms: new SingleRomService(m, () => m.host),
    input: m.keyboard,
    debug: new Z80DebugService(m),
    inspect: { memoryMap: () => memoryMap(m) },
    disks, media: disks, tape: null, snapshots: null,
    probe: {
      diskImageForSlot: slot => m.drives[slot]?.image ?? null,
      frameTick(out) {
        // Deliver at most one format event per UI frame.
        if (m.drives[0].takeFormatted()) out.formattedSlot = 0;
        else if (m.drives[1].takeFormatted()) out.formattedSlot = 1;
      },
      sample(out) {
        out.keyboard = m.keyboardRead ? 1 : 0;
        out.beeper = m.speakerChanged ? 1 : 0;
        out.tracingActive = m.traceActive;
        out.joystick = out.mouse = out.tapeIn = out.tapeLoad = out.videoFx = 0;
        out.psg = m.sound.active ? 1 : 0;
        out.disk = m.diskAccess ? 1 : 0;
        out.tapeTurbo = m.diskLoading;
        out.tapeLoaded = out.tapePlaying = out.tapeFinished = out.fastRomLoading = false;
        out.tapePaused = true;
        out.tapePosition = out.mdvCount = out.mdvMotorMask = 0;
        out.casBlock = -1;
        out.columns = out.replayFrame = out.replayTotal = 0;
        out.floppySlot = m.lastDrive;
        out.floppyProfile = profile();
        out.floppyMotor = m.drives[m.lastDrive].motorOn;
        out.floppyTrack = m.drives[m.lastDrive].track;
        out.driveLed.fill(-1);
        out.driveTrack.fill(0);
        out.driveDirty.fill(0);
        out.driveSector.fill(-1);
        out.mdvSector.fill(-1);
        for (let i = 0; i < 2; i++) {
          const d = m.drives[i];
          out.driveLed[i] = !d.motorOn ? 0 : !d.busy ? 1 : d.writing ? 3 : 2;
          out.driveTrack[i] = d.track;
          out.driveSector[i] = d.busy ? d.sector : -1;
          out.driveDirty[i] = d.dirty ? 1 : 0;
        }
      },
    },
  };
}
