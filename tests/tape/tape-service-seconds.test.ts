/** Decks that are not a TapeDeck tell the tape counter where they are too. */

import { describe, it, expect } from 'vitest';
import { AudioCassette } from '@/machines/shared/audio-cassette.ts';
import { AudioCassetteTapeService } from '@/machines/shared/audio-cassette-tape-service.ts';
import { MtxCassette } from '@/machines/mtx/mtx-tape.ts';
import { OricTape } from '@/machines/oric/oric-tape.ts';
import { pulsesToWav } from '@/media/tape/wav-writer.ts';

describe('tape time without a pulse deck', () => {
  it('Apple: the recording played so far', () => {
    const machine = { cassette: new AudioCassette() };
    const tape = new AudioCassetteTapeService(machine);
    expect(tape.seconds).toBe(0);
    // Two seconds of square wave: 2000 pulses of 1000 cycles at 1MHz.
    tape.mountWav(pulsesToWav(new Uint32Array(2000).fill(1000), 1_000_000, 0), 'a.wav');
    machine.cassette.advanceTo(10);
    tape.play();
    machine.cassette.advanceTo(10.75);
    expect(tape.seconds).toBeCloseTo(0.75, 3);
    tape.rewind();
    expect(tape.seconds).toBe(0);
  });

  it('Oric: the pulses played, in CPU cycles, and the part of the one playing', () => {
    const deck = new OricTape(1_000_000);
    expect(deck.seconds).toBe(0);
    deck.mount([{ kind: 'pulses', lengths: [1000, 2000, 4000] }]);
    deck.paused = false;
    deck.setMotor(true);
    deck.advance(1500);
    expect(deck.seconds).toBeCloseTo(0.0015, 9);
    deck.advance(9000);
    expect(deck.seconds).toBeCloseTo(0.007, 9);
  });

  it('MTX: the bytes read, at 2400 baud', () => {
    const tape = new MtxCassette();
    tape.mount(new Uint8Array(900));
    tape.readChunk(600);
    expect(tape.seconds).toBe(2);
    tape.rewind();
    expect(tape.seconds).toBe(0);
  });
});
