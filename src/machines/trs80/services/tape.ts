/**
 * TRS-80 TapeService: the shared `DeckTapeService` over the cassette's deck.
 *
 * The TRS-80's own parts are its `.cas` reader (500 baud, and 1500 on the
 * Model III) and its save codec, which reads the pulses CSAVE or SYSTEM-tape
 * writers put on port 0xFF back into a `.cas`. The motor relay, not the user, normally
 * starts and stops the tape; a user stop or pause holds it until the next
 * Play, as on the Spectrum.
 */

import { DeckTapeService } from '@/machines/shared/deck-tape-service.ts';
import {
  decodeTrs80HighRecording, decodeTrs80Recording, isHighSpeedRecording, parseTrs80Cas, splitCasFiles,
} from '@/media/tape/trs80-cas.ts';
import type { Trs80Machine } from '../trs80-machine.ts';

/** What the machine wrote, as a `.cas` named after its first file. */
export function trs80Save(pulses: ArrayLike<number>, cpuClock: number): { data: Uint8Array; filename: string } | null {
  const tPerMs = cpuClock / 1000;
  if (isHighSpeedRecording(pulses, tPerMs)) {
    const high = decodeTrs80HighRecording(pulses, tPerMs);
    return high ? { data: high, filename: 'trs80-1500.cas' } : null;
  }
  const data = decodeTrs80Recording(pulses, tPerMs);
  if (!data) return null;
  const first = splitCasFiles(data)[0];
  const name = first?.name.replace(/[^A-Za-z0-9_-]/g, '') ?? '';
  return { data, filename: `${name || 'trs80'}.cas` };
}

export function trs80TapeService(m: Trs80Machine): DeckTapeService {
  const cassette = m.cassette;
  return new DeckTapeService({
    deck: cassette.deck,
    parseTap: data => parseTrs80Cas(data, m.variant.model3),
    save: pulses => trs80Save(pulses, m.cpuClockHz),
    recordedPulses: () => cassette.recorded,
    loaderOverride: {
      get userOverride() { return cassette.userOverride; },
      set userOverride(v: boolean) { cassette.userOverride = v; },
      resetAdvance: () => cassette.rebase(m.cpu.tStates),
    },
  });
}
