/**
 * The TIA's sound: two channels alike, each a divider, a pair of shift registers
 * and a 4-bit volume.
 *
 *   AUDFx  bits 0-4  the divider passes one tick in AUDF + 1
 *   AUDCx  bits 0-3  how the shift registers feed each other: the waveform
 *   AUDVx  bits 0-3  volume
 *
 * The chip's line counter makes the sound clock, two uneven ticks a line, so it
 * is the TV standard's line rate doubled. Each divided tick shifts a 5-bit
 * register and, when that allows it, a 4-bit one, whose last bit is the output.
 * AUDC 0 and 11 hold the output high, so the volume alone is what is heard: that
 * is how programs play samples.
 *
 * The update rules are those of a published study of the chip's schematics. The
 * two outputs are added here in proportion. On a console they meet in a
 * resistor network that squashes loud pairs a little, which is not modelled.
 *
 * Time is in colour clocks, as in the TIA.
 */

import type { ChannelNotes } from '@/cores/channel-notes.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { VideoChipSound } from '@/machines/shared/video-chip-sound.ts';
import { CLOCKS_PER_LINE } from './constants.ts';

/** AUDC, AUDF and AUDV of channel 0; channel 1's are each the next register. */
const AUDC0 = 0x15, AUDF0 = 0x17, AUDV0 = 0x19;
/** Where in a line the output changes. */
const FIRST_TICK = 36, SECOND_TICK = 148;
const TICKS_PER_LINE = 2;
const LOUDEST = 15;

/** Divided ticks to one cycle of each waveform that has a pitch, by AUDC. */
const PERIODS: readonly number[] = [0, 15, 0, 0, 2, 2, 31, 31, 0, 31, 31, 0, 6, 6, 93, 93];
/** Waveforms with neither a steady level nor a pitch the ear would name. */
const isNoise = (audc: number): boolean => audc === 2 || audc === 3 || audc === 8;
/** Waveforms with a pitch, but that buzz: the ear may pick out another. */
const isRough = (audc: number): boolean => audc === 1 || audc === 7 || audc === 9;

/** One channel's shift registers, as nine bits: 0-4 the 5-bit one and 5-8 the
 *  4-bit one. Bit 8 is the output. */
const OUTPUT = 0x100;

/** The registers after a divided tick with this AUDC. */
export function shiftSound(state: number, audc: number): number {
  const bit = (n: number): number => (state >> n) & 1;
  const low = audc & 3, high = audc >> 2;
  const five = state & 0x1F, four = state >> 5;

  const into5 = audc === 0
    || ((low !== 0 ? bit(2) : bit(8)) ^ bit(4)) !== 0
    || (five === 0 && (low !== 0 || four === 0));
  const shifted5 = ((five << 1) & 0x1F) | (into5 ? 1 : 0);

  const clocked = low < 2 || (low === 2 ? five === 8 || five === 24 : bit(4) !== 0);
  if (!clocked) return (four << 5) | shifted5;

  let into4: boolean;
  if (audc === 0) into4 = true;
  else if (high === 0) into4 = (bit(7) ^ bit(8)) !== 0 || four === 0;
  else if (high === 1) into4 = bit(5) === 0;
  else if (high === 2) into4 = bit(4) !== 0;
  else into4 = bit(7) === 0 || (four & 7) === 5;
  return (((four << 1) & 0xF) | (into4 ? 1 : 0)) << 5 | shifted5;
}

export class TiaSound extends VideoChipSound {
  private readonly divider = new Uint8Array(2);
  private readonly shift = new Uint16Array(2);
  /** The colour clock of the line that `now` is. */
  private place = 0;

  /** `regs` are the TIA's registers, read live. */
  constructor(regs: Uint8Array, clockHz: number) {
    super(regs, clockHz, ['CH 0', 'CH 1']);
  }

  /** Power on at colour clock `clock`, the start of a line. */
  reset(clock: number): void {
    this.divider.fill(0);
    this.shift.fill(0);
    this.place = 0;
    this.syncClocks(clock);
  }

  /** The line counter starts again at colour clock `clock` (RSYNC). */
  restartLine(clock: number): void {
    this.advanceTo(clock);
    this.place = this.now - clock;
  }

  /** Whether channel `n`'s output is high. */
  high(n: number): boolean { return (this.shift[n] & OUTPUT) !== 0; }

  /** A channel is being heard: a waveform turned up, or a volume that programs
   *  playing samples would be changing. */
  get sounding(): boolean {
    return (this.volume(0) !== 0 && this.regs[AUDC0] % 11 !== 0) || (this.volume(1) !== 0 && this.regs[AUDC0 + 1] % 11 !== 0);
  }

  private volume(n: number): number { return this.regs[AUDV0 + n] & 0x0F; }

  private tick(n: number): void {
    // The divider is a counter that starts again when it matches AUDF, so one
    // that AUDF has dropped below goes on round.
    if (this.divider[n] !== (this.regs[AUDF0 + n] & 0x1F)) {
      this.divider[n] = (this.divider[n] + 1) & 0x1F;
      return;
    }
    this.divider[n] = 0;
    this.shift[n] = shiftSound(this.shift[n], this.regs[AUDC0 + n] & 0x0F);
  }

  advanceTo(clock: number): void {
    while (this.now < clock) {
      const next = this.place < FIRST_TICK ? FIRST_TICK : this.place < SECOND_TICK ? SECOND_TICK : CLOCKS_PER_LINE;
      let span = Math.min(next - this.place, clock - this.now);
      if (this.audible) {
        span = Math.min(span, this.sampleCycles);
        const a = this.high(0) ? this.volume(0) / (2 * LOUDEST) : 0;
        const b = this.high(1) ? this.volume(1) / (2 * LOUDEST) : 0;
        if (this.channels.on) {
          this.channels.add(0, a * span);
          this.channels.add(1, b * span);
          this.channels.weigh(span);
        }
        this.addLevel(a + b, span);
      }
      this.now += span;
      this.place += span;
      if (this.place === CLOCKS_PER_LINE) this.place = 0;
      else if (this.place === FIRST_TICK || this.place === SECOND_TICK) { this.tick(0); this.tick(1); }
    }
  }

  protected readNotes(out: ChannelNotes, at: number): void {
    const ticks = (this.clockHz / CLOCKS_PER_LINE) * TICKS_PER_LINE;
    for (let n = 0; n < 2; n++) {
      const audc = this.regs[AUDC0 + n] & 0x0F;
      const period = PERIODS[audc];
      const hz = period === 0 ? 0 : ticks / ((this.regs[AUDF0 + n] & 0x1F) + 1) / period;
      out.set(at + n, hz, this.volume(n) / LOUDEST, isNoise(audc), isRough(audc));
    }
  }

  saveState(w: StateWriter): void {
    w.raw(this.divider);
    w.u16(this.shift[0]); w.u16(this.shift[1]);
    w.u8(this.place);
    w.f64(this.now);
  }

  loadState(r: StateReader): void {
    r.rawInto(this.divider);
    this.shift[0] = r.u16(); this.shift[1] = r.u16();
    this.place = r.u8();
    this.now = r.f64();
    this.flush();
  }
}
