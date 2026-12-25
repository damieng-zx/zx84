import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { PulseRecorder } from '@/media/tape/pulse-recorder.ts';
import { TapeDeck } from '@/media/tape/tap.ts';
import { CLOCK } from './asic.ts';

// A keyboard scan also samples FE, including all eight rows. MGT 3.0
// scans in bursts of up to 18. A loader keeps reading for many more.
const POLL_GAP = CLOCK / 10000; // 100 µs
const POLL_RUN = 64;
const IDLE = CLOCK / 4;

// A full 512 KiB at two transitions per bit plus pilots and headers.
// Reserve an extra slot to detect overflow instead of exporting a prefix.
export const MAX_PULSES = 1 << 24;

export class SamCassette {
  readonly deck = new TapeDeck(CLOCK);
  readonly recorder = new PulseRecorder(MAX_PULSES + 1);
  autoRewind = true;
  rewindPending = false;
  userOverride = false;
  sampled = false;
  private automatic = false;
  private cursor = 0;
  private lastRead = -Infinity;
  private lastPoll = -Infinity;
  private run = 0;

  get running(): boolean { return this.deck.playing && !this.deck.paused; }
  get loading(): boolean { return this.running && this.cursor - this.lastPoll < IDLE; }

  saveState(w: StateWriter): void {
    w.bool(this.userOverride); w.bool(this.automatic); w.bool(this.sampled); w.bool(this.rewindPending);
    w.f64(this.cursor); w.f64(this.lastRead); w.f64(this.lastPoll); w.f64(this.run);
    this.recorder.saveState(w);
    this.deck.saveState(w);
  }

  loadState(r: StateReader): void {
    this.userOverride = r.bool(); this.automatic = r.bool(); this.sampled = r.bool(); this.rewindPending = r.bool();
    this.cursor = r.f64(); this.lastRead = r.f64(); this.lastPoll = r.f64(); this.run = r.f64();
    if (!Number.isSafeInteger(this.cursor) || this.cursor < 0 || !Number.isSafeInteger(this.run) ||
        this.run < 0 || !(this.lastRead <= this.cursor) || !(this.lastPoll <= this.cursor)) {
      throw new Error('Invalid cassette clock');
    }
    this.recorder.loadState(r);
    this.deck.loadState(r);
    this.deck.validatePosition();
  }

  reset(): void {
    this.recorder.reset();
    this.cursor = 0;
    this.sampled = false;
    if (this.automatic) this.deck.paused = true;
    this.resetAdvance();
  }

  resetAdvance(): void {
    this.rewindPending = false;
    this.automatic = false;
    this.lastPoll = this.lastRead = -Infinity;
    this.run = 0;
  }

  // Called at the input sample edge, at debugger stops and on frame exit.
  // Advance even when no keyboard row is read. Pauses consume no tape time.
  advance(now: number): void {
    const elapsed = now - this.cursor;
    this.cursor = now;
    if (!this.running) return;
    this.deck.advance(elapsed);
    if (!this.running) {
      // A TZX stop is just as binding as the user's pause button.
      this.userOverride = this.deck.paused;
      this.resetAdvance();
      this.rewindPending = !this.deck.playing && this.deck.finished && this.autoRewind;
    } else if (this.automatic && !this.loading && !this.deck.finished) {
      // Park between loads. A manually started tape keeps running.
      this.deck.paused = true;
      this.resetAdvance();
    }
  }

  read(now: number): number {
    const deck = this.deck;
    if (!deck.loaded) return 0x40;
    this.advance(now);
    if (!this.userOverride && !deck.finished) {
      this.run = now - this.lastRead <= POLL_GAP ? this.run + 1 : 1;
      this.lastRead = now;
      if (this.run >= POLL_RUN) {
        this.lastPoll = now;
        if (!this.running) {
          this.automatic = true;
          deck.paused = false;
          if (!deck.playing) deck.startPlayback();
          if (deck.paused) this.userOverride = true;
        }
      }
    }
    if (!this.running) return 0x40;
    this.sampled = true;
    return deck.earBit << 6;
  }
}
