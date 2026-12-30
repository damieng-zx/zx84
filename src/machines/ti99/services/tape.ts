import { AudioCassetteTapeService } from '@/machines/shared/audio-cassette-tape-service.ts';
import { pulsesToWav } from '@/media/tape/wav-writer.ts';
import { TI99_CPU_CLOCK } from '../constants.ts';
import type { Ti99Machine } from '../ti99-machine.ts';

/** Fewer changes of the output than this is not a recording: a file opens with
 *  768 bytes of zeros, over 6,000 of them. */
const MIN_RECORDED_EDGES = 256;
/** The longest silence kept between two recordings. */
const MAX_GAP = TI99_CPU_CLOCK;

/** The cassette recorder on the console's port. Its tape turns while Play is
 *  down and the console has the motor on. */
export class Ti99TapeService extends AudioCassetteTapeService {
  constructor(private readonly m: Ti99Machine) { super({ cassette: m.cassette.deck }); }

  recordedBytes(): { data: Uint8Array; filename: string } | null {
    const { recorder } = this.m.cassette;
    if (recorder.count < MIN_RECORDED_EDGES) return null;
    const pulses = recorder.pulses(this.m.cpu.tStates).map(p => Math.min(p, MAX_GAP));
    return { data: pulsesToWav(pulses, TI99_CPU_CLOCK, recorder.firstLevel), filename: 'ti99-tape.wav' };
  }
}
