/**
 * The separate channels behind a sound chip's mixed output, for a display to
 * show one by one. Off, it costs its chip a test per sample; the mix the chip
 * plays is the same either way.
 */

import { BandLimitedStep } from '@/utils/band-limited-step.ts';
import type { ChannelNotes } from './channel-notes.ts';

export interface ChannelTap {
  /** What the chip calls its channels, in order. */
  readonly names: readonly string[];
  /** Set for a source that is not a sound chip's voices, such as speech. */
  readonly aside?: boolean;
  on: boolean;
  /** The levels behind the output sample last generated, one per name, into
   *  `out` from index `at`. Unfiltered: they may stand off zero. */
  read(out: Float32Array, at: number): void;
  /** What each channel is playing now, one per name, into `out` from channel
   *  `at`. Works whether or not the tap is on. Absent where the source cannot
   *  tell. */
  readonly notes?: (out: ChannelNotes, at: number) => void;
}

/**
 * A tap for a chip that adds up its channels as it is clocked and then produces
 * an output sample. `slots` is the length of the chip's output queue, for one
 * that runs ahead of the mixer: each sample's channels are kept in the same slot.
 */
export class ChannelQueue implements ChannelTap {
  on = false;
  private readonly sum: Float64Array;
  private weight = 0;
  private queue: Float32Array | null = null;
  private taken = 0;
  /** A resampler per channel, for a chip whose output is band-limited. */
  private steps: BandLimitedStep[] | null = null;

  constructor(
    readonly names: readonly string[], private readonly slots = 1,
    readonly notes?: (out: ChannelNotes, at: number) => void,
  ) {
    this.sum = new Float64Array(names.length);
  }

  /** Add to channel `i`'s part of the sample being made. */
  add(i: number, level: number): void { this.sum[i] += level; }

  /** How much `add` has been given for each channel: clocks, or their time. */
  weigh(weight: number): void { this.weight += weight; }

  /** Finish a sample: each channel's average times `scale` goes in `slot`. */
  store(slot: number, scale: number): void {
    const { sum, names } = this;
    const queue = this.queue ??= new Float32Array(names.length * this.slots);
    const k = this.weight > 0 ? scale / this.weight : 0;
    for (let i = 0; i < names.length; i++) queue[slot * names.length + i] = sum[i] * k;
    this.discard();
  }

  /** Band-limited, in place of `add`: channel `i` is at `level` from `age` output
   *  samples (0 to 1) before the sample being made. */
  step(i: number, level: number, age: number): void {
    this.steps ??= this.names.map(() => new BandLimitedStep());
    this.steps[i].set(level, age);
  }

  /** Finish a sample made with `step`: each channel, filtered as the mix is. */
  storeSteps(slot: number, scale: number): void {
    const { steps, names } = this;
    const queue = this.queue ??= new Float32Array(names.length * this.slots);
    for (let i = 0; i < names.length; i++) queue[slot * names.length + i] = steps ? steps[i].next() * scale : 0;
    this.discard();
  }

  /** Drop the sample being made. */
  discard(): void {
    this.sum.fill(0);
    this.weight = 0;
  }

  /** The mixer is taking the sample in `slot`. */
  take(slot: number): void { this.taken = slot; }

  read(out: Float32Array, at: number): void {
    const count = this.names.length;
    for (let i = 0; i < count; i++) out[at + i] = this.queue ? this.queue[this.taken * count + i] : 0;
  }
}
