import { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';
import { k7Filename, parseK7 } from '@/media/tape/thomson-k7.ts';
import { toWavBlocks } from '@/media/tape/thomson-signal.ts';
import { wavToPulseBlocks } from '@/media/tape/wav.ts';
import type { ThomsonMachine } from '../thomson-machine.ts';

/** A recording as the machine's tape input will see it. */
export function thomsonWav(m: ThomsonMachine, data: Uint8Array): TapeBlock[] {
  return m.cassette.family === 'mo' ? wavToPulseBlocks(data) : toWavBlocks(data);
}

export function thomsonTapeService(m: ThomsonMachine): DeckTapeService {
  const { cassette } = m;
  return new DeckTapeService({
    deck: cassette.deck,
    parseTap: (data) => parseK7(data, cassette.family),
    parseWav: (data) => thomsonWav(m, data),
    recordedPulses: () => [],
    save: () => {
      const data = cassette.recorder.image();
      return data && { data, filename: k7Filename(data, cassette.family, m.model) };
    },
    loaderOverride: {
      get userOverride() { return cassette.userOverride; },
      set userOverride(v: boolean) { cassette.userOverride = v; },
      resetAdvance: () => cassette.rebase(m.cpu.tStates),
    },
  });
}
