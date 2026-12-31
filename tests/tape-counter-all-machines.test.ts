/**
 * Every machine with a cassette turns the tape counter: a two-second recording
 * goes in reading nothing, reads its length when the tape has been wound to the
 * end, and nothing again once it is rewound.
 *
 * A run of pulses stands for the tape on machines with a
 * pulse deck. The rest are given their own bytes in their own test files; here
 * they must still answer.
 */

import { factoryFor } from './machine-factories.ts';
import { describe, it, expect } from 'vitest';
import { registry } from '@/machines/registry.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';

/** Two seconds of tone in two blocks, at the 3.5MHz reference. */
const recording = (): TapeBlock[] => [
  { kind: 'csw', pulses: new Uint32Array(1000).fill(3500) },
  { kind: 'csw', pulses: new Uint32Array(1000).fill(3500) },
];

/** Decks whose tape is not a list of blocks, so there is nothing to seek to. */
const WITHOUT_BLOCKS = ['apple1', 'apple2', 'atari', 'mtx', 'oric', 'ti99'];

const machines = registry.flatMap(entry => {
  const model = entry.models[0];
  const m = factoryFor(entry)(model, null);
  const tape = m.services.tape;
  return tape ? [{ kind: entry.kind as string, tape }] : [];
});

describe('the tape counter on every machine', () => {
  it('finds the machines', () => {
    expect(machines.length).toBeGreaterThan(15);
  });

  it.each(machines)('$kind reads nothing with no tape in', ({ tape }) => {
    expect(tape.seconds).toBe(0);
  });

  it.each(machines.filter(m => !WITHOUT_BLOCKS.includes(m.kind)))('$kind follows the tape to a block and back', ({ tape }) => {
    tape.restoreStash({ blocks: recording(), position: 0, paused: true }, 'tone');
    expect(tape.seconds).toBe(0);
    tape.seek(1);
    expect(tape.seconds).toBeCloseTo(1, 6);
    tape.seek(2);
    expect(tape.seconds).toBeCloseTo(2, 6);
    tape.rewind();
    expect(tape.seconds).toBe(0);
  });
});
