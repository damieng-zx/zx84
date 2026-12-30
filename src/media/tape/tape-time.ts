/**
 * How long a tape plays for: the seconds each block takes to pass the head,
 * and a running total up to any point on the tape. This is what a tape counter
 * is worked out from (see tape-counter.ts), so it is real time on the tape and
 * does not depend on the machine playing it.
 */

import type { TapeBlock } from './tap.ts';

/** TZX/CDT pulse timings are authored in T-states at a 3.5MHz reference clock,
 *  regardless of the target machine. A 4MHz machine (the Amstrad CPC) must scale
 *  every pulse length by cpuClock / 3.5MHz to recover the correct real duration.
 *  See `TapeDeck.pulseScale`. */
export const TAPE_REF_HZ = 3_500_000;

/** Bits set in each byte value. */
const ONES = Uint8Array.from({ length: 256 }, (_, n) => {
  let ones = 0;
  for (let v = n; v > 0; v >>= 1) ones += v & 1;
  return ones;
});

/** T-states the first `bits` bits of a data block's byte take, two pulses each. */
export function byteTStates(byte: number, bit0Pulse: number, bit1Pulse: number, bits = 8): number {
  const ones = ONES[byte >> (8 - bits)];
  return 2 * (ones * bit1Pulse + (bits - ones) * bit0Pulse);
}

/** Seconds `block` plays for, any pause that is part of it included. Whole
 *  bytes only: the unused bits of a short last byte are counted as played. */
export function tapeBlockSeconds(block: TapeBlock): number {
  switch (block.kind) {
    case 'data': {
      let t = 0;
      if (block.pilotCount > 0) {
        t += block.pilotCount * block.pilotPulse + block.syncPulse1 + block.syncPulse2;
      }
      const bytes = block.rawBytes ?? block.data;
      for (let i = 0; i < bytes.length; i++) t += byteTStates(bytes[i], block.bit0Pulse, block.bit1Pulse);
      return t / TAPE_REF_HZ + block.pause / 1000;
    }
    case 'tone': return block.count * block.pulseLen / TAPE_REF_HZ;
    case 'pulses': return sum(block.lengths) / TAPE_REF_HZ;
    case 'csw': return sum(block.pulses) / TAPE_REF_HZ;
    case 'direct': {
      const samples = Math.max(0, (block.data.length - 1) * 8 + block.usedBits);
      return samples * block.tStatesPerSample / TAPE_REF_HZ + block.pause / 1000;
    }
    case 'pause': return block.duration / 1000;
    default: return 0;   // markers and text take no tape
  }
}

function sum(values: ArrayLike<number>): number {
  let total = 0;
  for (let i = 0; i < values.length; i++) total += values[i];
  return total;
}

/**
 * The sum of `cost(0) … cost(n - 1)` over a long run, for an `n` that mostly
 * creeps forward: it carries on from the last answer, so asking once a frame
 * costs only what was played in that frame, even over a recording of millions
 * of pulses.
 */
export class RunningSum {
  private source: unknown = null;
  private n = 0;
  private total = 0;

  /** `source` identifies the run; another one starts the sum again. */
  upTo(source: ArrayLike<number>, n: number, cost?: (value: number) => number): number {
    if (source !== this.source || n < this.n) {
      this.source = source;
      this.n = 0;
      this.total = 0;
    }
    const end = Math.min(n, source.length);
    for (; this.n < end; this.n++) this.total += cost ? cost(source[this.n]) : source[this.n];
    return this.total;
  }
}

/** Where each block of a tape starts, in seconds. Worked out once per tape. */
export class TapeTimeline {
  private blocks: readonly TapeBlock[] | null = null;
  private starts = new Float64Array(1);

  /** Seconds from the start of the tape to block `index` (the end of the tape
   *  for an index past the last). */
  startOf(blocks: readonly TapeBlock[], index: number): number {
    if (blocks !== this.blocks || this.starts.length !== blocks.length + 1) {
      this.blocks = blocks;
      this.starts = new Float64Array(blocks.length + 1);
      for (let i = 0; i < blocks.length; i++) this.starts[i + 1] = this.starts[i] + tapeBlockSeconds(blocks[i]);
    }
    return this.starts[Math.max(0, Math.min(index, blocks.length))];
  }
}
