import type { MachineServices, MemoryMapSnapshot } from '@/machines/machine.ts';
import { Z80DebugService } from '@/debug/z80/service.ts';
import { SingleRomService } from '@/machines/shared/single-rom-service.ts';
import { fixedDrive } from '@/media/floppy/floppy-sound.ts';
import { SamSnapshots, samState } from '../snapshots/state.ts';
import { EXTERNAL_SLOT } from '../memory.ts';
import { SamDisks } from './disks.ts';
import { isTape, SamTape, tapeExtensions } from './tape.ts';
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
        read: page === EXTERNAL_SLOT ? 'External ' + (memory.externalPages[slot - 2] & 63)
          : page >= 0 ? 'RAM ' + page : page === -3 ? 'Unmapped' : 'ROM' + (-1 - page),
        write: memory.writable[slot] ? undefined : 'Disabled',
        flags: screen ? ['screen'] : [],
      };
    }),
    registers: [
      { name: 'LMPR', value: memory.lmpr.toString(16) },
      { name: 'HMPR', value: memory.hmpr.toString(16) },
      { name: 'VMPR', value: asic.vmpr.toString(16) },
      ...(memory.expanded ? [
        { name: 'EXT C', value: memory.externalPages[0].toString(16) },
        { name: 'EXT D', value: memory.externalPages[1].toString(16) },
      ] : []),
    ],
  };
}

export function samServices(m: SamCoupeMachine): MachineServices {
  const disks = new SamDisks(m);
  const { cassette } = m;
  const { deck } = cassette;
  const tape = new SamTape(cassette);
  const snapshots = new SamSnapshots(m);
  return {
    roms: new SingleRomService(m, () => m.host),
    input: m.keyboard,
    debug: new Z80DebugService(m),
    inspect: {
      memoryMap: () => memoryMap(m),
      basicListing: () => m.inspection.listing(),
      basicVars: () => m.inspection.variables(),
    },
    disks, tape, snapshots,
    media: {
      accepts: () => [
        ...disks.accepts(), ...tapeExtensions.map(ext => ({ ext, target: 'tape' })),
        { ext: samState.ext, target: 'snapshot' },
      ],
      async mount(data, name, target) {
        if (target === 'snapshot' || (!target && name.toLowerCase().endsWith(samState.ext))) {
          const result = await snapshots.apply(data, name);
          if (!result.ok) return result;
          return { ...result, target: 'snapshot', replay: result.needsReplay, mediaChanged: !result.needsReplay };
        }
        if (target === 'tape' || (!target && isTape(name))) return tape.mount(data, name);
        return disks.mount(data, name, target);
      },
    },
    probe: {
      transcribe: m.inspection,
      diskImageForSlot: slot => m.drives[slot]?.image ?? null,
      frameTick(out) {
        if (cassette.rewindPending) {
          tape.rewind();
          deck.paused = true;
        }
        // Deliver at most one format event per UI frame.
        if (m.drives[0].takeFormatted()) out.formattedSlot = 0;
        else if (m.drives[1]?.takeFormatted()) out.formattedSlot = 1;
      },
      sample(out) {
        out.keyboard = m.keyboardRead ? 1 : 0;
        out.beeper = m.speakerChanged ? 1 : 0;
        out.tracingActive = m.traceActive;
        out.joystick = m.keyboard.joystickActive ? 1 : 0;
        out.mouse = m.mouse.sampled ? 1 : 0;
        out.videoFx = 0;
        out.tapeIn = cassette.sampled ? 1 : 0;
        out.tapeLoad = cassette.loading ? 1 : 0;
        out.psg = m.sound.active ? 1 : 0;
        out.disk = m.diskAccess ? 1 : 0;
        out.tapeTurbo = m.loadingTurbo;
        out.tapeLoaded = deck.loaded;
        out.tapePlaying = deck.playing;
        out.tapeFinished = deck.loaded && !deck.playing && deck.finished;
        out.tapePaused = deck.paused;
        out.tapePosition = deck.position;
        out.fastRomLoading = false;
        out.mdvCount = out.mdvMotorMask = 0;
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
        for (let i = 0; i < m.drives.length; i++) {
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
