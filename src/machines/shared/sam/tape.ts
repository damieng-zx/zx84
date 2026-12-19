/**
 * Dragon and CoCo TapeService: the shared `DeckTapeService` over the cassette's deck.
 *
 * The CoCo's own parts are its `.cas` reader and its save codec, which turns
 * the DAC crossings CSAVE wrote back into a `.cas`. The motor relay (PIA 1
 * CA2), not the user, normally starts and stops the tape; a user stop or
 * pause holds it until the next Play.
 */

import { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import { cocoNameBlock, decodeCocoRecording, parseCocoCas, splitCocoCas } from '@/media/tape/coco-cas.ts';
import { SAM_CLOCK_HZ } from './constants.ts';
import type { SamCassette } from './cassette.ts';

/** What the machine wrote, as a `.cas` named after its first file. */
export function cocoSave(rises: ArrayLike<number>, fallback = 'coco'): { data: Uint8Array; filename: string } | null {
  const data = decodeCocoRecording(rises, SAM_CLOCK_HZ);
  if (!data) return null;
  const first = splitCocoCas(data).map(cocoNameBlock).find((f) => f !== null);
  const name = first?.name.replace(/[^A-Za-z0-9_-]/g, '') ?? '';
  return { data, filename: `${name || fallback}.cas` };
}

export function samTapeService(m: { cassette: SamCassette; clock: number }, fallback = 'coco', parseTap = parseCocoCas): DeckTapeService {
  const cassette = m.cassette;
  return new DeckTapeService({
    deck: cassette.deck,
    parseTap,
    save: (rises) => cocoSave(rises, fallback),
    recordedPulses: () => cassette.recorded,
    loaderOverride: {
      get userOverride() { return cassette.userOverride; },
      set userOverride(v: boolean) { cassette.userOverride = v; },
      resetAdvance: () => cassette.rebase(m.clock),
    },
  });
}
