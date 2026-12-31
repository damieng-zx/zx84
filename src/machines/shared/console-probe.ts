import type { FrameIndicators } from '@/machines/machine.ts';
import { DRIVE_PROFILE } from '@/media/floppy/floppy-sound.ts';

/** Common indicators for cartridge consoles without tape or disk hardware. */
export function sampleConsole(out: FrameIndicators, psg: number, tracing: boolean): void {
  out.keyboard = 0;
  out.joystick = 0;
  out.mouse = 0;
  out.tapeIn = 0;
  out.tapeLoad = 0;
  out.beeper = 0;
  out.psg = psg;
  out.videoFx = 0;
  out.disk = 0;
  out.tapeTurbo = false;
  out.tapeLoaded = false;
  out.tapePlaying = false;
  out.tapePaused = true;
  out.tapeFinished = false;
  out.tapePosition = 0;
  out.casBlock = -1;
  out.fastRomLoading = false;
  out.tracingActive = tracing;
  out.mdvCount = 0;
  out.mdvMotorMask = 0;
  out.driveLed.fill(-1);
  out.floppySlot = -1;
  out.floppyMotor = false;
  out.floppyTrack = 0;
  out.floppyProfile = DRIVE_PROFILE.keep;
  out.columns = out.replayFrame = out.replayTotal = 0;
}
