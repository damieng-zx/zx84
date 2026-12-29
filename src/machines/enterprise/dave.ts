/**
 * Dave — the Enterprise's sound, timer and interrupt chip.
 *
 * Sources, named by their short forms in the comments below:
 *
 *  - "Specification": Intelligent Software, "DPC Sound Chip, DPC/Dave/1",
 *    issues 4 (1983) and 5 (1984), the chip maker's register description. It
 *    is also the Dave chapter of the EXOS 2.1 technical manual.
 *  - "Additions": the notes added to that chapter in the Hungarian edition of
 *    the EXOS 2.1 technical manual ("Néhány kiegészítés a DAVE
 *    dokumentációjához", ep128.hu), which give the counters' feedback taps,
 *    the edges things happen on and the order of the effects.
 *
 * Everything in the chip runs from one clock, the 8 MHz input divided by 32
 * (250 kHz: every 16 T-states of a 4 MHz Z80), called a tick here. The four
 * channels feed each other in rings (tone 0 can be filtered by tone 1, tone 1
 * by tone 2, tone 2 by the noise, and the noise clocked by tone 0), so
 * something has to be a step behind. The documents do not say what; this
 * takes all four outputs to be registers that change together, so that:
 *
 *  1. the edges and levels a channel sees from another in a tick are those of
 *     the tick before;
 *  2. the free-running polynomial counters step;
 *  3. each tone's divider counts, and when it runs out its flip-flop toggles or
 *     samples a polynomial counter; then its high pass filter may clear the
 *     flip-flop; then its ring modulator combines the result;
 *  4. the noise counter steps if its clock fell, and its output goes through
 *     the low pass filter, the high pass filter and the ring modulator;
 *  5. the 1 kHz, 50 Hz and 1 Hz timers count.
 *
 * Memory paging (ports 0xB0-0xB3) is in memory.ts. Bit 0 of port 0xBF (16K of
 * on-board RAM instead of 64K, "normally always 0" in the Additions) has no
 * effect.
 */

import type { ChannelNotes } from '@/cores/channel-notes.ts';
import { ChannelQueue } from '@/cores/channel-tap.ts';
import { EP_CPU_CLOCK } from '@/machines/enterprise/constants.ts';
import type { StereoAudioSource } from '@/machines/shared/audio-mixer.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** One interrupt source: its input level, enable and latch. */
export interface DaveIntSource { state: boolean; enable: boolean; latch: boolean }

/** What {@link Dave.debugState} reports. */
export interface DaveDebugState {
  /** Tone channels 0-2: the 12-bit divider, the distortion (0 square, 1-3
   *  the 4/5/7-bit counter), filters, and whether port 0xA7 holds it. */
  tone: { divider: number; source: number; highPass: boolean; ringMod: boolean; held: boolean }[];
  /** Port 0xA6: clock (0 = 31.25 kHz, 1-3 = tone 0-2), the variable-length
   *  counter's length, and bit 4 (`swapped`: the noise takes the 7-bit
   *  counter and the tones' 7-bit distortion the variable one). */
  noise: { clock: number; vlBits: number; swapped: boolean; lowPass: boolean; highPass: boolean; ringMod: boolean };
  left: number[]; right: number[]; dacLeft: boolean; dacRight: boolean;
  /** Port 0xA7 bits 6-5: 0 1 kHz, 1 50 Hz, 2 tone 0, 3 tone 1. */
  soundSource: number;
  sound: DaveIntSource; second: DaveIntSource; int1: DaveIntSource; int2: DaveIntSource;
  /** T-states per Dave tick: 16 (8 MHz input) or 24 (port 0xBF says 12 MHz). */
  tPerTick: number;
}

/** Peak level of one Dave output: four channels of 63. */
const FULL_SCALE = 4 * 63;

/** The noise channel's bit in a word of channel outputs; tone n has bit n. */
const NOISE = 3;

/** Which channel clocks each tone's high pass filter, and which is the other
 *  input of its ring modulator (Specification, R1, R3 and R5). */
const HIGH_PASS_BY = [1, 2, NOISE] as const;
const RING_WITH = [2, NOISE, 0] as const;

/** Register bits shared by the tones' high bytes and the noise's register. */
const HIGH_PASS = 0x40, RING_MOD = 0x80;
/** Noise register (R6). */
const SWAP = 0x10, LOW_PASS = 0x20;
/** Sound configuration register (R7). */
const DAC_LEFT = 0x08, DAC_RIGHT = 0x10;

/** The variable-length counter by R6 bits 3-2: its length and the second bit
 *  of its feedback (the first is always the top one). */
const LONG_BITS = [17, 15, 11, 9] as const;
const LONG_TAP = [13, 13, 8, 4] as const;

/** A counter's pattern repeating slower than this has no pitch to the ear, and
 *  one from a longer counter than the 7-bit is only heard as noise. */
const RUMBLE_HZ = 20;
const LONGEST_PITCHED = 7;

/** Port 0xB4 bits. A read has inputs on the even bits and latches on the odd
 *  ones; a write has enables on the even bits and latch resets on the odd. */
const INPUTS = 0x55;
const SOUND = 0x01, SECOND = 0x04, INT1 = 0x10, INT2 = 0x40;

/** Timer periods, each counting the one before: 250 kHz / 250 = 1 kHz,
 *  / 20 = 50 Hz, / 50 = 1 Hz. */
const TICKS_PER_MS = 250, MS_PER_FIFTIETH = 20, FIFTIETHS_PER_SECOND = 50;

/** Length of the state section written by the first version of this chip, which
 *  had no version number, and the version written now. */
const UNVERSIONED_STATE_LENGTH = 128;
const STATE_VERSION = 2;

/**
 * One step of an n-bit polynomial counter (Additions, "Polinom számlálók"):
 * shift left, the new bit 0 being the exclusive-or of the top bit and one other.
 * Bit 0 is the output. The sequence is 2^n-1 long.
 */
function stepCounter(state: number, bits: number, tap: number): number {
  return ((state << 1) & ((1 << bits) - 1)) | (((state >> (bits - 1)) ^ (state >> tap)) & 1);
}

/** `state` cut to `bits` bits. All zeros would never leave zero, so that
 *  becomes all ones. */
function counterState(state: number, bits: number): number {
  const mask = (1 << bits) - 1;
  return (state & mask) || mask;
}

function greatestCommonDivisor(a: number, b: number): number {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
}

export class Dave implements StereoAudioSource {
  /** Volumes 0-63 per channel: tone 0, 1, 2, noise. */
  readonly left = new Uint8Array(4);
  readonly right = new Uint8Array(4);
  /** Per-channel levels for the analyzer pane (see `ChannelQueue`). */
  readonly channels = new ChannelQueue(
    ['TONE 0', 'TONE 1', 'TONE 2', 'NOISE'], 1, (out, at) => this.readNotes(out, at));
  /** Last sample produced (0..1, the louder side), for the sound activity LED. */
  level = 0;
  /** Port 0xB5 bits 3-0: keyboard row. */
  keyboardRow = 0;
  /** Port 0xB5 bits 7-6: cassette remote relays. */
  remote = 0;
  /** Port 0xBF bits 3-2: memory wait states (0 all, 1 M1 only, 2/3 none). */
  waitMode = 0;
  /** Raised when port 0xBF changes the wait mode. */
  onWaitModeChange: ((mode: number) => void) | null = null;

  // ── Registers ────────────────────────────────────────────────────────────

  /** R0-R5: each tone's 12-bit divider, and its high byte's other bits. */
  private readonly divider = new Uint16Array(3);
  private readonly toneControl = new Uint8Array(3);
  /** R6 and R7 as written. */
  private noiseControl = 0;
  private soundConfig = 0;
  /** R20 as written: the enables, on the even bits. */
  private enables = 0;
  /** R31 bit 1: 16 T-states a tick, or 24 for a 12 MHz input. */
  private tPerTick = 16;

  // ── Sound state ──────────────────────────────────────────────────────────

  /** T-states until the next tick. */
  private untilTick = 16;
  /** Each tone's 12-bit down counter and flip-flop. */
  private readonly count = new Uint16Array(3);
  private readonly flipFlop = new Uint8Array(3);
  /** The polynomial counters. What they hold at power-on is not known, and
   *  only their place in the sequence depends on it. */
  private poly4 = 0xF;
  private poly5 = 0x1F;
  private poly7 = 0x7F;
  private polyLong = 0x1FFFF;
  /** Ticks into the 31.25 kHz clock's cycle of eight; it falls at 0. */
  private noisePhase = 0;
  /** The noise bit being held for output, after the filters. */
  private noiseBit = 0;
  /** The four channels' outputs, a bit each, and those of the tick before. */
  private out = 0;
  private lastOut = 0;

  // ── Timers and interrupts ────────────────────────────────────────────────

  /** What each timer has left to count before it runs out (0: next time). */
  private msCount = TICKS_PER_MS - 1;
  private fiftiethCount = MS_PER_FIFTIETH - 1;
  private secondCount = FIFTIETHS_PER_SECOND - 1;
  /** Port 0xB4 as read: the input levels, and the latches. */
  private inputs = INT1 | INT2;
  private latches = 0;

  // ── Sample being made ────────────────────────────────────────────────────

  /** What each side puts out now, 0 to FULL_SCALE. */
  private leftNow = 0;
  private rightNow = 0;
  /** Those times the T-states they lasted, and the T-states. */
  private leftArea = 0;
  private rightArea = 0;
  private duration = 0;
  private readonly sample = { left: 0, right: 0 };

  /** The Z80's /INT: asserted while any source's latch is set. */
  get irq(): boolean { return this.latches !== 0; }

  /** "Reset clears all 22 internal registers" (Specification). */
  reset(): void {
    this.untilTick = 16;
    this.flipFlop.fill(0);
    this.poly4 = 0xF;
    this.poly5 = 0x1F;
    this.poly7 = 0x7F;
    this.polyLong = 0x1FFFF;
    this.noisePhase = this.noiseBit = 0;
    this.out = this.lastOut = 0;
    this.msCount = TICKS_PER_MS - 1;
    this.fiftiethCount = MS_PER_FIFTIETH - 1;
    this.secondCount = FIFTIETHS_PER_SECOND - 1;
    this.inputs = INT1 | INT2;
    for (let reg = 0; reg < 0x20; reg++) this.write(reg, 0);
    this.count.fill(0);
    this.discardSample();
    this.level = 0;
  }

  /** A write to register `reg` (port 0xA0 + reg). Paging (0x10-0x13) is
   *  handled by the machine; everything else lands here. */
  write(reg: number, value: number): void {
    switch (reg) {
      case 0x00: case 0x02: case 0x04:
        this.setDivider(reg >> 1, (this.divider[reg >> 1] & 0xF00) | value);
        break;
      case 0x01: case 0x03: case 0x05:
        this.toneControl[reg >> 1] = value & 0xF0;
        this.setDivider(reg >> 1, (this.divider[reg >> 1] & 0x0FF) | ((value & 0x0F) << 8));
        break;
      case 0x06:
        this.noiseControl = value;
        this.polyLong = counterState(this.polyLong, LONG_BITS[(value >> 2) & 3]);
        break;
      case 0x07:
        this.soundConfig = value;
        for (let ch = 0; ch < 3; ch++) if (value & (1 << ch)) this.hold(ch);
        this.updateLevels();
        break;
      case 0x08: case 0x09: case 0x0A: case 0x0B:
        this.left[reg & 3] = value & 0x3F;
        this.updateLevels();
        break;
      case 0x0C: case 0x0D: case 0x0E: case 0x0F:
        this.right[reg & 3] = value & 0x3F;
        this.updateLevels();
        break;
      case 0x14:
        // A latch goes out when its reset bit is written, and stays out while
        // its source is disabled (Additions, "B4h port").
        this.enables = value & INPUTS;
        this.latches &= ~value & (this.enables << 1);
        break;
      case 0x15:
        this.keyboardRow = value & 0x0F;
        this.remote = (value >> 6) & 3;
        break;
      case 0x1F: {
        // The tick under way keeps its length; the next has the new one.
        this.tPerTick = value & 0x02 ? 24 : 16;
        const mode = (value >> 2) & 3;
        if (mode !== this.waitMode) {
          this.waitMode = mode;
          this.onWaitModeChange?.(mode);
        }
        break;
      }
    }
  }

  /** The counter takes a new divider when it next runs out, or at once if the
   *  channel is being held at its preset. */
  private setDivider(ch: number, divider: number): void {
    this.divider[ch] = divider;
    if (this.soundConfig & (1 << ch)) this.count[ch] = divider;
  }

  /** R7 bits 2-0 keep a tone's counter at its preset and its flip-flop at 0
   *  (Additions, "A7h port"). */
  private hold(ch: number): void {
    this.count[ch] = this.divider[ch];
    this.flipFlop[ch] = 0;
  }

  /** Port 0xB4 as the CPU reads it. */
  readInterrupts(): number { return this.inputs | this.latches; }

  /** The settings and interrupt sources as written, for the debugger's
   *  `chip_state`. Reads nothing that a port read would change. */
  debugState(): DaveDebugState {
    const noise = this.noiseControl;
    const source = (bit: number): DaveIntSource => ({
      state: (this.inputs & bit) !== 0,
      enable: (this.enables & bit) !== 0,
      latch: (this.latches & (bit << 1)) !== 0,
    });
    return {
      tone: Array.from(this.divider, (divider, ch) => ({
        divider,
        source: (this.toneControl[ch] >> 4) & 3,
        highPass: (this.toneControl[ch] & HIGH_PASS) !== 0,
        ringMod: (this.toneControl[ch] & RING_MOD) !== 0,
        held: (this.soundConfig & (1 << ch)) !== 0,
      })),
      noise: {
        clock: noise & 3,
        vlBits: LONG_BITS[(noise >> 2) & 3],
        swapped: (noise & SWAP) !== 0,
        lowPass: (noise & LOW_PASS) !== 0,
        highPass: (noise & HIGH_PASS) !== 0,
        ringMod: (noise & RING_MOD) !== 0,
      },
      left: [...this.left],
      right: [...this.right],
      dacLeft: (this.soundConfig & DAC_LEFT) !== 0,
      dacRight: (this.soundConfig & DAC_RIGHT) !== 0,
      soundSource: (this.soundConfig >> 5) & 3,
      sound: source(SOUND),
      second: source(SECOND),
      int1: source(INT1),
      int2: source(INT2),
      tPerTick: this.tPerTick,
    };
  }

  /** The level of INT1, which Nick's VINT drives. The external inputs are
   *  "negative edge triggered" (Specification). */
  setInt1(high: boolean): void {
    if (high) {
      this.inputs |= INT1;
    } else if (this.inputs & INT1) {
      this.inputs &= ~INT1;
      this.latch(INT1);
    }
  }

  /** Set a source's latch, which only works while it is enabled. */
  private latch(source: number): void { this.latches |= (this.enables & source) << 1; }

  /** A timer source ran out: its flip-flop, which port 0xB4 shows, toggles, and
   *  either edge of it sets the latch. */
  private toggleTimer(source: number): void {
    this.inputs ^= source;
    this.latch(source);
  }

  /** Advance by `t` Z80 T-states. `mixAudio` false skips sample accumulation
   *  (turbo) but keeps the sound state, timers and interrupts running. */
  advance(t: number, mixAudio: boolean): void {
    while (t >= this.untilTick) {
      if (mixAudio) this.accumulate(this.untilTick);
      t -= this.untilTick;
      this.untilTick = this.tPerTick;
      this.tick();
    }
    this.untilTick -= t;
    if (mixAudio && t > 0) this.accumulate(t);
  }

  /** One period of the 250 kHz clock, in the order the file's header gives. */
  private tick(): void {
    const { out, noiseControl, soundConfig, count, flipFlop } = this;
    const fell = this.lastOut & ~out;

    // The 4- and 5-bit counters always run at 250 kHz. So does the 7-bit one,
    // unless R6 bit 4 has given it to the noise channel in exchange for the
    // variable-length one.
    const swapped = (noiseControl & SWAP) !== 0;
    this.poly4 = stepCounter(this.poly4, 4, 2);
    this.poly5 = stepCounter(this.poly5, 5, 2);
    if (swapped) this.stepLong();
    else this.poly7 = stepCounter(this.poly7, 7, 5);

    const soundSource = (soundConfig >> 5) & 3;
    let next = 0;
    for (let ch = 0; ch < 3; ch++) {
      const control = this.toneControl[ch];
      if (!(soundConfig & (1 << ch))) {
        if (count[ch] > 0) {
          count[ch]--;
        } else {
          // The specification has a divider of 0 giving 125 kHz, and it does
          // here. The Additions report that real chips do not do it reliably.
          count[ch] = this.divider[ch];
          switch ((control >> 4) & 3) {
            case 0: flipFlop[ch] ^= 1; break;
            case 1: flipFlop[ch] = this.poly4 & 1; break;
            case 2: flipFlop[ch] = this.poly5 & 1; break;
            case 3: flipFlop[ch] = (swapped ? this.polyLong : this.poly7) & 1; break;
          }
          // The interrupt comes from the divider itself, before any effect.
          if (soundSource === ch + 2) this.toggleTimer(SOUND);
        }
      }
      // The filter clears the flip-flop itself, so a square wave filtered by a
      // faster one starts each half cycle high: twice the frequency.
      if ((control & HIGH_PASS) && (fell >> HIGH_PASS_BY[ch]) & 1) flipFlop[ch] = 0;
      let bit = flipFlop[ch];
      if (control & RING_MOD) bit ^= ((out >> RING_WITH[ch]) & 1) ^ 1;
      next |= bit << ch;
    }

    // The noise counter steps on falling edges: of the 31.25 kHz clock, which is
    // a square wave of eight ticks, or of a tone channel's output.
    this.noisePhase = (this.noisePhase + 1) & 7;
    const clock = noiseControl & 3;
    const clocked = clock === 0 ? this.noisePhase === 0 : ((fell >> (clock - 1)) & 1) !== 0;
    if (clocked) {
      if (swapped) this.poly7 = stepCounter(this.poly7, 7, 5);
      else this.stepLong();
    }
    // The low pass filter takes the counter's output when tone 2 falls, instead
    // of whenever the counter steps; the high pass one clears what was taken.
    if (noiseControl & LOW_PASS ? (fell & 0x04) !== 0 : clocked) {
      this.noiseBit = (swapped ? this.poly7 : this.polyLong) & 1;
    }
    if ((noiseControl & HIGH_PASS) && (fell & 0x01)) this.noiseBit = 0;
    let noise = this.noiseBit;
    if (noiseControl & RING_MOD) noise ^= ((out >> 1) & 1) ^ 1;
    next |= noise << NOISE;

    this.lastOut = out;
    if (next !== out) {
      this.out = next;
      this.updateLevels();
    }
    this.tickTimers(soundSource);
  }

  private stepLong(): void {
    const length = (this.noiseControl >> 2) & 3;
    this.polyLong = stepCounter(this.polyLong, LONG_BITS[length], LONG_TAP[length]);
  }

  private tickTimers(soundSource: number): void {
    if (this.msCount-- > 0) return;
    this.msCount = TICKS_PER_MS - 1;
    if (soundSource === 0) this.toggleTimer(SOUND);
    if (this.fiftiethCount-- > 0) return;
    this.fiftiethCount = MS_PER_FIFTIETH - 1;
    if (soundSource === 1) this.toggleTimer(SOUND);
    if (this.secondCount-- > 0) return;
    this.secondCount = FIFTIETHS_PER_SECOND - 1;
    this.toggleTimer(SECOND);
  }

  // ── Output ───────────────────────────────────────────────────────────────

  /**
   * One side's contribution from channel `ch`. The channels take turns at the
   * side's D/A converter, each giving its volume while its output is high and
   * nothing while it is low. In D/A mode channel 0's volume is there for all
   * four turns (Specification, R7-R15; Additions, "A7h port").
   */
  private sideLevel(volumes: Uint8Array, dac: boolean, ch: number): number {
    if (dac) return ch === 0 ? volumes[0] * 4 : 0;
    return (this.out >> ch) & 1 ? volumes[ch] : 0;
  }

  /** Work out both sides again after an output, volume or D/A mode changes. */
  private updateLevels(): void {
    const dacLeft = (this.soundConfig & DAC_LEFT) !== 0, dacRight = (this.soundConfig & DAC_RIGHT) !== 0;
    let left = 0, right = 0;
    for (let ch = 0; ch < 4; ch++) {
      left += this.sideLevel(this.left, dacLeft, ch);
      right += this.sideLevel(this.right, dacRight, ch);
    }
    this.leftNow = left;
    this.rightNow = right;
  }

  /** The outputs stay as they are for `t` T-states. */
  private accumulate(t: number): void {
    this.leftArea += this.leftNow * t;
    this.rightArea += this.rightNow * t;
    this.duration += t;
    const { channels } = this;
    if (!channels.on) return;
    const dacLeft = (this.soundConfig & DAC_LEFT) !== 0, dacRight = (this.soundConfig & DAC_RIGHT) !== 0;
    for (let ch = 0; ch < 4; ch++) {
      const both = this.sideLevel(this.left, dacLeft, ch) + this.sideLevel(this.right, dacRight, ch);
      channels.add(ch, both / 2 * t);
    }
    channels.weigh(t);
  }

  // ── Notes ────────────────────────────────────────────────────────────────

  /** The note on each channel, at its louder side. A side in D/A mode plays
   *  samples, not its channels. */
  private readNotes(out: ChannelNotes, at: number): void {
    const { noiseControl, soundConfig } = this;
    const tickHz = EP_CPU_CLOCK / this.tPerTick;
    const level = (ch: number): number => Math.max(
      soundConfig & DAC_LEFT ? 0 : this.left[ch], soundConfig & DAC_RIGHT ? 0 : this.right[ch]) / 63;

    for (let ch = 0; ch < 3; ch++) {
      const ticks = this.toneCycle(ch);
      const hz = ticks > 0 ? tickHz / ticks : 0;
      const rumble = this.toneSource(ch) !== 0 && hz < RUMBLE_HZ;
      out.set(at + ch, hz, ticks === 0 ? 0 : level(ch), ticks < 0 || rumble, this.toneIsRough(ch));
    }

    // The noise counter steps once a cycle of its clock.
    const clock = noiseControl & 3;
    const clockTicks = clock === 0 ? 8 : this.toneCycle(clock - 1);
    const pitched = clockTicks > 0 && (noiseControl & SWAP) !== 0;
    const hz = pitched ? tickHz / (clockTicks * 127) : 0;
    out.set(at + NOISE, hz, clockTicks === 0 ? 0 : level(NOISE), hz < RUMBLE_HZ,
      (noiseControl & (LOW_PASS | HIGH_PASS | RING_MOD)) !== 0);
  }

  /** Which waveform a tone has: 0 square, else the length of its counter. */
  private toneSource(ch: number): number {
    const source = (this.toneControl[ch] >> 4) & 3;
    if (source < 3) return source === 0 ? 0 : source + 3;
    return this.noiseControl & SWAP ? LONG_BITS[(this.noiseControl >> 2) & 3] : 7;
  }

  /**
   * Ticks in one cycle of a tone: 0 if it never changes, -1 if it is noise. A
   * counter runs on between the samples the tone takes of it, so the pattern is
   * shorter, or stuck on one bit, where the two lengths share a factor.
   */
  private toneCycle(ch: number): number {
    if (this.soundConfig & (1 << ch)) return 0;
    const step = this.divider[ch] + 1;
    const bits = this.toneSource(ch);
    if (bits === 0) return this.filterDoubles(ch) ? step : 2 * step;
    if (bits > LONGEST_PITCHED) return -1;
    const length = (1 << bits) - 1;
    const samples = length / greatestCommonDivisor(length, step % length);
    if (samples === 1) return 0;
    // Only the 4-bit counter's length has factors, so that a part of it can be still.
    if (samples < length && this.poly4Still(ch, step, samples)) return 0;
    return step * samples;
  }

  /** Whether the next `samples` bits tone `ch` takes of the 4-bit counter are alike. */
  private poly4Still(ch: number, step: number, samples: number): boolean {
    let state = this.poly4;
    for (let i = (this.count[ch] + 1) % 15; i > 0; i--) state = stepCounter(state, 4, 2);
    const first = state & 1;
    for (let n = 1; n < samples; n++) {
      for (let i = step % 15; i > 0; i--) state = stepCounter(state, 4, 2);
      if ((state & 1) !== first) return false;
    }
    return true;
  }

  /** Whether a square wave is cleared in every half cycle by a faster tone, so
   *  that each half starts afresh: twice the frequency. */
  private filterDoubles(ch: number): boolean {
    const by = HIGH_PASS_BY[ch];
    if (!(this.toneControl[ch] & HIGH_PASS) || by === NOISE) return false;
    return !(this.soundConfig & (1 << by)) && this.toneSource(by) === 0
      && 2 * (this.divider[by] + 1) <= this.divider[ch] + 1;
  }

  private toneIsRough(ch: number): boolean {
    const control = this.toneControl[ch];
    if (control & RING_MOD) return true;
    return (control & HIGH_PASS) !== 0 && !(this.toneSource(ch) === 0 && this.filterDoubles(ch));
  }

  private discardSample(): void {
    this.leftArea = this.rightArea = this.duration = 0;
    this.channels.discard();
  }

  /** The mixer's hook, once per host sample: the average output since the last.
   *  The object returned is reused by the next call. */
  generateSampleStereo(): { left: number; right: number } {
    // No time since the last sample: the average is what is being put out now.
    if (this.duration === 0) this.accumulate(1);
    const { sample } = this;
    const scale = 1 / (this.duration * FULL_SCALE);
    sample.left = this.leftArea * scale;
    sample.right = this.rightArea * scale;
    this.level = Math.max(sample.left, sample.right);
    if (this.channels.on) this.channels.store(0, 1 / FULL_SCALE);
    this.discardSample();
    return sample;
  }

  // ── Saved state ──────────────────────────────────────────────────────────

  saveState(w: StateWriter): void {
    w.u8(STATE_VERSION);
    for (let ch = 0; ch < 3; ch++) {
      w.u16(this.divider[ch]);
      w.u8(this.toneControl[ch]);
      w.u16(this.count[ch]);
      w.u8(this.flipFlop[ch]);
    }
    w.u8(this.noiseControl);
    w.u8(this.soundConfig);
    w.raw(this.left);
    w.raw(this.right);
    w.u8(this.poly4);
    w.u8(this.poly5);
    w.u8(this.poly7);
    w.u32(this.polyLong);
    w.u8(this.noisePhase);
    w.u8(this.noiseBit);
    w.u8(this.out);
    w.u8(this.lastOut);
    w.f64(this.untilTick);
    w.u8(this.tPerTick);
    w.u8(this.msCount);
    w.u8(this.fiftiethCount);
    w.u8(this.secondCount);
    w.u8(this.enables);
    w.u8(this.inputs);
    w.u8(this.latches);
    w.u8(this.keyboardRow);
    w.u8(this.remote);
    w.u8(this.waitMode);
  }

  loadState(r: StateReader): void {
    if (r.remaining === UNVERSIONED_STATE_LENGTH) {
      this.loadUnversioned(r);
    } else {
      const version = r.u8();
      if (version !== STATE_VERSION) throw new Error(`Unknown Dave state version ${version}`);
      for (let ch = 0; ch < 3; ch++) {
        this.divider[ch] = r.u16() & 0xFFF;
        this.toneControl[ch] = r.u8() & 0xF0;
        this.count[ch] = r.u16() & 0xFFF;
        this.flipFlop[ch] = r.u8() & 1;
      }
      this.noiseControl = r.u8();
      this.soundConfig = r.u8();
      r.rawInto(this.left);
      r.rawInto(this.right);
      this.poly4 = r.u8();
      this.poly5 = r.u8();
      this.poly7 = r.u8();
      this.polyLong = r.u32();
      this.noisePhase = r.u8() & 7;
      this.noiseBit = r.u8() & 1;
      this.out = r.u8() & 0x0F;
      this.lastOut = r.u8() & 0x0F;
      this.untilTick = r.f64();
      this.tPerTick = r.u8();
      this.msCount = r.u8();
      this.fiftiethCount = r.u8();
      this.secondCount = r.u8();
      this.enables = r.u8() & INPUTS;
      this.inputs = r.u8() & INPUTS;
      this.latches = r.u8();
      this.keyboardRow = r.u8() & 0x0F;
      this.remote = r.u8() & 3;
      this.waitMode = r.u8() & 3;
    }
    this.settleLoadedState();
  }

  /** The section older snapshots have. It kept places in tables of noise in
   *  place of the counters, so the counters start again. */
  private loadUnversioned(r: StateReader): void {
    for (let i = 0; i < 20; i++) r.u8();                   // noise table places and outputs
    this.poly4 = this.poly5 = this.poly7 = this.polyLong = -1;
    let noise = (r.u8() & 3) << 2;
    if (r.bool()) noise |= SWAP;
    const clockLeft = r.i32() & 3;                         // ticks before the 31.25 kHz clock toggles
    this.noisePhase = (r.bool() ? 7 : 3) - clockLeft;
    this.msCount = r.i32();
    this.fiftiethCount = r.i32();
    this.secondCount = r.i32();
    const partTick = r.f64();
    this.tPerTick = r.u8();
    this.untilTick = this.tPerTick - partTick;
    let config = 0;
    for (let ch = 0; ch < 3; ch++) {
      this.divider[ch] = r.i32() & 0xFFF;
      this.count[ch] = r.i32();
      if (!r.bool()) config |= 1 << ch;
      this.flipFlop[ch] = r.u8() & 1;
      let control = (r.u8() & 3) << 4;
      if (r.bool()) control |= HIGH_PASS;
      if (r.bool()) control |= RING_MOD;
      this.toneControl[ch] = control;
    }
    this.out = this.lastOut = 0;
    for (let ch = 0; ch < 4; ch++) if (r.bool()) this.out |= 1 << ch;
    for (let ch = 0; ch < 4; ch++) if (r.bool()) this.lastOut |= 1 << ch;
    noise |= r.u8() & 3;
    r.u8();                                                // the noise clock's last level
    r.u8();                                                // the counter's output
    this.noiseBit = r.u8() & 1;
    if (r.bool()) noise |= LOW_PASS;
    if (r.bool()) noise |= HIGH_PASS;
    if (r.bool()) noise |= RING_MOD;
    this.noiseControl = noise;
    r.rawInto(this.left);
    r.rawInto(this.right);
    if (r.bool()) config |= DAC_LEFT;
    if (r.bool()) config |= DAC_RIGHT;
    this.soundConfig = config | ((r.u8() & 3) << 5);
    this.inputs = this.enables = this.latches = 0;
    for (let i = 0; i < 4; i++) if (r.bool()) this.inputs |= 1 << (i * 2);
    for (let i = 0; i < 4; i++) if (r.bool()) this.enables |= 1 << (i * 2);
    for (let i = 0; i < 4; i++) if (r.bool()) this.latches |= 2 << (i * 2);
    this.keyboardRow = r.u8() & 0x0F;
    this.remote = r.u8() & 3;
    this.waitMode = r.u8() & 3;
  }

  /** Bring what was loaded within what the chip can hold, so a damaged file
   *  cannot stop a counter, and work out what follows from it. */
  private settleLoadedState(): void {
    this.tPerTick = this.tPerTick === 24 ? 24 : 16;
    if (!(this.untilTick > 0 && this.untilTick <= 24)) this.untilTick = this.tPerTick;
    this.poly4 = counterState(this.poly4, 4);
    this.poly5 = counterState(this.poly5, 5);
    this.poly7 = counterState(this.poly7, 7);
    this.polyLong = counterState(this.polyLong, LONG_BITS[(this.noiseControl >> 2) & 3]);
    this.msCount = Math.min(Math.max(this.msCount, 0), TICKS_PER_MS - 1);
    this.fiftiethCount = Math.min(Math.max(this.fiftiethCount, 0), MS_PER_FIFTIETH - 1);
    this.secondCount = Math.min(Math.max(this.secondCount, 0), FIFTIETHS_PER_SECOND - 1);
    this.latches &= this.enables << 1;
    for (let ch = 0; ch < 4; ch++) {
      this.left[ch] &= 0x3F;
      this.right[ch] &= 0x3F;
    }
    this.updateLevels();
    this.discardSample();
  }

  /** The mixer's sample-rate hook: the averaging needs nothing. */
  setSampleRate(_rate: number): void { /* sample-rate independent */ }
}
