/**
 * Playback engine tests for TapeDeck.
 *
 * The parser is covered by tap.test.ts; this file exercises the pulse-level
 * playback state machine: data, direct, tone, pulses, pause, set-level,
 * stop-if-48k, and the cosmetic block skips. parseTAP() only ever produces
 * `data` blocks, so non-data scenarios inject blocks into deck.blocks directly
 * (the same path TZX uses).
 */
import { describe, it, expect } from 'vitest';
import { TapeDeck } from '@/media/tape/tap.ts';
import type {
  DataBlock, ToneBlock, PulsesBlock, PauseBlock, DirectBlock,
  SetLevelBlock, StopIf48KBlock, GroupStartBlock, GroupEndBlock,
  TextBlock, ArchiveInfoBlock, TapeBlock,
} from '@/media/tape/tap.ts';

// ── Helpers ────────────────────────────────────────────────────────────────

function makeData(
  flag: number,
  payload: number[],
  opts: Partial<Omit<DataBlock, 'kind' | 'flag' | 'data'>> = {},
): DataBlock {
  return {
    kind: 'data',
    flag,
    data: new Uint8Array(payload),
    pause: opts.pause ?? 1000,
    pilotPulse: opts.pilotPulse ?? 2168,
    syncPulse1: opts.syncPulse1 ?? 667,
    syncPulse2: opts.syncPulse2 ?? 735,
    bit0Pulse: opts.bit0Pulse ?? 855,
    bit1Pulse: opts.bit1Pulse ?? 1710,
    pilotCount: opts.pilotCount ?? (flag < 0x80 ? 8063 : 3223),
    usedBits: opts.usedBits ?? 8,
    source: opts.source ?? 'tap',
  };
}

function deckWith(...blocks: TapeBlock[]): TapeDeck {
  const d = new TapeDeck(3_500_000);
  d.blocks = blocks;
  d.position = 0;
  return d;
}

/**
 * Step the deck pulse-by-pulse in 1-T-state increments while a predicate
 * holds, counting earBit edges. Bounded to avoid runaway loops.
 */
function countEdges(deck: TapeDeck, tStatesTotal: number, stepT = 1): number {
  let edges = 0;
  let prev = deck.earBit;
  let remaining = tStatesTotal;
  while (remaining > 0) {
    const step = Math.min(stepT, remaining);
    deck.advance(step);
    if (deck.earBit !== prev) { edges++; prev = deck.earBit; }
    remaining -= step;
  }
  return edges;
}

// ── Direct block — deterministic bit-by-bit playback ───────────────────────

describe('TapeDeck — direct block playback', () => {
  it('emits the exact bit sequence (MSB-first) at the sample rate', () => {
    // 0b10101100 → bits 1,0,1,0,1,1,0,0 (MSB first).
    const block: DirectBlock = {
      kind: 'direct',
      tStatesPerSample: 100,
      pause: 0,
      usedBits: 8,
      data: new Uint8Array([0b10101100]),
    };
    const deck = deckWith(block);
    deck.startPlayback();

    // Bit 7 is set immediately by beginDirectBlock.
    expect(deck.earBit).toBe(1);

    const observed: number[] = [deck.earBit];
    // 8 samples × 100 T = 800 T to traverse the byte.
    for (let i = 0; i < 8; i++) {
      deck.advance(100);
      observed.push(deck.earBit);
    }
    // After all 8 bits, the deck transitions out of DIRECT (zero pause →
    // beginBlock(next) → IDLE since there is no next block). The final
    // earBit is whatever the last bit set it to (0). The earlier 8 entries
    // correspond to bits 7..0.
    expect(observed.slice(0, 8)).toEqual([1, 0, 1, 0, 1, 1, 0, 0]);
  });

  it('honours usedBits on the final byte (stops early)', () => {
    // Two bytes; only the top 3 bits of the second byte are valid.
    const block: DirectBlock = {
      kind: 'direct',
      tStatesPerSample: 10,
      pause: 0,
      usedBits: 3,
      data: new Uint8Array([0xFF, 0b101_00000]),
    };
    const deck = deckWith(block);
    deck.startPlayback();
    // First byte = 8 samples; second byte = 3 samples → 11 total.
    // Advance just past 10 samples and check we're still in DIRECT.
    deck.advance(10 * 10);
    expect((deck as any).phase).not.toBe(0 /* IDLE */);
    // 11th sample completes the block; with pause=0 we transition to IDLE.
    deck.advance(10);
    expect(deck.playing).toBe(false);
  });

  it('chains into a second direct block when pause=0 (split sampled recording)', () => {
    // Long sampled recordings are stored as consecutive 0x15 blocks where
    // each block but the last has pause=0 — the boundary must hand straight
    // over to the next block's samples.
    const first: DirectBlock = {
      kind: 'direct', tStatesPerSample: 10, pause: 0, usedBits: 8,
      data: new Uint8Array([0xFF]),
    };
    const second: DirectBlock = {
      kind: 'direct', tStatesPerSample: 10, pause: 0, usedBits: 8,
      data: new Uint8Array([0b10100000]),
    };
    const deck = deckWith(first, second);
    deck.startPlayback();

    // 8 samples consume the first block; the zero pause chains into the
    // second, whose bit 7 (1) is set by beginDirectBlock.
    deck.advance(80);
    expect(deck.playing).toBe(true);
    expect(deck.earBit).toBe(1);

    // The second block's remaining bits must play out (bug: its data was
    // nulled at the hand-over, crashing the next advance()).
    const observed: number[] = [deck.earBit];
    for (let i = 0; i < 8; i++) {
      deck.advance(10);
      observed.push(deck.earBit);
    }
    expect(observed.slice(0, 4)).toEqual([1, 0, 1, 0]);
    expect(deck.playing).toBe(false);
  });

  it('holds the last sample level for 1ms of its pause, then drops low', () => {
    const block: DirectBlock = {
      kind: 'direct',
      tStatesPerSample: 10,
      pause: 100, // ms
      usedBits: 8,
      data: new Uint8Array([0xFF]),
    };
    const deck = deckWith(block);
    deck.startPlayback();
    // Consume the byte (8 samples × 10 = 80 T). The last sample was high;
    // TZX requires >= 1ms (3500 T) of it before the pause goes low.
    deck.advance(80);
    expect(deck.earBit).toBe(1);
    deck.advance(3499);
    expect(deck.earBit).toBe(1);
    deck.advance(1);
    expect(deck.earBit).toBe(0);
    expect(deck.playing).toBe(true);
    // 100ms × 3.5MHz = 350_000 T.  Just before, still in pause.
    deck.advance(349_000 - 3500);
    expect(deck.playing).toBe(true);
    deck.advance(2_000);
    // Past the pause → no further blocks → IDLE / not playing.
    expect(deck.playing).toBe(false);
  });
});

// ── Tone block ─────────────────────────────────────────────────────────────

describe('TapeDeck — tone block playback', () => {
  it('emits exactly `count` toggles, then ends the tape', () => {
    // No trailing block — beginBlock(next) just goes IDLE without touching
    // earBit, so every one of the `count` toggles is observable.
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 10 };
    const deck = deckWith(tone);
    deck.startPlayback();

    const edges = countEdges(deck, 10 * 100);
    expect(edges).toBe(10);
    expect(deck.playing).toBe(false);
  });
});

// ── Pulses block ───────────────────────────────────────────────────────────

describe('TapeDeck — pulses block playback', () => {
  it('toggles earBit once per listed pulse, in order', () => {
    const pulses: PulsesBlock = { kind: 'pulses', lengths: [50, 100, 200, 50] };
    const deck = deckWith(pulses);
    deck.startPlayback();

    const e1 = deck.earBit;
    deck.advance(50);
    expect(deck.earBit).toBe(e1 ^ 1);
    deck.advance(100);
    expect(deck.earBit).toBe(e1);
    deck.advance(200);
    expect(deck.earBit).toBe(e1 ^ 1);
    deck.advance(50);
    expect(deck.earBit).toBe(e1);
    // Block exhausted.
    expect(deck.playing).toBe(false);
  });

  it('an empty pulses block is skipped immediately', () => {
    const empty: PulsesBlock = { kind: 'pulses', lengths: [] };
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(empty, tone);
    deck.startPlayback();
    // We should be playing the tone block now, not stuck in the empty one.
    expect(deck.playing).toBe(true);
    expect((deck as any).playbackIdx).toBe(1);
  });
});

// ── Pause block ────────────────────────────────────────────────────────────

describe('TapeDeck — pause block playback', () => {
  it('duration=0 is "stop the tape" — paused=true, position advanced', () => {
    const pause: PauseBlock = { kind: 'pause', duration: 0 };
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(pause, tone);
    deck.startPlayback();
    expect(deck.paused).toBe(true);
    expect(deck.position).toBe(1);
    // advance() is a no-op while paused.
    deck.advance(10_000);
    expect((deck as any).playbackIdx).toBe(0); // never started the tone
  });

  it('resumes at the block after a stop once `paused` is cleared', () => {
    // Every resume path (loader detector, tape service resume(), motor
    // relays) only clears `paused` while `playing` stays true.
    const stop: PauseBlock = { kind: 'pause', duration: 0 };
    const pulses: PulsesBlock = { kind: 'pulses', lengths: [100, 100] };
    const deck = deckWith(stop, pulses);
    deck.startPlayback();
    expect(deck.paused).toBe(true);
    deck.paused = false;
    const start = deck.earBit;
    deck.advance(100);
    expect(deck.earBit).toBe(start ^ 1);
    deck.advance(100);
    expect(deck.earBit).toBe(start);
    expect(deck.playing).toBe(false); // tape played to its end
  });

  it('resumes after a stop reached mid-tape by playback', () => {
    const deck = deckWith(
      { kind: 'pulses', lengths: [50] } as PulsesBlock,
      { kind: 'pause', duration: 0 } as PauseBlock,
      { kind: 'pulses', lengths: [70, 70] } as PulsesBlock,
    );
    deck.startPlayback();
    deck.advance(50);            // first edge, then the stop block
    expect(deck.paused).toBe(true);
    const level = deck.earBit;
    deck.paused = false;
    deck.advance(70);
    expect(deck.earBit).toBe(level ^ 1);
    expect((deck as any).playbackIdx).toBe(2);
  });

  it('a stop found by peekDataBlock is resumed from the block after it, not re-hit', () => {
    // ROM-trap path: the deck is still replaying block 0's trailing pause when
    // the trap's peek consumes the stop. Resuming must not replay the stop.
    const deck = deckWith(
      makeData(0xFF, [1], { pause: 1000 }),
      { kind: 'pause', duration: 0 } as PauseBlock,
      { kind: 'tone', pulseLen: 100, count: 5 } as ToneBlock,
    );
    deck.nextDataBlock();
    deck.skipBlock();                       // replaying block 0's pause
    expect(deck.peekDataBlock()).toBeNull(); // hits the stop
    expect(deck.paused).toBe(true);
    deck.paused = false;
    deck.advance(1);
    expect(deck.paused).toBe(false);
    expect((deck as any).playbackIdx).toBe(2);
  });

  it('holds the level left by a preceding pulse sequence for 1ms before going low', () => {
    // TZX 1.20: the last edge must be followed by >= 1ms of that level
    // before a pause goes low. One 100T pulse toggles 0 → 1; the 10ms pause
    // (35000 T) must keep it high for 3500 T.
    const deck = deckWith(
      { kind: 'pulses', lengths: [100] } as PulsesBlock,
      { kind: 'pause', duration: 10 } as PauseBlock,
    );
    deck.startPlayback();
    deck.advance(100);
    expect(deck.earBit).toBe(1);
    deck.advance(3499);
    expect(deck.earBit).toBe(1);
    deck.advance(1);
    expect(deck.earBit).toBe(0);
    expect(deck.playing).toBe(true); // pause still running
  });

  it('drops a pause shorter than 1ms low only as it ends', () => {
    // 0.5ms = 1750 T < 1ms: hold high for all of it, low at the end.
    const deck = deckWith(
      { kind: 'pulses', lengths: [100] } as PulsesBlock,
      { kind: 'pause', duration: 0.5 } as PauseBlock,
      { kind: 'tone', pulseLen: 5000, count: 1 } as ToneBlock,
    );
    deck.startPlayback();
    deck.advance(100);
    deck.advance(1749);
    expect(deck.earBit).toBe(1);
    deck.advance(1);
    expect(deck.earBit).toBe(0);
    expect((deck as any).playbackIdx).toBe(2);
  });

  it('duration>0 elapses then advances to next block (uses cpuClock)', () => {
    const pause: PauseBlock = { kind: 'pause', duration: 10 }; // 10ms
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(pause, tone);
    deck.startPlayback();
    // 10ms × 3.5MHz = 35_000 T.
    deck.advance(34_999);
    expect((deck as any).playbackIdx).toBe(0);
    deck.advance(2);
    expect((deck as any).playbackIdx).toBe(1);
  });

  it('cpuClock affects pause duration', () => {
    const pause: PauseBlock = { kind: 'pause', duration: 10 };
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(pause, tone);
    deck.cpuClock = 7_000_000; // 128K-ish, doubled
    deck.startPlayback();
    // 10ms × 7MHz = 70_000 T — twice as long as at 3.5MHz.
    deck.advance(35_000);
    expect((deck as any).playbackIdx).toBe(0);
    deck.advance(35_001);
    expect((deck as any).playbackIdx).toBe(1);
  });
});

// ── set-level block ────────────────────────────────────────────────────────

describe('TapeDeck — set-level block playback', () => {
  it('sets earBit to the requested level and immediately advances', () => {
    const setHi: SetLevelBlock = { kind: 'set-level', level: 1 };
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(setHi, tone);
    deck.startPlayback();
    expect(deck.earBit).toBe(1);
    expect((deck as any).playbackIdx).toBe(1); // tone, not set-level
  });

  it('level=0 explicitly drives earBit low before the next block', () => {
    const setLo: SetLevelBlock = { kind: 'set-level', level: 0 };
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(setLo, tone);
    // Pre-set earBit high; set-level must override it.
    deck.startPlayback();
    expect(deck.earBit).toBe(0);
  });

  // NOTE: src/tape/tap.ts assigns block.level verbatim to earBit without
  // masking to {0,1}. A malformed set-level with level=2 would leave earBit
  // in an illegal state that subsequent toggles (^= 1) would propagate
  // (2 → 3 → 2 …). TZX parsing should clamp to 0/1, but the playback engine
  // itself does not defend against it. Not tested as "correct".
});

// ── stop-if-48k block ──────────────────────────────────────────────────────

describe('TapeDeck — stop-if-48k block', () => {
  it('pauses the tape on a 48K machine', () => {
    const stop: StopIf48KBlock = { kind: 'stop-if-48k' };
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(stop, tone);
    deck.is48K = true;
    deck.startPlayback();
    expect(deck.paused).toBe(true);
    expect(deck.position).toBe(1);
  });

  it('resumes at the following block once `paused` is cleared', () => {
    const stop: StopIf48KBlock = { kind: 'stop-if-48k' };
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 3 };
    const deck = deckWith(stop, tone);
    deck.is48K = true;
    deck.startPlayback();
    deck.paused = false;
    expect(countEdges(deck, 300)).toBe(3);
  });

  it('is a no-op on a 128K-class machine', () => {
    const stop: StopIf48KBlock = { kind: 'stop-if-48k' };
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(stop, tone);
    deck.is48K = false;
    deck.startPlayback();
    expect(deck.paused).toBe(false);
    expect((deck as any).playbackIdx).toBe(1);
  });
});

// ── Cosmetic blocks ────────────────────────────────────────────────────────

describe('TapeDeck — cosmetic blocks are transparent', () => {
  it('group-start / group-end / text / archive-info are skipped during playback', () => {
    const cosmetic: TapeBlock[] = [
      { kind: 'group-start', name: 'Loader' } as GroupStartBlock,
      { kind: 'text', text: 'hello' } as TextBlock,
      { kind: 'archive-info', entries: [{ id: 0, text: 'Title' }] } as ArchiveInfoBlock,
      { kind: 'group-end' } as GroupEndBlock,
    ];
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(...cosmetic, tone);
    deck.startPlayback();
    expect((deck as any).playbackIdx).toBe(4); // jumped straight to tone
  });
});

// ── nextDataBlock() — block-stream traversal ───────────────────────────────

describe('TapeDeck.nextDataBlock() — non-data block handling', () => {
  it('skips non-zero pauses (ROM trap ignores inter-block gaps)', () => {
    const deck = deckWith(
      makeData(0xFF, [1, 2]),
      { kind: 'pause', duration: 500 } as PauseBlock,
      makeData(0xFF, [3, 4]),
    );
    expect(deck.nextDataBlock()?.data[0]).toBe(1);
    expect(deck.nextDataBlock()?.data[0]).toBe(3);
    expect(deck.nextDataBlock()).toBeNull();
  });

  it('a zero-duration pause stops the tape and returns null', () => {
    const deck = deckWith(
      makeData(0xFF, [1]),
      { kind: 'pause', duration: 0 } as PauseBlock,
      makeData(0xFF, [2]),
    );
    expect(deck.nextDataBlock()?.data[0]).toBe(1);
    expect(deck.nextDataBlock()).toBeNull();
    expect(deck.paused).toBe(true);
  });

  it('returns null at the first custom-loader block (tone/pulses/direct)', () => {
    const direct: DirectBlock = {
      kind: 'direct', tStatesPerSample: 100, pause: 0, usedBits: 8,
      data: new Uint8Array([0xFF]),
    };
    const deck = deckWith(makeData(0xFF, [1]), direct, makeData(0xFF, [2]));
    expect(deck.nextDataBlock()?.data[0]).toBe(1);
    expect(deck.nextDataBlock()).toBeNull();
    // Position should NOT have advanced past the direct block.
    expect(deck.position).toBe(1);
  });

  it('pure-data DataBlocks are not ROM-loadable', () => {
    const pure = makeData(0xFF, [1, 2, 3], { source: 'pure-data', pilotCount: 0 });
    const deck = deckWith(pure);
    expect(deck.nextDataBlock()).toBeNull();
    // Position is not advanced — the playback engine will pick this up.
    expect(deck.position).toBe(0);
  });

  it('stop-if-48k pauses and returns null on 48K, is skipped on 128K', () => {
    const make = () => deckWith(
      { kind: 'stop-if-48k' } as StopIf48KBlock,
      makeData(0xFF, [1]),
    );
    const d48 = make(); d48.is48K = true;
    expect(d48.nextDataBlock()).toBeNull();
    expect(d48.paused).toBe(true);

    const d128 = make(); d128.is48K = false;
    expect(d128.nextDataBlock()?.data[0]).toBe(1);
  });
});

// ── hasRomBlock() ──────────────────────────────────────────────────────────

describe('TapeDeck.hasRomBlock()', () => {
  it('true when a data block is reachable, false at end-of-tape', () => {
    const deck = deckWith(makeData(0xFF, [1]));
    expect(deck.hasRomBlock()).toBe(true);
    deck.nextDataBlock();
    expect(deck.hasRomBlock()).toBe(false);
  });

  it('false when the next non-cosmetic block is a custom-loader block', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(tone, makeData(0xFF, [1]));
    expect(deck.hasRomBlock()).toBe(false);
  });

  it('false when blocked by a zero-duration pause', () => {
    const deck = deckWith(
      { kind: 'pause', duration: 0 } as PauseBlock,
      makeData(0xFF, [1]),
    );
    expect(deck.hasRomBlock()).toBe(false);
  });

  it('false on 48K when blocked by stop-if-48k', () => {
    const deck = deckWith(
      { kind: 'stop-if-48k' } as StopIf48KBlock,
      makeData(0xFF, [1]),
    );
    deck.is48K = true;
    expect(deck.hasRomBlock()).toBe(false);
    deck.is48K = false;
    expect(deck.hasRomBlock()).toBe(true);
  });

  it('looks past cosmetic blocks to find the next data block', () => {
    const deck = deckWith(
      { kind: 'group-start', name: 'X' } as GroupStartBlock,
      { kind: 'text', text: 't' } as TextBlock,
      makeData(0xFF, [1]),
    );
    expect(deck.hasRomBlock()).toBe(true);
  });

  // NOTE: `hasRomBlock` does NOT advance `position`. After it returns false
  // for a 48K stop-if-48k, callers must not assume the deck has paused —
  // only `nextDataBlock()` actually updates `paused`. Documented here.
});

// ── Data block playback structure ──────────────────────────────────────────

describe('TapeDeck — standard data block playback structure', () => {
  it('emits pilotCount pilot edges, then 2 sync edges, then 2 edges per bit', () => {
    // Single-byte payload → rawData is [flag, byte, checksum] = 3 bytes = 24 bits.
    // Use small pilot count so the test runs quickly.
    const block = makeData(0xFF, [0xA5], {
      pilotCount: 4, // tiny pilot
      pilotPulse: 100,
      syncPulse1: 50,
      syncPulse2: 60,
      bit0Pulse: 70,
      bit1Pulse: 140,
      pause: 0, // skip pause; flow into IDLE
    });
    const deck = deckWith(block);
    deck.startPlayback();

    // Compute total T-states for the whole block:
    //   pilot:  4 × 100  = 400
    //   sync1:  50
    //   sync2:  60
    // For data: each bit is 2 half-cycles, so bit_n contributes 2 × pulse_n.
    // rawData = [0xFF, 0xA5, 0xFF ^ 0xA5] = [0xFF, 0xA5, 0x5A].
    // Count "1" bits and "0" bits to get total data T-states.
    const raw = [0xFF, 0xA5, 0x5A];
    let dataT = 0;
    let edgesData = 0;
    for (const byte of raw) {
      for (let b = 7; b >= 0; b--) {
        const bit = (byte >> b) & 1;
        dataT += 2 * (bit ? 140 : 70);
        edgesData += 2;
      }
    }
    const totalT = 400 + 50 + 60 + dataT;
    const expectedEdges = 4 /* pilot */ + 2 /* sync */ + edgesData;

    const edges = countEdges(deck, totalT, 1);
    expect(edges).toBe(expectedEdges);
  });

  it('checksum byte is generated by XOR of flag + payload', () => {
    // Two-byte payload; verify the third byte played out is flag^p1^p2.
    // We can't read rawData directly, but we can use a pure-data block to
    // bypass the parser and check that buildRawData isn't applied there,
    // then a standard block where it is. Indirect: build a TAP through the
    // parser and verify by counting bit-1 transitions.
    const flag = 0xFF;
    const p1 = 0x12;
    const p2 = 0x34;
    const checksum = flag ^ p1 ^ p2;
    expect(checksum).toBe(0xD9);

    // Play the block and tally how many T-states correspond to bit-1 pulses
    // for the last 8 bits (the checksum byte).
    const block = makeData(flag, [p1, p2], {
      pilotCount: 1,
      pilotPulse: 10,
      syncPulse1: 10,
      syncPulse2: 10,
      bit0Pulse: 100,
      bit1Pulse: 200,
      pause: 0,
    });
    const deck = deckWith(block);
    deck.startPlayback();

    // Skip pilot + sync (3 edges, 30 T total).
    deck.advance(30);

    // First 16 data bits = flag(0xFF) + p1(0x12). Skip them.
    const skipBits = (byte: number) => {
      for (let b = 7; b >= 0; b--) {
        const bit = (byte >> b) & 1;
        deck.advance(2 * (bit ? 200 : 100));
      }
    };
    skipBits(flag);
    skipBits(p1);
    skipBits(p2);

    // Now playing the checksum byte. For each bit, check that the pulse
    // length matches the expected bit value.
    for (let b = 7; b >= 0; b--) {
      const expectedBit = (checksum >> b) & 1;
      // The pulse length for this bit is set by setDataPulseLen.
      // We can read it via (deck as any).pulseLen.
      expect((deck as any).pulseLen).toBe(expectedBit ? 200 : 100);
      deck.advance(2 * (expectedBit ? 200 : 100));
    }
  });
});

// ── Pure-data block playback (skips pilot/sync) ────────────────────────────

describe('TapeDeck — pure-data block playback', () => {
  it('skips pilot and sync; emits 2 edges per bit from raw data', () => {
    // 'pure-data' uses block.data verbatim (no flag/checksum reconstruction).
    const block = makeData(0x00, [0b10000000, 0b00000000], {
      source: 'pure-data',
      pilotCount: 0,
      bit0Pulse: 100,
      bit1Pulse: 200,
      pause: 0,
      usedBits: 8,
    });
    const deck = deckWith(block);
    deck.startPlayback();

    // 16 bits: one "1" then fifteen "0"s. Expected edges = 32.
    const totalT = 2 * 200 + 15 * 2 * 100;
    const edges = countEdges(deck, totalT, 1);
    expect(edges).toBe(32);
  });
});

// ── skipBlock() ────────────────────────────────────────────────────────────

describe('TapeDeck.skipBlock()', () => {
  /** Play from here and read bytes the way a loader does: time two pulses a bit
   *  (0 is 855 + 855 T, 1 is 1710 + 1710 T on a standard block). */
  function readBytes(deck: TapeDeck, count: number): number[] {
    const out: number[] = [];
    for (let n = 0; n < count; n++) {
      let byte = 0;
      for (let bit = 0; bit < 8; bit++) {
        let t = 0;
        for (let edge = 0; edge < 2; edge++) {
          const level = deck.earBit;
          do { deck.advance(1); t++; } while (deck.earBit === level && t < 5000);
        }
        byte = byte << 1 | (t > 2565 ? 1 : 0);
      }
      out.push(byte);
    }
    return out;
  }

  it('plays on from the first byte a partial load left unread', () => {
    // The ROM asked for 2 of 5 bytes: it has read the flag, 2 bytes and one as
    // parity. Loaders that read a block in pieces ("Tape Edge") go on from there.
    const block = makeData(0xFF, [0x11, 0x22, 0x33, 0x44, 0xA5], { pause: 0 });
    const deck = deckWith(block, makeData(0xFF, [2]));
    deck.nextDataBlock();
    deck.skipBlock(4);
    // An odd leader and two sync pulses from low: every bit starts high.
    expect(deck.earBit).toBe(1);
    // Parity FF ^ 11 ^ 22 ^ 33 ^ 44 ^ A5 = 1E
    expect(readBytes(deck, 3)).toEqual([0x44, 0xA5, 0x1E]);
    expect((deck as any).playbackIdx).toBe(1);
  });

  it('runs a paused deck to the end of a part-loaded block, then pauses it again', () => {
    // The loader is in the middle of the block and needs the tape moving, but
    // nothing has asked for the block after it.
    const deck = deckWith(makeData(0xFF, [0x11, 0x22], { pause: 10 }), makeData(0xFF, [2]));
    deck.startPlayback();
    deck.paused = true;
    deck.nextDataBlock();
    deck.skipBlock(2);
    expect(deck.paused).toBe(false);
    expect(readBytes(deck, 2)).toEqual([0x22, 0xCC]);
    deck.advance(34_999);                   // the 10 ms gap still plays: it ends the last bit
    expect(deck.paused).toBe(false);
    deck.advance(1);
    expect([deck.paused, (deck as any).playbackIdx]).toEqual([true, 1]);
    deck.paused = false;
    deck.advance(100);
    expect(deck.paused).toBe(false);
  });

  it('a load that took the whole block goes on to its pause as before', () => {
    const deck = deckWith(makeData(0xFF, [1, 2], { pause: 0 }), makeData(0xFF, [2]));
    deck.nextDataBlock();
    deck.skipBlock(4);                      // flag, 2 bytes, parity
    expect((deck as any).playbackIdx).toBe(1);
  });

  // 1000ms at the 3.5MHz reference clock the test deck runs at.
  const PAUSE_1000MS_T = Math.round(1000 * 3_500_000 / 1000);

  it('replays the consumed block\'s trailing pause before the next block', () => {
    // After a ROM-trap instant-load, the tape must run out the loaded block's
    // trailing gap in real time before the next block's tone — loaders chained
    // after a ROM block (e.g. Speedlock's BASIC bootstrap) rely on that gap to
    // install their turbo loader before custom data arrives.
    const deck = deckWith(makeData(0xFF, [1], { pause: 1000 }), makeData(0xFF, [2]));
    deck.nextDataBlock();            // ROM trap consumes block 0
    expect(deck.position).toBe(1);
    expect(deck.playing).toBe(false);
    deck.skipBlock();
    expect(deck.playing).toBe(true);
    // Still on the consumed block, running out its trailing pause — NOT yet
    // on block 1.
    expect((deck as any).playbackIdx).toBe(0);
    // Once the pause elapses, playback advances to the next block.
    deck.advance(PAUSE_1000MS_T + 1);
    expect((deck as any).playbackIdx).toBe(1);
  });

  it('begins the next block immediately when the consumed block has no pause', () => {
    const deck = deckWith(makeData(0xFF, [1], { pause: 0 }), makeData(0xFF, [2]));
    deck.nextDataBlock();
    deck.skipBlock();
    expect(deck.playing).toBe(true);
    expect((deck as any).playbackIdx).toBe(1);
  });

  it('plays the final block\'s trailing pause, then stops at end of tape', () => {
    const deck = deckWith(makeData(0xFF, [1], { pause: 1000 }));
    deck.nextDataBlock();
    deck.skipBlock();
    // Still playing — running out the last block's trailing pause.
    expect(deck.playing).toBe(true);
    deck.advance(PAUSE_1000MS_T + 1);
    // Pause elapsed, no more blocks → player stops.
    expect(deck.playing).toBe(false);
  });

  it('stops immediately at end of tape when the final block has no pause', () => {
    const deck = deckWith(makeData(0xFF, [1], { pause: 0 }));
    deck.nextDataBlock();
    deck.skipBlock();
    expect(deck.playing).toBe(false);
  });

  it('holds the line high, then drops it to 0 after 1ms (TZX pause rule)', () => {
    // The replayed pause must reproduce the edge a loader keys off: hold the
    // last level for 1ms, then drop to 0 (Speedlock 7's "block done" signal).
    // TZX 1.20: "at least 1 ms. pause of the opposite level and only after
    // that the pulse should go to 'low'". 1ms at 3.5MHz = 3500 T.
    const deck = deckWith(makeData(0xFF, [1], { pause: 1000 }), makeData(0xFF, [2]));
    deck.nextDataBlock();
    deck.skipBlock();
    // Held high on entry to the pause.
    expect(deck.earBit).toBe(1);
    // One T-state short of the flip point — still high.
    deck.advance(3499);
    expect(deck.earBit).toBe(1);
    // Crossing 3500 T drops the line to 0, while the long pause is still
    // running out (not yet advanced off the consumed block).
    deck.advance(2);
    expect(deck.earBit).toBe(0);
    expect((deck as any).playbackIdx).toBe(0);
  });

  it('holds a pause shorter than 1ms high throughout, going low only as it ends', () => {
    // TZX: hold the last level >= 1ms, and a pause always ends low. A pause
    // shorter than the hold keeps the level for its whole length and drops
    // it as it expires. 0.2ms × 3.5MHz = 700 T < 3500 T.
    const deck = deckWith(makeData(0xFF, [1], { pause: 0.2 }), makeData(0xFF, [2]));
    deck.nextDataBlock();
    deck.skipBlock();
    expect(deck.earBit).toBe(1);
    // Still inside the short pause — line not yet dropped.
    deck.advance(699);
    expect(deck.earBit).toBe(1);
    expect((deck as any).playbackIdx).toBe(0);
    // Pause elapses → level low, playback advances to the next block.
    deck.advance(1);
    expect(deck.earBit).toBe(0);
    expect((deck as any).playbackIdx).toBe(1);
  });
});

// ── stopPlayback / rewind ──────────────────────────────────────────────────

describe('TapeDeck — stop and rewind', () => {
  it('stopPlayback() clears playing flag and earBit', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 100 };
    const deck = deckWith(tone);
    deck.startPlayback();
    deck.advance(100);
    expect(deck.playing).toBe(true);
    deck.stopPlayback();
    expect(deck.playing).toBe(false);
    expect(deck.earBit).toBe(0);
  });

  it('rewind() returns position to 0 and restarts playback if currently playing', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 100 };
    const direct: DirectBlock = {
      kind: 'direct', tStatesPerSample: 100, pause: 0, usedBits: 8,
      data: new Uint8Array([0xFF]),
    };
    const deck = deckWith(tone, direct);
    deck.startPlayback();
    deck.advance(100 * 100); // exhaust the tone
    expect((deck as any).playbackIdx).toBe(1);
    deck.rewind();
    expect(deck.position).toBe(0);
    // Still playing, and replaying from the tone block.
    expect(deck.playing).toBe(true);
    expect((deck as any).playbackIdx).toBe(0);
  });

  it('rewind() while not playing only resets position', () => {
    const deck = deckWith(makeData(0xFF, [1]), makeData(0xFF, [2]));
    deck.nextDataBlock();
    expect(deck.position).toBe(1);
    expect(deck.playing).toBe(false);
    deck.rewind();
    expect(deck.position).toBe(0);
    expect(deck.playing).toBe(false);
  });
});

// ── advance() guards ───────────────────────────────────────────────────────

describe('TapeDeck.advance() guard conditions', () => {
  it('is a no-op when not playing', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(tone);
    const before = deck.earBit;
    deck.advance(10_000);
    expect(deck.earBit).toBe(before);
  });

  it('is a no-op while paused', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 5 };
    const deck = deckWith(tone);
    deck.startPlayback();
    deck.paused = true;
    const before = deck.earBit;
    deck.advance(10_000);
    expect(deck.earBit).toBe(before);
  });
});

// ── Bug: empty direct data block ────────────────────────────────────────────

describe('TapeDeck — bug: empty direct data block', () => {
  it('should skip cleanly instead of reading garbage from an empty array', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const empty: DirectBlock = {
      kind: 'direct',
      tStatesPerSample: 10,
      pause: 0,
      usedBits: 8,
      data: new Uint8Array(0),
    };
    const deck = deckWith(empty, tone);
    deck.startPlayback();

    // With the bug, the deck would emit 8 garbage samples from the empty
    // array before detecting the out-of-range byte index. After the fix it
    // should skip straight to the tone block.
    expect(deck.playing).toBe(true);
    expect((deck as any).playbackIdx).toBe(1);

    // Verify the tone block is playing normally.
    const edges = countEdges(deck, 100, 1);
    expect(edges).toBe(1);
    expect(deck.playing).toBe(false);
  });
});

// ── usedBits=0 is clamped to 1 (not "skip the entire last byte") ────────────
//
// TZX spec considers usedBits ∈ [1..8] on the final byte. The deck enforces
// `Math.max(1, block.usedBits)` to defend against malformed inputs. The
// historical bug was that usedBits=0 *removed* the last byte entirely;
// the fix made the last byte play 1 bit (its MSB) instead.

describe('TapeDeck — usedBits=0 is clamped to 1 on last byte', () => {
  it('standard data block: only the MSB of the last byte plays', () => {
    // payload = [0x00] → rawData = [flag=0xFF, 0x00, checksum=0xFF].
    // Last byte = 0xFF (checksum). With clamp, only bit 7 (a "1") plays =
    // 2 edges using bit1Pulse = 200T × 2 half-cycles = 400T.
    // Preceding bytes contribute their own edges/T.
    const block = makeData(0xFF, [0x00], {
      pilotCount: 1,
      pilotPulse: 10,
      syncPulse1: 10,
      syncPulse2: 10,
      bit0Pulse: 100,
      bit1Pulse: 200,
      pause: 0,
      usedBits: 0,
    });
    const deck = deckWith(block);
    deck.startPlayback();

    // pilot(1×10T) + sync(10+10T) = 30T, 3 edges.
    // byte 0 (0xFF, eight 1s): 8 × 2 × 200 = 3200T, 16 edges.
    // byte 1 (0x00, eight 0s): 8 × 2 × 100 = 1600T, 16 edges.
    // byte 2 (0xFF, but usedBitsLast=1 → only bit 7): 2 × 200 = 400T, 2 edges.
    const totalT = 30 + 3200 + 1600 + 400;
    const expectedEdges = 3 + 16 + 16 + 2;
    const edges = countEdges(deck, totalT, 1);
    expect(edges).toBe(expectedEdges);
    // After the clamp's single bit on the last byte, advance lands in PAUSE.
    expect((deck as any).phase).toBe(5 /* PAUSE */);
  });

  it('direct block: only the MSB of the last byte plays', () => {
    // 2-byte direct block, usedBits=0 clamped to 1 → second byte emits 1
    // sample only. Total = 8 samples (byte 0) + 1 sample (byte 1) = 9 × 10T = 90T.
    const block: DirectBlock = {
      kind: 'direct',
      tStatesPerSample: 10,
      pause: 0,
      usedBits: 0,
      data: new Uint8Array([0xFF, 0xAA]),
    };
    const deck = deckWith(block);
    deck.startPlayback();
    // At 80T we have just wrapped into byte 1 (initial bit 7).
    deck.advance(80);
    expect(deck.playing).toBe(true);
    // The 9th sample at T=90 enters the isLastByte clamp branch and ends
    // playback (no next block, pause=0).
    deck.advance(10);
    expect(deck.playing).toBe(false);
    // With usedBitsLast=8 it would take 16 samples (160T) to end — verify
    // we ended at 90T, not later.
  });
});

// ── Missing coverage: standard data block with valid usedBits < 8 ────────────

describe('TapeDeck — standard data block with usedBits < 8', () => {
  it('only plays the top N bits of the last byte', () => {
    // rawData = [flag=0x00, checksum=0x00] = 2 bytes, usedBits=3 on last byte.
    // The last byte is the checksum (0x00). Only the top 3 bits should play.
    const block = makeData(0x00, [], {
      pilotCount: 1,
      pilotPulse: 10,
      syncPulse1: 10,
      syncPulse2: 10,
      bit0Pulse: 100,
      bit1Pulse: 100,
      pause: 0,
      usedBits: 3,
    });
    const deck = deckWith(block);
    deck.startPlayback();

    // Skip pilot + sync (3 edges, 30T).
    deck.advance(30);

    // rawData = [0x00, 0x00] = 2 bytes = 16 bits, but last byte only uses 3.
    // So: first byte = 8 bits (16 edges), last byte = 3 bits (6 edges).
    // Total: 22 edges, all at 100T (bit0Pulse=bit1Pulse=100).
    const totalDataT = (8 + 3) * 2 * 100;
    const edges = countEdges(deck, totalDataT, 1);
    expect(edges).toBe(22);
  });
});

// ── Missing coverage: data block pause > 0 transitions to next block ────────

describe('TapeDeck — data block pause elapses into next block', () => {
  it('after data, pause elapses and the next block starts playing', () => {
    const block1 = makeData(0xFF, [0x00], {
      pilotCount: 1,
      pilotPulse: 10,
      syncPulse1: 10,
      syncPulse2: 10,
      bit0Pulse: 10,
      bit1Pulse: 10,
      pause: 1, // 1ms = 3500 T at 3.5MHz
    });
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(block1, tone);
    deck.startPlayback();

    // Pilot(1×10T) + sync(10+10T) + data(3 bytes × 8 bits × 2 × 10T) = 20+480 = 500T
    // (rawData = [0xFF, 0x00, 0xFF] = 3 bytes = 24 bits × 2 edges × 10T = 480T)
    const pilotSyncT = 10 + 10 + 10;
    const dataT = 3 * 8 * 2 * 10;
    deck.advance(pilotSyncT + dataT);

    // Now in PAUSE phase (1ms = 3500T).
    expect((deck as any).phase).toBe(5); // TapePhase.PAUSE = 5
    expect(deck.position).toBe(1);

    // Elapse the pause.
    deck.advance(3500);
    // Should have transitioned to the tone block.
    expect((deck as any).playbackIdx).toBe(1);
    expect((deck as any).phase).toBe(6); // TapePhase.TONE = 6
  });
});

// ── Missing coverage: advance() spanning multiple phases in one call ────────

describe('TapeDeck — large advance() spanning phases', () => {
  it('processes pilot+sync+data+pause in a single advance() call', () => {
    const block = makeData(0xFF, [0x00], {
      pilotCount: 2,
      pilotPulse: 10,
      syncPulse1: 10,
      syncPulse2: 10,
      bit0Pulse: 10,
      bit1Pulse: 10,
      pause: 0,
    });
    const deck = deckWith(block);
    deck.startPlayback();

    // Advance by more than the entire block (pilot+sync+data).
    const totalT = 10 * 2 + 10 + 10 + 3 * 8 * 2 * 10;
    deck.advance(totalT);
    // Now in PAUSE phase. Even though block.pause=0, this is the last block on
    // the tape, so enterPause holds a 1ms terminating pause to emit a final
    // edge for the loader (see the terminating-edge regression test below). It
    // is therefore NOT finished after a single tiny advance.
    expect((deck as any).phase).toBe(5); // TapePhase.PAUSE
    deck.advance(1);
    expect(deck.playing).toBe(true);
    // Elapsing the terminating pause (1ms = 3500T) finishes the tape.
    deck.advance(3499);
    expect(deck.playing).toBe(false);
  });
});

// ── Regression: terminating edge at end of tape (Thundercats 128K reboot) ────
//
// A custom loader reading the final bit of the last block needs one more edge
// after the last data pulse to terminate its pulse-timing loop. If the last
// block has a zero/short pause, the tape used to freeze the level instantly —
// the loader hunted for an edge that never came, timed out, and (for turbo
// loaders like Thundercats 128K) RET-chained to 0x0000, rebooting the machine.
// enterPause now guarantees a terminating low-flip when no block follows. A
// label or a closed group after the data is not a block that follows: Kong
// Strikes Back, Catch 23 and Knight Rider end that way, and reset the machine.

describe('TapeDeck — terminating edge at end of tape', () => {
  it('holds a terminating pause and flips the level after the LAST block (pause=0)', () => {
    // Pure-data block (pilotCount 0 → straight to DATA), single 0xFF byte.
    const block = makeData(0xFF, [0xFF], {
      pilotCount: 0, bit0Pulse: 10, bit1Pulse: 10, pause: 0, source: 'pure-data',
    });
    const deck = deckWith(block);
    deck.startPlayback();

    // Play out all the data pulses: 8 bits × 2 half-pulses × 10T.
    deck.advance(8 * 2 * 10);
    expect((deck as any).phase).toBe(5); // PAUSE — NOT finished despite pause=0

    // The terminating pause is 1ms (3500T) and ends with a low-flip edge.
    // Mid-way the tape is still playing; only after the flip does it finish
    // at level low.
    deck.advance(3498);
    expect(deck.playing).toBe(true);
    deck.advance(2);
    expect(deck.playing).toBe(false);
    expect(deck.earBit).toBe(0); // terminating edge drove the level low
  });

  const last = (): DataBlock => makeData(0xFF, [0xFF], {
    pilotCount: 0, bit0Pulse: 10, bit1Pulse: 10, pause: 0, source: 'pure-data',
  });
  it.each<[string, TapeBlock[]]>([
    ['the end of a group', [{ kind: 'group-end' }]],
    ['a text label', [{ kind: 'text', text: 'end' }, { kind: 'group-end' }]],
    ['a stop-the-tape block', [{ kind: 'pause', duration: 0 }, { kind: 'tone', pulseLen: 50, count: 9 }]],
  ])('holds the last level for 1ms when only %s follows', (_name, after) => {
    const deck = deckWith(last(), ...after);
    deck.startPlayback();
    deck.advance(159);                 // all but the last T-state of 8 bits x 2 x 10T
    const before = deck.earBit;
    deck.advance(1);
    expect(deck.earBit).toBe(before ^ 1);
    deck.advance(3499);                // 1ms is 3500T at 3.5MHz
    expect(deck.playing && !deck.paused).toBe(true);
    deck.advance(1);
    expect(deck.playing && !deck.paused).toBe(false);
  });

  it('a stop for 48K machines only is no end of the tape on a 128K', () => {
    const blocks: TapeBlock[] = [last(), { kind: 'stop-if-48k' }, { kind: 'tone', pulseLen: 50, count: 9 }];
    const on128 = deckWith(...blocks);
    on128.startPlayback();
    on128.advance(160 + 50);           // straight into the tone: its first edge
    expect(on128.seconds * 3_500_000).toBeCloseTo(210, 3);
    const on48 = deckWith(...blocks);
    on48.is48K = true;
    on48.startPlayback();
    on48.advance(160 + 3499);
    expect(on48.paused).toBe(false);
    on48.advance(1);
    expect(on48.paused).toBe(true);
  });

  it('does NOT delay a zero-pause block when another block follows (continuous loaders)', () => {
    // First block pause=0 with a following tone block: the loader gets its next
    // edge from the tone, so no terminating pause must be inserted.
    const data = makeData(0xFF, [0xFF], {
      pilotCount: 0, bit0Pulse: 10, bit1Pulse: 10, pause: 0, source: 'pure-data',
    });
    const tone: ToneBlock = { kind: 'tone', pulseLen: 50, count: 100 };
    const deck = deckWith(data, tone);
    deck.startPlayback();

    deck.advance(8 * 2 * 10); // finish the data block
    deck.advance(1);          // one tick must cross straight into the tone
    expect((deck as any).playbackIdx).toBe(1);
    expect((deck as any).phase).toBe(6); // TapePhase.TONE — no 1ms stall
  });
});

// ── A tape that repeats (a TZX jump back, Tai-Pan) ───────────────────────────

describe('TapeDeck — repeat block', () => {
  const tone = (pulseLen: number): ToneBlock => ({ kind: 'tone', pulseLen, count: 1 });

  it('plays from the target again, round and round, and never finishes', () => {
    const deck = deckWith(tone(100), tone(30), tone(50), { kind: 'repeat', target: 1 });
    deck.startPlayback();
    const at: number[] = [];
    let level = deck.earBit;
    for (let t = 1; t <= 340; t++) {
      deck.advance(1);
      if (deck.earBit !== level) { at.push(t); level = deck.earBit; }
    }
    expect(at).toEqual([100, 130, 180, 210, 260, 290, 340]);
    expect(deck.finished).toBe(false);
  });

  it('stops at a stop-the-tape block each time round, and plays on when resumed', () => {
    const deck = deckWith({ kind: 'pause', duration: 0 }, tone(30), { kind: 'repeat', target: 0 });
    deck.startPlayback();
    for (let round = 0; round < 3; round++) {
      expect(deck.paused).toBe(true);
      expect(deck.position).toBe(1);
      deck.paused = false;
      const level = deck.earBit;
      deck.advance(29);
      expect(deck.earBit).toBe(level);
      deck.advance(1);
      expect(deck.earBit).toBe(level ^ 1);
    }
  });

  it('keeps a zero-pause block running straight into the part that repeats', () => {
    const data = makeData(0xFF, [0xFF], {
      pilotCount: 0, bit0Pulse: 10, bit1Pulse: 10, pause: 0, source: 'pure-data',
    });
    const deck = deckWith(tone(40), data, { kind: 'repeat', target: 0 });
    deck.startPlayback();
    deck.advance(40 + 160);
    const level = deck.earBit;
    deck.advance(40);
    expect(deck.earBit).toBe(level ^ 1);
  });

  it('gives the ROM trap the first block of the part that repeats', () => {
    const data = makeData(0xFF, [1, 2, 3]);
    const deck = deckWith(makeData(0xFF, [9]), { kind: 'text', text: 'level' }, data, { kind: 'repeat', target: 1 });
    deck.position = 3;
    expect(deck.hasRomBlock()).toBe(true);
    expect(deck.nextDataBlock()).toBe(data);
    expect(deck.position).toBe(3);
  });

  it('ends the tape rather than hang when nothing in the repeat plays', () => {
    const deck = deckWith(tone(10), { kind: 'text', text: 'x' }, { kind: 'repeat', target: 1 });
    deck.startPlayback();
    deck.advance(10);
    expect(deck.playing).toBe(false);
    expect(deck.finished).toBe(true);
    deck.position = 1;
    expect(deck.hasRomBlock()).toBe(false);
    expect(deck.peekDataBlock()).toBeNull();
  });
});

// ── Missing coverage: multi-byte direct block ───────────────────────────────

describe('TapeDeck — multi-byte direct block', () => {
  it('plays all bits of all bytes sequentially', () => {
    const block: DirectBlock = {
      kind: 'direct',
      tStatesPerSample: 10,
      pause: 0,
      usedBits: 8,
      data: new Uint8Array([0b11001100, 0b10101010]),
    };
    const deck = deckWith(block);
    deck.startPlayback();

    // First byte: 1,1,0,0,1,1,0,0 → 8 samples × 10T = 80T
    // Second byte: 1,0,1,0,1,0,1,0 → 8 samples × 10T = 80T
    // Total: 160T
    const observed: number[] = [];
    for (let i = 0; i < 16; i++) {
      observed.push(deck.earBit);
      deck.advance(10);
    }
    // First 8 bits from byte 0, next 8 from byte 1.
    expect(observed.slice(0, 8)).toEqual([1, 1, 0, 0, 1, 1, 0, 0]);
    expect(observed.slice(8, 16)).toEqual([1, 0, 1, 0, 1, 0, 1, 0]);
  });

  it('usedBits=3 on last byte of multi-byte direct block', () => {
    const block: DirectBlock = {
      kind: 'direct',
      tStatesPerSample: 10,
      pause: 0,
      usedBits: 3,
      data: new Uint8Array([0xFF, 0b101_00000]),
    };
    const deck = deckWith(block);
    deck.startPlayback();

    // 8 samples for first byte + 3 samples for second = 11 total × 10T = 110T.
    // 11th sample ends the block. After that, playing=false.
    deck.advance(110);
    expect(deck.playing).toBe(false);
  });
});

// ── Bug: recursive beginBlock for consecutive cosmetic blocks ───────────────

describe('TapeDeck — robustness: many consecutive cosmetic blocks', () => {
  it('handles 500 consecutive cosmetic blocks without stack overflow', () => {
    const cosmetic: TapeBlock[] = [];
    for (let i = 0; i < 500; i++) {
      cosmetic.push({ kind: 'group-start', name: `g${i}` } as GroupStartBlock);
    }
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(...cosmetic, tone);
    deck.startPlayback();
    // If beginBlock recurses for each cosmetic block, 500 will likely stack
    // overflow. After fix (iterative), this should reach the tone block.
    expect(deck.playing).toBe(true);
    expect((deck as any).playbackIdx).toBe(500); // tone block
  });
});

// ── tStatesToNextEdge() — surgical-loader edge predictor ────────────────────

describe('TapeDeck.tStatesToNextEdge()', () => {
  it('returns null when not playing', () => {
    const deck = deckWith({ kind: 'tone', pulseLen: 100, count: 1 } as ToneBlock);
    expect(deck.tStatesToNextEdge()).toBeNull();
  });

  it('returns null while paused', () => {
    const deck = deckWith({ kind: 'tone', pulseLen: 100, count: 1 } as ToneBlock);
    deck.startPlayback();
    deck.paused = true;
    expect(deck.tStatesToNextEdge()).toBeNull();
  });

  it('returns null in IDLE phase (no blocks)', () => {
    const deck = new TapeDeck(3_500_000);
    // Force playing=true but phase=IDLE — startPlayback with no blocks goes IDLE.
    deck.startPlayback();
    expect(deck.tStatesToNextEdge()).toBeNull();
  });

  it('returns null during PAUSE phase', () => {
    const pause: PauseBlock = { kind: 'pause', duration: 10 };
    const deck = deckWith(pause);
    deck.startPlayback();
    // Now in PAUSE phase.
    expect((deck as any).phase).toBe(5 /* PAUSE */);
    expect(deck.tStatesToNextEdge()).toBeNull();
  });

  it('returns null during DIRECT phase (sample boundaries, not edges)', () => {
    const direct: DirectBlock = {
      kind: 'direct', tStatesPerSample: 100, pause: 0, usedBits: 8,
      data: new Uint8Array([0xFF]),
    };
    const deck = deckWith(direct);
    deck.startPlayback();
    expect(deck.tStatesToNextEdge()).toBeNull();
  });

  it('returns full pulseLen at the start of a pulse', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 5 };
    const deck = deckWith(tone);
    deck.startPlayback();
    expect(deck.tStatesToNextEdge()).toBe(100);
  });

  it('decreases as the pulse is consumed', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 5 };
    const deck = deckWith(tone);
    deck.startPlayback();
    deck.advance(40);
    expect(deck.tStatesToNextEdge()).toBe(60);
  });

  it('returns 0 when the edge is overdue', () => {
    // Direct manipulation: load a pulse-mode phase then force tInPulse past
    // pulseLen without calling advance(). The accessor must clamp at 0.
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 5 };
    const deck = deckWith(tone);
    deck.startPlayback();
    (deck as any).tInPulse = 200;
    expect(deck.tStatesToNextEdge()).toBe(0);
  });
});

// ── onPlayStateChange listener ──────────────────────────────────────────────

describe('TapeDeck.onPlayStateChange listener', () => {
  it('fires on startPlayback and stopPlayback', () => {
    const tone: ToneBlock = { kind: 'tone', pulseLen: 100, count: 1 };
    const deck = deckWith(tone);
    let calls = 0;
    deck.onPlayStateChange = () => { calls++; };
    deck.startPlayback();
    expect(calls).toBe(1);
    deck.stopPlayback();
    expect(calls).toBe(2);
  });

  it('load() triggers stopPlayback which notifies the listener', () => {
    const deck = new TapeDeck(3_500_000);
    let calls = 0;
    deck.onPlayStateChange = () => { calls++; };
    // load → stopPlayback → onPlayStateChange.
    deck.load(new Uint8Array(0));
    expect(calls).toBe(1);
  });
});

// ── peekDataBlock / nextDataBlock cosmetic skip + 48K-no-stop ───────────────

describe('TapeDeck.peekDataBlock() / nextDataBlock() cosmetic-block traversal', () => {
  it('skips cosmetic blocks to reach the next data block', () => {
    const deck = deckWith(
      { kind: 'group-start', name: 'X' } as GroupStartBlock,
      { kind: 'text', text: 't' } as TextBlock,
      { kind: 'archive-info', entries: [] } as ArchiveInfoBlock,
      { kind: 'group-end' } as GroupEndBlock,
      makeData(0xFF, [42]),
    );
    const b = deck.nextDataBlock();
    expect(b?.data[0]).toBe(42);
    expect(deck.position).toBe(5);
  });

  it('on 128K, stop-if-48k is transparent and the data block is returned', () => {
    const deck = deckWith(
      { kind: 'stop-if-48k' } as StopIf48KBlock,
      makeData(0xFF, [7]),
    );
    deck.is48K = false;
    const b = deck.nextDataBlock();
    expect(b?.data[0]).toBe(7);
    expect(deck.paused).toBe(false);
  });
});

// ── skipBlock() when already playing ────────────────────────────────────────

describe('TapeDeck.skipBlock() when already playing', () => {
  it('does not run the playing=true / earBit=0 reinit when already playing', () => {
    const deck = deckWith(makeData(0xFF, [1]), makeData(0xFF, [2]));
    deck.startPlayback();
    // Move earBit to 1 deliberately and confirm skipBlock does not force it to
    // 0 via the not-yet-playing reinit branch.
    deck.earBit = 1;
    deck.position = 1;       // simulate post-trap advance
    deck.skipBlock();
    expect(deck.playing).toBe(true);
    // earBit was not cleared to 0 by the reinit branch (the pause branch sets
    // it high to drive the end-of-block drop).
    expect(deck.earBit).toBe(1);
    // The consumed block (index 0) has a 1000ms pause, so skipBlock runs that
    // out before advancing — still on the consumed block here.
    expect((deck as any).playbackIdx).toBe(0);
    deck.advance(Math.round(1000 * 3_500_000 / 1000) + 1);
    expect((deck as any).playbackIdx).toBe(1);
  });
});

// ── set-level followed by cosmetic blocks ───────────────────────────────────

describe('TapeDeck — set-level interaction with cosmetic chain', () => {
  it('sets earBit and continues iterating past cosmetic blocks to the next emitter', () => {
    const deck = deckWith(
      { kind: 'set-level', level: 1 } as SetLevelBlock,
      { kind: 'text', text: 'x' } as TextBlock,
      { kind: 'tone', pulseLen: 100, count: 1 } as ToneBlock,
    );
    deck.startPlayback();
    expect(deck.earBit).toBe(1);
    expect((deck as any).playbackIdx).toBe(2);
  });
});

// ── set-level inside playback path (visible after stopPlayback reset) ───────

describe('TapeDeck — earBit reset by stopPlayback', () => {
  it('stopPlayback clears earBit to 0 even if it was set high', () => {
    const deck = deckWith(
      { kind: 'set-level', level: 1 } as SetLevelBlock,
      { kind: 'tone', pulseLen: 100, count: 1 } as ToneBlock,
    );
    deck.startPlayback();
    expect(deck.earBit).toBe(1);
    deck.stopPlayback();
    expect(deck.earBit).toBe(0);
  });
});

// ── Direct block transition into PAUSE on last byte with pause > 0 ──────────

describe('TapeDeck — direct block last-byte → PAUSE with non-zero pause', () => {
  it('enters PAUSE with cpuClock-scaled pauseRemaining, holding the last level', () => {
    const block: DirectBlock = {
      kind: 'direct', tStatesPerSample: 10, pause: 2, usedBits: 8,
      data: new Uint8Array([0xFF]),
    };
    const deck = deckWith(block);
    deck.startPlayback();
    deck.advance(80); // exhaust the byte
    expect((deck as any).phase).toBe(5 /* PAUSE */);
    expect(deck.earBit).toBe(1);
    // 2ms × 3.5MHz = 7000T.
    expect((deck as any).pauseRemaining).toBe(7000);
  });
});

// ── Data-block pause flip — mid-flip decrement ──────────────────────────────

describe('TapeDeck — data block pause: mid-flip decrement leaves flip pending', () => {
  it('pauseFlipAt decrements without firing the earBit drop until it reaches 0', () => {
    // pause=2ms = 7000T at 3.5MHz. enterPause schedules pauseFlipAt=3500
    // (1ms). Stepping fewer than 3500T must decrement but not yet zero out —
    // this exercises the `pauseFlipAt > 0 && <= 0` else path.
    const block = makeData(0xFF, [0xFF], {
      pilotCount: 1, pilotPulse: 10, syncPulse1: 10, syncPulse2: 10,
      bit0Pulse: 10, bit1Pulse: 10, pause: 2,
    });
    const deck = deckWith(block);
    deck.startPlayback();

    // Consume pilot+sync+data → enter PAUSE.
    // rawData = [0xFF, 0xFF, 0x00] = 3 bytes = 24 bits × 2 × 10T = 480T.
    deck.advance(10 + 10 + 10 + 480);
    expect((deck as any).phase).toBe(5 /* PAUSE */);
    expect((deck as any).pauseFlipAt).toBe(3500);
    // 1 pilot + 2 sync + 48 data edges = 51 toggles from 0 → high.
    expect(deck.earBit).toBe(1);

    // Step 100T into the pause — flip should NOT yet have happened.
    deck.advance(100);
    expect((deck as any).pauseFlipAt).toBe(3400);
    expect(deck.earBit).toBe(1);

    // Step past the flip threshold; flip fires, pauseFlipAt resets to -1.
    deck.advance(3400);
    expect((deck as any).pauseFlipAt).toBe(-1);
    expect(deck.earBit).toBe(0);
  });

  it('times the 1ms hold from the CPU clock, not the 3.5MHz pulse scale', () => {
    // A 128K deck: 3.5469MHz CPU, pulses scaled from the 3.5MHz reference.
    // 1ms is round(3_546_900 / 1000) = 3547 CPU T-states.
    const deck = deckWith(makeData(0xFF, [1], { pause: 100 }));
    deck.cpuClock = 3_546_900;
    // Enter the pause directly via the ROM-trap path (holds the line high).
    deck.nextDataBlock();
    deck.skipBlock();
    expect((deck as any).pauseFlipAt).toBe(3547);
  });
});

// ── parser: a final block whose declared length equals exactly the remainder ─

describe('TAP parser — exact-fit final block', () => {
  it('parses a block where blockLen consumes the file to its last byte', () => {
    // 4-byte payload + flag + checksum = blockLen 6. Total file = 8 bytes.
    const tap = new Uint8Array([0x06, 0x00, 0xFF, 1, 2, 3, 4, 0xFF ^ 1 ^ 2 ^ 3 ^ 4]);
    const deck = new TapeDeck(3_500_000);
    const blocks = deck.parseTAP(tap);
    expect(blocks.length).toBe(1);
    expect((blocks[0] as DataBlock).data.length).toBe(4);
  });
});


// ── Overshoot carried across block boundaries ───────────────────────────────
//
// advance() is called with arbitrary T-state deltas. Whatever a finishing
// pulse, sample or pause overshoots by has already elapsed on the tape and
// must count toward the next block — otherwise every block boundary silently
// stretches the tape by up to one advance() step.

describe('TapeDeck — overshoot carried across block boundaries', () => {
  it('carries the overshoot of a pulse block into the next pulse block', () => {
    const deck = deckWith(
      { kind: 'pulses', lengths: [100] } as PulsesBlock,
      { kind: 'tone', pulseLen: 50, count: 2 } as ToneBlock,
    );
    deck.startPlayback();
    deck.advance(130);                     // edge at 100, 30 T into the tone
    expect((deck as any).playbackIdx).toBe(1);
    expect(deck.tStatesToNextEdge()).toBe(20);
  });

  it('carries the overshoot of a pause block into the next block', () => {
    const deck = deckWith(
      { kind: 'pause', duration: 1 } as PauseBlock,   // 3500 T
      { kind: 'pulses', lengths: [100] } as PulsesBlock,
    );
    deck.startPlayback();
    deck.advance(3550);
    expect((deck as any).playbackIdx).toBe(1);
    expect(deck.tStatesToNextEdge()).toBe(50);
  });

  it('carries the trailing-pause overshoot of a data block into the next block', () => {
    const block = makeData(0xFF, [0x00], {
      pilotCount: 1, pilotPulse: 10, syncPulse1: 10, syncPulse2: 10,
      bit0Pulse: 10, bit1Pulse: 10, pause: 1,
    });
    const deck = deckWith(block, { kind: 'tone', pulseLen: 100, count: 1 } as ToneBlock);
    deck.startPlayback();
    // pilot + 2 sync + 3 bytes × 16 half-pulses of 10 T = 510 T, then 3500 T.
    deck.advance(510 + 3500 + 40);
    expect((deck as any).playbackIdx).toBe(1);
    expect(deck.tStatesToNextEdge()).toBe(60);
  });

  it('carries the overshoot of a direct recording into the next block', () => {
    const direct: DirectBlock = {
      kind: 'direct', tStatesPerSample: 10, pause: 0, usedBits: 8, data: new Uint8Array([0xAA]),
    };
    const deck = deckWith(direct, { kind: 'pulses', lengths: [100] } as PulsesBlock);
    deck.startPlayback();
    deck.advance(80 + 30);                 // 8 samples, then 30 T into the pulse
    expect((deck as any).playbackIdx).toBe(1);
    expect(deck.tStatesToNextEdge()).toBe(70);
  });

  it('carries overshoot through a pulse block into a following pause', () => {
    // One 100 T pulse, then a 1 ms pause (3500 T). 3600 T in total brings
    // the pause exactly to its end: the next block is playing.
    const deck = deckWith(
      { kind: 'pulses', lengths: [100] } as PulsesBlock,
      { kind: 'pause', duration: 1 } as PauseBlock,
      { kind: 'tone', pulseLen: 1000, count: 1 } as ToneBlock,
    );
    deck.startPlayback();
    deck.advance(3600);
    expect((deck as any).playbackIdx).toBe(2);
    expect(deck.tStatesToNextEdge()).toBe(1000);
  });
});

describe('TapeDeck — levelHoldsFor', () => {
  function playing(...blocks: TapeBlock[]): TapeDeck {
    const deck = new TapeDeck(3_500_000);
    deck.blocks = blocks;
    deck.startPlayback();
    return deck;
  }

  it('is the rest of the pulse, to the T-state', () => {
    const deck = playing({ kind: 'tone', pulseLen: 1000, count: 4 } as ToneBlock);
    deck.advance(300);
    const level = deck.earBit;
    expect(deck.levelHoldsFor()).toBe(700);
    deck.advance(699);
    expect(deck.earBit).toBe(level);
    expect(deck.levelHoldsFor()).toBe(1);
    deck.advance(1);
    expect(deck.earBit).not.toBe(level);
    expect(deck.levelHoldsFor()).toBe(1000);
  });

  it('stops at the fall 1 ms into a pause, then runs to the pause\'s end', () => {
    const deck = playing(
      { kind: 'set-level', level: 1 } as SetLevelBlock,
      { kind: 'pause', duration: 10 } as PauseBlock,
      { kind: 'tone', pulseLen: 1000, count: 4 } as ToneBlock,
    );
    deck.advance(500);
    expect(deck.levelHoldsFor()).toBe(3000);
    deck.advance(3000);
    expect(deck.levelHoldsFor()).toBe(31_500);
  });

  it('goes no further than the sample in progress of a direct recording', () => {
    const deck = playing({
      kind: 'direct', tStatesPerSample: 80, pause: 0, usedBits: 8, data: Uint8Array.from([0xFF, 0x00]),
    } as DirectBlock);
    deck.advance(100);
    expect(deck.levelHoldsFor()).toBe(60);
  });

  it('is nothing while the deck is stopped or paused', () => {
    const deck = playing({ kind: 'tone', pulseLen: 1000, count: 4 } as ToneBlock);
    deck.advance(300);
    deck.paused = true;
    expect(deck.levelHoldsFor()).toBe(0);
    expect(new TapeDeck(3_500_000).levelHoldsFor()).toBe(0);
  });
});
