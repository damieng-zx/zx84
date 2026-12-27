/**
 * What the sound half of a Commodore video chip has in common, the VIC's in the
 * VIC-20 and the TED's in the Plus/4: a register file read live, a clock the
 * machine runs lazily to its own cycle, and the queue of output samples the
 * mixer takes one at a time. The voices are each chip's own: its `advanceTo`
 * steps them and hands every cycle's level to `addLevel`.
 */

import type { ChannelNotes } from '@/cores/channel-notes.ts';
import { ChannelQueue } from '@/cores/channel-tap.ts';

const SAMPLE_BUFFER = 8192;

export abstract class VideoChipSound {
  /** Clocks run so far. */
  now = 0;
  /** Queue output samples while clocking (false in turbo). */
  audible = true;
  readonly channels: ChannelQueue;

  private cyclesPerSample: number;
  private sampleLeft: number;
  private sum = 0;
  private sumCount = 0;
  private readonly samples = new Float32Array(SAMPLE_BUFFER);
  private sampleHead = 0;
  private sampleCount = 0;
  private lastSample = 0;
  private readonly lastOut = { left: 0, right: 0 };

  /** `regs` is the video chip's register file, read live. */
  constructor(protected readonly regs: Uint8Array, protected readonly clockHz: number, voices: string[]) {
    this.channels = new ChannelQueue(voices, SAMPLE_BUFFER, (out, at) => this.readNotes(out, at));
    this.cyclesPerSample = clockHz / 44100;
    this.sampleLeft = this.cyclesPerSample;
  }

  /** The note on each voice, from entry `at`. */
  protected abstract readNotes(out: ChannelNotes, at: number): void;
  /** Run the chip to cycle `t`. */
  abstract advanceTo(t: number): void;

  setSampleRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) return;
    this.cyclesPerSample = this.clockHz / rate;
    this.flush();
  }

  /** Bring the chip's clock to `t` without stepping it (after a reset or a
   *  restore, where `now` came back in the state). */
  syncClocks(t: number): void {
    this.now = t;
    this.flush();
  }

  /** One cycle's output level, 0..1: a sample is the mean of its cycles. */
  protected addLevel(level: number): void {
    this.sum += level;
    this.sumCount++;
    if (--this.sampleLeft <= 0) {
      this.sampleLeft += this.cyclesPerSample;
      this.emit(this.sum / this.sumCount);
      this.sum = 0;
      this.sumCount = 0;
    }
  }

  private emit(v: number): void {
    if (this.sampleCount >= SAMPLE_BUFFER) return;
    const slot = (this.sampleHead + this.sampleCount) % SAMPLE_BUFFER;
    this.samples[slot] = v;
    if (this.channels.on) this.channels.store(slot, 1);
    this.sampleCount++;
  }

  /** One output sample for the mixer (it repeats the last when none is queued). */
  generateSampleStereo(): { left: number; right: number } {
    if (this.sampleCount > 0) {
      this.lastSample = this.samples[this.sampleHead];
      this.channels.take(this.sampleHead);
      this.sampleHead = (this.sampleHead + 1) % SAMPLE_BUFFER;
      this.sampleCount--;
    }
    this.lastOut.left = this.lastOut.right = this.lastSample;
    return this.lastOut;
  }

  /** Drop queued samples and the sample in progress (after turbo or a restore). */
  flush(): void {
    this.sampleCount = 0;
    this.sum = 0;
    this.sumCount = 0;
    this.sampleLeft = this.cyclesPerSample;
  }
}
