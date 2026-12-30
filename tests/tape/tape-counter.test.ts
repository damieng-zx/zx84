/**
 * The tape counter: how long a tape plays for, where the head is on it, and
 * what a recorder's three wheels make of that.
 *
 * Block times are worked out by hand from the TZX pulse lengths (T-states at
 * 3.5MHz) and pauses (milliseconds). The counter is checked against the
 * geometry of a cassette, not against its own formula.
 */

import { describe, it, expect } from 'vitest';
import { TapeDeck, type DataBlock, type TapeBlock } from '@/media/tape/tap.ts';
import { RunningSum, tapeBlockSeconds } from '@/media/tape/tape-time.ts';
import { counterReading, counterWheels, wrapCounter } from '@/media/tape/tape-counter.ts';
import { SNAP_SECONDS, snapDrum, windCounter } from '@/ui/tape-wind.ts';

const REF = 3_500_000;

/** A one-second block at any clock: a tone of 3500 pulses of 1000 T. */
const second = (): TapeBlock => ({ kind: 'tone', pulseLen: 1000, count: 3500 });

function dataBlock(bytes: number[], pause: number): DataBlock {
  const rawBytes = Uint8Array.from(bytes);
  return {
    kind: 'data', flag: bytes[0], data: rawBytes.slice(1, -1), rawBytes, pause,
    pilotPulse: 2000, pilotCount: 100, syncPulse1: 600, syncPulse2: 700,
    bit0Pulse: 800, bit1Pulse: 1600, usedBits: 8, source: 'standard',
  };
}

function deckWith(blocks: TapeBlock[], clock = REF): TapeDeck {
  const deck = new TapeDeck(clock);
  deck.blocks = blocks;
  return deck;
}

describe('tapeBlockSeconds', () => {
  it('adds up a data block: leader, syncs, two pulses a bit, and its pause', () => {
    // 0x0F and 0xFF hold 12 ones and 4 zeros.
    const t = 100 * 2000 + 600 + 700 + 12 * 2 * 1600 + 4 * 2 * 800;
    expect(tapeBlockSeconds(dataBlock([0x0F, 0xFF], 1000))).toBeCloseTo(t / REF + 1, 9);
  });

  it('gives pure data no leader or syncs, whatever its sync fields say', () => {
    const block: DataBlock = { ...dataBlock([0x00], 0), pilotCount: 0, source: 'pure-data' };
    expect(tapeBlockSeconds(block)).toBeCloseTo(8 * 2 * 800 / REF, 12);
  });

  it('times the kinds that are not data', () => {
    expect(tapeBlockSeconds({ kind: 'pulses', lengths: [3500, 7000] })).toBeCloseTo(0.003, 12);
    expect(tapeBlockSeconds({ kind: 'csw', pulses: Uint32Array.of(3500, 31500) })).toBeCloseTo(0.01, 12);
    expect(tapeBlockSeconds({ kind: 'pause', duration: 2500 })).toBe(2.5);
    // 12 samples of 350 T and a 100ms pause.
    expect(tapeBlockSeconds({ kind: 'direct', tStatesPerSample: 350, pause: 100, usedBits: 4, data: new Uint8Array(2) }))
      .toBeCloseTo(0.0012 + 0.1, 12);
  });

  it('gives blocks that only mark the tape no time', () => {
    expect(tapeBlockSeconds({ kind: 'text', text: 'Side A' })).toBe(0);
    expect(tapeBlockSeconds({ kind: 'pause', duration: 0 })).toBe(0);
    expect(tapeBlockSeconds({ kind: 'set-level', level: 1 })).toBe(0);
  });
});

describe('TapeDeck.seconds', () => {
  it.each([['3.5MHz', REF], ['4MHz', 4_000_000], ['985kHz', 985_248]])(
    'keeps real time as the tape plays on a %s machine', (_name, clock) => {
      const deck = deckWith([second(), { kind: 'pause', duration: 1000 }, second()], clock);
      deck.startPlayback();
      for (const at of [0.5, 1.5, 2.5]) {
        deck.advance(Math.round(clock * (at - deck.seconds)));
        // Pulse lengths are rounded to whole CPU cycles, up to half in 281.
        expect(Math.abs(deck.seconds - at)).toBeLessThan(0.003);
      }
    });

  it('never goes back while a data block plays through every part of it', () => {
    const deck = deckWith([dataBlock([0x00, 0xA5, 0xFF, 0x5A], 5), second()]);
    deck.startPlayback();
    let last = 0;
    while (deck.position === 0 || deck.seconds < 0.5) {
      deck.advance(331);
      expect(deck.seconds).toBeGreaterThanOrEqual(last);
      last = deck.seconds;
    }
  });

  it('counts within a recording made of one long block', () => {
    const deck = deckWith([{ kind: 'csw', pulses: new Uint32Array(7000).fill(1000) }]);
    deck.startPlayback();
    deck.advance(REF * 1.25);
    expect(deck.seconds).toBeCloseTo(1.25, 6);
    deck.rewind();
    expect(deck.seconds).toBe(0);
    deck.advance(REF / 4);
    expect(deck.seconds).toBeCloseTo(0.25, 6);
  });

  it('moves with the tape when it is stopped and a block is picked', () => {
    const deck = deckWith([second(), second(), second()]);
    deck.seek(2);
    expect(deck.seconds).toBeCloseTo(2, 9);
    deck.seek(3);
    expect(deck.seconds).toBeCloseTo(3, 9);
    deck.rewind();
    expect(deck.seconds).toBe(0);
  });

  it('counts a block a ROM trap took as gone by, and then its gap', () => {
    const block = dataBlock([0xFF, 0x00], 1000);
    const deck = deckWith([block, second()]);
    deck.startPlayback();
    deck.nextDataBlock();
    deck.skipBlock();
    const signal = tapeBlockSeconds(block) - 1;
    expect(deck.seconds).toBeCloseTo(signal, 6);
    deck.advance(REF / 2);
    expect(deck.seconds).toBeCloseTo(signal + 0.5, 6);
  });

  it('starts again with another tape', () => {
    const deck = deckWith([second(), second()]);
    deck.seek(1);
    expect(deck.seconds).toBeCloseTo(1, 9);
    deck.blocks = [{ kind: 'pause', duration: 4000 }, second()];
    expect(deck.seconds).toBeCloseTo(4, 9);
  });
});

describe('TapeDeck.seek', () => {
  it('plays on from the block picked, not from the rest of the one it was in', () => {
    const deck = deckWith([second(), second(), second(), second()]);
    deck.startPlayback();
    deck.advance(REF / 2);
    deck.paused = true;
    deck.seek(3);
    expect(deck.seconds).toBeCloseTo(3, 9);
    deck.paused = false;
    deck.advance(REF / 4);
    expect(deck.position).toBe(3);
    expect(deck.seconds).toBeCloseTo(3.25, 6);
  });

  it('leaves a stopped deck stopped, and keeps within the tape', () => {
    const deck = deckWith([second()]);
    deck.seek(-2);
    expect(deck.position).toBe(0);
    deck.seek(9);
    expect(deck.position).toBe(1);
    expect(deck.playing).toBe(false);
  });
});

describe('RunningSum', () => {
  it('starts again when asked for an earlier point or another run', () => {
    const sum = new RunningSum();
    const run = [1, 2, 4, 8];
    expect(sum.upTo(run, 3)).toBe(7);
    expect(sum.upTo(run, 1)).toBe(1);
    expect(sum.upTo(run, 99)).toBe(15);
    expect(sum.upTo([16, 32], 1)).toBe(16);
  });
});

describe('counterReading', () => {
  it('starts at nothing and follows the reel: two turns of the bare hub to a count', () => {
    expect(counterReading(0)).toBe(0);
    // Two turns of an 11mm hub are 138.2mm of tape: 2.9s at 47.625mm/s.
    expect(counterReading(2 * 2 * Math.PI * 11 / 47.625)).toBeCloseTo(1, 1);
  });

  it('is worth fewer counts a minute as the reel fills', () => {
    const early = counterReading(60);
    const late = counterReading(30 * 60) - counterReading(29 * 60);
    expect(late).toBeLessThan(early * 0.6);
    expect(late).toBeGreaterThan(0);
  });

  it('gets through a C60 side without going round', () => {
    // 85.7m of 18um tape on an 11mm hub makes a pack 24.7mm in radius: 763 turns.
    expect(counterReading(30 * 60)).toBeGreaterThan(375);
    expect(counterReading(30 * 60)).toBeLessThan(388);
  });
});

describe('counterWheels', () => {
  it('shows the digits of a whole number', () => {
    expect(counterWheels(407)).toEqual([4, 0, 7]);
  });

  it('carries the next wheel only while the one before goes from 9 to 0', () => {
    expect(counterWheels(48.5)).toEqual([0, 4, 8.5]);
    expect(counterWheels(49.5)).toEqual([0, 4.5, 9.5]);
    expect(counterWheels(95.5)).toEqual([0, 9, 5.5]);
    expect(counterWheels(199.5)).toEqual([1.5, 9.5, 9.5]);
  });

  it('goes round after 999, and back to 999 from 000', () => {
    expect(counterWheels(1000)).toEqual([0, 0, 0]);
    expect(counterWheels(-1)).toEqual([9, 9, 9]);
    expect(wrapCounter(-1e-15)).toBe(0);
  });
});

describe('windCounter', () => {
  const wind = (from: number, to: number) => {
    const seen = [from];
    let at = { value: from, speed: 0 };
    while (at.value !== to && seen.length < 2000) {
      at = windCounter(at.value, at.speed, to, 1 / 60);
      seen.push(at.value);
    }
    return seen;
  };

  it.each([[0, 400], [400, 0], [12, 12.5]])('winds from %d to %d without overshooting', (from, to) => {
    const seen = wind(from, to);
    expect(seen[seen.length - 1]).toBe(to);
    for (let i = 1; i < seen.length; i++) {
      expect(Math.abs(to - seen[i])).toBeLessThanOrEqual(Math.abs(to - seen[i - 1]));
    }
  });

  it('takes a few seconds over a whole side, not a jump and not a wait', () => {
    const seconds = wind(0, 380).length / 60;
    expect(seconds).toBeGreaterThan(1.5);
    expect(seconds).toBeLessThan(5);
  });

  it('does not leap after a long gap between frames', () => {
    expect(windCounter(0, 160, 500, 30).value).toBeLessThan(10);
  });
});

describe('snapDrum', () => {
  it.each([
    [3, 'back', 0], [5, 'back', 0], [6, 'on', 10], [9.4, 'on', 10], [0, 'nowhere', 0],
  ])('takes a drum at %d %s to 0', (from, _way, home) => {
    expect(snapDrum(from, 0)).toBeCloseTo(from, 10);
    expect(snapDrum(from, SNAP_SECONDS)).toBe(home);
    expect(snapDrum(from, 10)).toBe(home);
    const half = snapDrum(from, SNAP_SECONDS / 2);
    expect(half).toBeGreaterThanOrEqual(Math.min(from, home));
    expect(half).toBeLessThanOrEqual(Math.max(from, home));
  });

  it('brings every drum the same share of its way at the same moment', () => {
    const t = SNAP_SECONDS / 3;
    expect((2 - snapDrum(2, t)) / 2).toBeCloseTo((snapDrum(7, t) - 7) / 3, 10);
  });
});
