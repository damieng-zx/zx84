/**
 * The sound half of the 8244 and 8245: one channel, a 24-bit shift register that
 * a program loads with a pattern of highs and lows.
 *
 *   $A7, $A8, $A9  the pattern, played from bit 0 of $A9 up to bit 7 of $A7
 *   $AA  bits 0-3  volume        bit 5  shift every 4 lines, not every 16
 *        bit 4     noise         bit 7  on
 *
 * Each bit that is shifted out goes back in at the top, so the pattern repeats.
 * With noise on, bits 0 and 5 are XORed, and the result goes in at bit 15 as well.
 *
 * Boris gives bit 6 as "play once or loop". MAME's authors, who tested an 8244,
 * have the pattern loop whatever it says and the bit read as 0. That is what this
 * does.
 *
 * The chip sets the volume by the width of a pulse far above hearing. The board
 * filters that out, so the level here is simply the volume.
 *
 * Time is in half-dots, like the picture's. The register shifts as horizontal
 * blanking starts, all through the frame.
 */

import type { ChannelNotes } from '@/cores/channel-notes.ts';
import { ChannelQueue } from '@/cores/channel-tap.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { HBL_START } from './constants.ts';

const SND_VOLUME = 0x0F;
const SND_NOISE = 0x10;
const SND_FAST = 0x20;
const SND_ON = 0x80;

const PATTERN_BITS = 24;
const QUEUE = 4096;
/** The channel at full volume, in the mixer's scale. */
const OUTPUT_LEVEL = 0.5;

/** How many shifts a pattern takes to come round to itself. */
function patternPeriod(pattern: number): number {
  for (const n of [1, 2, 3, 4, 6, 8, 12]) {
    const mask = (1 << (PATTERN_BITS - n)) - 1;
    if (((pattern >> n) & mask) === (pattern & mask)) return n;
  }
  return PATTERN_BITS;
}

export class VdcSound {
  pattern = 0;
  control = 0;
  /** Lines counted, for the divide by 4 or 16. */
  private lines = 0;
  /** The bit last shifted out. */
  private out = 0;
  /** A shift is due, but the pattern was written during this line. */
  private due = false;
  private written = false;

  /** Everything before this half-dot has been played. */
  private now = 0;
  nextLine = HBL_START;
  /** Shifts since the pattern was written, up to 24. */
  private shifts = 0;
  /** The whole pattern has been shifted out. */
  onPlayed: () => void = () => {};

  /** Queue output samples while running (false in turbo). */
  audible = true;
  readonly channels = new ChannelQueue(['SOUND'], QUEUE, (out, at) => this.readNotes(out, at));
  private perSample: number;
  private left: number;
  private sum = 0;
  private readonly samples = new Float32Array(QUEUE);
  private head = 0;
  private count = 0;
  private last = 0;
  private readonly result = { left: 0, right: 0 };

  constructor(private readonly halfDotHz: number, private readonly perLine: number) {
    this.perSample = this.left = halfDotHz / 44100;
  }

  setSampleRate(rate: number): void {
    if (!Number.isFinite(rate) || rate <= 0) return;
    this.perSample = this.halfDotHz / rate;
    this.flush();
  }

  /** Power-on at half-dot `now`, the start of a frame. */
  reset(now: number): void {
    this.pattern = 0;
    this.control = 0;
    this.lines = 0;
    this.out = 0;
    this.due = this.written = false;
    this.shifts = 0;
    this.now = now;
    this.nextLine = now + HBL_START;
    this.last = 0;
    this.flush();
  }

  saveState(w: StateWriter): void {
    w.u32(this.pattern);
    w.u8(this.control);
    w.u8(this.lines & 15);
    w.u8(this.out);
    w.bool(this.due); w.bool(this.written);
    w.u8(this.shifts);
    w.f64(this.now); w.f64(this.nextLine);
  }

  /** Samples not yet played are dropped. */
  loadState(r: StateReader): void {
    this.pattern = r.u32();
    this.control = r.u8();
    this.lines = r.u8();
    this.out = r.u8();
    this.due = r.bool(); this.written = r.bool();
    this.shifts = r.u8();
    this.now = r.f64(); this.nextLine = r.f64();
    this.last = 0;
    this.flush();
  }

  /** The level now, 0 to 1. */
  get level(): number {
    return this.out !== 0 && (this.control & SND_ON) !== 0 ? (this.control & SND_VOLUME) / 15 : 0;
  }

  get sounding(): boolean {
    return (this.control & SND_ON) !== 0 && (this.control & SND_VOLUME) !== 0 && this.pattern !== 0;
  }

  /** A register written at half-dot `now`. */
  write(reg: number, val: number, now: number): void {
    this.runTo(now);
    if (reg === 0xAA) {
      this.control = val;
      return;
    }
    const shift = (0xA9 - reg) * 8;
    this.pattern = (this.pattern & ~(0xFF << shift)) | (val << shift);
    this.written = true;
  }

  runTo(now: number): void {
    while (this.now < now) {
      const to = Math.min(now, this.nextLine);
      if (this.audible) this.play(to - this.now);
      this.now = to;
      if (to === this.nextLine) {
        this.nextLine += this.perLine;
        this.endLine();
      }
    }
  }

  private endLine(): void {
    this.lines++;
    if ((this.lines & (this.control & SND_FAST ? 3 : 15)) === 0) this.due = true;
    // A line in which the pattern was written does not shift it.
    if (this.written) {
      this.written = false;
      this.shifts = 0;
    } else if (this.due) {
      this.shift();
    }
  }

  private shift(): void {
    this.due = false;
    const { pattern } = this;
    this.out = pattern & 1;
    let back = this.out;
    let next = pattern >> 1;
    if (this.control & SND_NOISE) {
      back ^= (pattern >> 5) & 1;
      next = (next & ~0x8000) | (back << 15);
    }
    this.pattern = next | (back << (PATTERN_BITS - 1));
    if (++this.shifts === PATTERN_BITS) {
      this.shifts = 0;
      this.onPlayed();
    }
  }

  /** `span` half-dots at the present level, cut into output samples. */
  private play(span: number): void {
    const { level } = this;
    while (span >= this.left) {
      this.sum += level * this.left;
      span -= this.left;
      this.left = this.perSample;
      this.emit(this.sum / this.perSample);
      this.sum = 0;
    }
    this.sum += level * span;
    this.left -= span;
  }

  private emit(level: number): void {
    if (this.count >= QUEUE) return;
    const slot = (this.head + this.count) % QUEUE;
    this.samples[slot] = level;
    if (this.channels.on) {
      this.channels.add(0, level);
      this.channels.weigh(1);
      this.channels.store(slot, OUTPUT_LEVEL);
    }
    this.count++;
  }

  /** One output sample for the mixer. It repeats the last if none is ready. */
  generateSampleStereo(): { left: number; right: number } {
    if (this.count > 0) {
      this.last = this.samples[this.head];
      this.channels.take(this.head);
      this.head = (this.head + 1) % QUEUE;
      this.count--;
    }
    this.result.left = this.result.right = this.last * OUTPUT_LEVEL;
    return this.result;
  }

  /** Drop samples not yet taken. */
  flush(): void {
    this.count = 0;
    this.sum = 0;
    this.left = this.perSample;
  }

  /** The pitch the pattern repeats at. */
  private readNotes(out: ChannelNotes, at: number): void {
    const { control, pattern } = this;
    const flat = pattern === 0 || pattern === 0xFFFFFF;
    const volume = this.sounding && !flat ? (control & SND_VOLUME) / 15 : 0;
    const noise = (control & SND_NOISE) !== 0;
    const shifts = this.halfDotHz / this.perLine / (control & SND_FAST ? 4 : 16);
    out.set(at, noise || flat ? 0 : shifts / patternPeriod(pattern), volume, noise);
  }
}
