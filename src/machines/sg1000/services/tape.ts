/**
 * SC-3000 TapeService: the shared deck, with this machine's signal. A tape is
 * mounted held; a program that starts listening releases it (see cassette.ts).
 */

import { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import { decodeSc3000Pulses, parseSc3000Bit, tagSc3000Blocks } from '@/media/tape/sc3000-tape.ts';
import { pulsesToWav } from '@/media/tape/wav-writer.ts';
import { SG_CPU_CLOCK } from '../constants.ts';
import type { Sg1000Machine } from '../sg1000-machine.ts';

/** Cassette images the SC-3000 plays. */
export const SC3000_TAPE_PATTERN = /\.(?:wav|bit|csw|tzx)$/i;

export function sc3000TapeService(m: Sg1000Machine): DeckTapeService {
  const cassette = m.cassette;
  return new DeckTapeService({
    deck: cassette.deck,
    parseTap: parseSc3000Bit,
    tagBlocks: tagSc3000Blocks,
    recordedPulses: () => cassette.recorder.pulses(m.cpu.tStates),
    // Whatever was written is saved as sound, whether or not it is in BASIC's
    // format, but a few stray edges are not a recording.
    save: pulses => {
      const blocks = decodeSc3000Pulses(pulses, SG_CPU_CLOCK);
      if (blocks.length === 0) return null;
      const name = blocks.find(b => b.header)?.name.replace(/[^A-Za-z0-9_-]+/g, '-') ?? '';
      return { data: pulsesToWav(pulses, SG_CPU_CLOCK, cassette.recorder.firstLevel), filename: `${name || 'sc3000'}.wav` };
    },
    loaderOverride: {
      get userOverride() { return cassette.userOverride; },
      set userOverride(v: boolean) { cassette.userOverride = v; },
      resetAdvance: () => cassette.rebase(m.cpu.tStates),
    },
  });
}
