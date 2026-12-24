/**
 * Dave — the Enterprise's sound, timer and interrupt chip.
 *
 * Sound: three tone channels (12-bit dividers, each of which can be distorted
 * through a 4/5/7-bit polynomial counter, high-pass filtered by its neighbour
 * and ring-modulated) and a noise channel clocked from a 31.25kHz oscillator
 * or one of the tones, with 6-bit left and right volumes per channel and a
 * DAC mode that turns channel 0's volumes into a sample output.
 *
 * Timers: a 1kHz/50Hz/tone-driven "sound" interrupt and a 1Hz interrupt,
 * plus two external inputs — INT1 is Nick's VINT, INT2 is unused here. Each
 * source has an enable and a latch (port 0xB4); the Z80's /INT is low while
 * any latch is set.
 *
 * Dave counts at 250kHz (its 8MHz input / 32; /48 when port 0xBF says the
 * input is 12MHz), which with the 4MHz Z80 is one tick per 16 T-states. The
 * channel network follows ep128emu's `dave.cpp`, the most complete public
 * description of the chip; the code is not derived from it.
 */

import { ChannelQueue } from '@/cores/channel-tap.ts';
import type { StereoAudioSource } from '@/machines/shared/audio-mixer.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** A maximal-length polynomial counter's output sequence, read backwards as
 *  Dave's counters run: `bits` long, taps at `tap` and the top bit. */
function polyTable(bits: number, tap: number): Uint8Array {
  const top = 1 << (bits - 1);
  const second = 1 << (tap - 1);
  const len = (1 << bits) - 1;
  const out = new Uint8Array(len);
  let sr = 0xFFFFFFFF;
  for (let n = len - 1; n >= 0; n--) {
    const b0 = (sr & top) ? 1 : 0;
    const b1 = (sr & second) ? 1 : 0;
    out[n] = b0;
    sr = ((sr << 1) | (b0 ^ b1)) >>> 0;
  }
  return out;
}

const POLY4 = polyTable(4, 3);
const POLY5 = polyTable(5, 3);
const POLY7 = polyTable(7, 6);
const POLY9 = polyTable(9, 5);
const POLY11 = polyTable(11, 9);
const POLY15 = polyTable(15, 14);
const POLY17 = polyTable(17, 14);
/** The variable-length counter's choices, as port 0xA6 bits 3-2 pick them. */
const VL_TABLES = [POLY17, POLY15, POLY11, POLY9];

/** Tone distortion source (port 0xA1/A3/A5 bits 5-4). */
const SRC_SQUARE = 0, SRC_POLY4 = 1, SRC_POLY5 = 2, SRC_POLY7 = 3;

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

/** Peak level of one Dave output: four channels of 63 plus tape feedback. */
const FULL_SCALE = 4 * 63;

export class Dave implements StereoAudioSource {
  // ── Polynomial counters ─────────────────────────────────────────────────
  private p4 = 0; private p5 = 0; private p7 = 0; private pVL = 0;
  private s4 = 0; private s5 = 0; private s7 = 0; private sVL = 0;
  private vlTable: Uint8Array = POLY17;
  /** Port 0xA6 bit 4: the noise channel takes the 7-bit counter and the
   *  tones' "7-bit" distortion takes the variable-length one instead. */
  private noiseIs7bit = false;

  // ── Timebase ────────────────────────────────────────────────────────────
  private clk31k = 0; private clk31kState = 0;
  private clk1k = 0; private clk50 = 0; private clk1 = 0;
  /** Dave ticks per Z80 T-state run so far, as a remainder. */
  private tRemainder = 0;
  /** T-states per Dave tick: 16, or 24 when port 0xBF bit 1 says 12MHz. */
  private tPerTick = 16;

  // ── Tone channels 0-2 ───────────────────────────────────────────────────
  private readonly freq = new Int32Array(3);
  private readonly phase = new Int32Array(3);
  private readonly run = new Uint8Array([1, 1, 1]);
  private readonly osc = new Uint8Array(3);
  private readonly src = new Uint8Array(3);
  private readonly highPass = new Uint8Array(3);
  private readonly ringMod = new Uint8Array(3);
  /** Channel outputs this tick and last tick, 0-3 (3 = noise). */
  private readonly out = new Uint8Array(4);
  private readonly prev = new Uint8Array(4);

  // ── Noise channel 3 ─────────────────────────────────────────────────────
  /** Port 0xA6 bits 1-0: 0 = 31.25kHz, 1-3 = tone channel 0-2's output. */
  private noiseClock = 0;
  private noiseClockPrev = 0;
  private noiseIn = 0;
  private noiseHeld = 0;
  private noiseLowPass = false;
  private noiseHighPass = false;
  private noiseRingMod = false;

  // ── Mixer ───────────────────────────────────────────────────────────────
  readonly left = new Uint8Array(4);
  readonly right = new Uint8Array(4);
  readonly channels = new ChannelQueue(['TONE 0', 'TONE 1', 'TONE 2', 'NOISE']);
  private dacLeft = false;
  private dacRight = false;
  private sumL = 0; private sumR = 0; private sumN = 0;
  /** Last sample produced (0..1 per side), for the sound activity LED. */
  level = 0;

  // ── Interrupts ──────────────────────────────────────────────────────────
  /** Port 0xA7 bits 6-5: the sound interrupt's source. */
  private sndSource = 0;
  private sndState = 0; private secState = 0; private int1State = 0; private int2State = 0;
  private sndEnable = false; private secEnable = false; private int1Enable = false; private int2Enable = false;
  private sndLatch = false; private secLatch = false; private int1Latch = false; private int2Latch = false;

  /** The Z80's /INT: low while any latch is set. */
  get irq(): boolean { return this.sndLatch || this.secLatch || this.int1Latch || this.int2Latch; }

  // ── Other Dave I/O ──────────────────────────────────────────────────────
  /** Port 0xB5 bits 3-0: keyboard row. */
  keyboardRow = 0;
  /** Port 0xB5 bits 7-6: cassette remote relays. */
  remote = 0;
  /** Port 0xBF bits 3-2: memory wait states (0 all, 1 M1 only, 2/3 none). */
  waitMode = 0;

  /** Raised when port 0xBF changes the wait mode. */
  onWaitModeChange: ((mode: number) => void) | null = null;

  reset(): void {
    this.p4 = this.p5 = this.p7 = this.pVL = 0;
    this.s4 = this.s5 = this.s7 = this.sVL = 0;
    this.clk31k = this.clk31kState = 0;
    this.clk1k = this.clk50 = this.clk1 = 0;
    this.tRemainder = 0;
    this.phase.fill(0);
    this.osc.fill(0);
    this.out.fill(0);
    this.prev.fill(0);
    this.noiseClockPrev = this.noiseIn = this.noiseHeld = 0;
    this.sumL = this.sumR = this.sumN = 0;
    this.level = 0;
    this.sndState = this.secState = 0;
    this.int1State = this.int2State = 1;
    for (let r = 0; r < 0x20; r++) this.write(r, 0);
    this.write(0x14, 0xAA);    // clear every latch
  }

  /** A write to Dave's register `reg` (port 0xA0 + reg). Paging (0x10-0x13)
   *  is handled by the machine; everything else lands here. */
  write(reg: number, value: number): void {
    switch (reg & 0x1F) {
      case 0x00: case 0x02: case 0x04: {
        const ch = reg >> 1;
        this.freq[ch] = (this.freq[ch] & 0xF00) | value;
        break;
      }
      case 0x01: case 0x03: case 0x05: {
        const ch = reg >> 1;
        this.freq[ch] = (this.freq[ch] & 0xFF) | ((value & 0x0F) << 8);
        this.src[ch] = (value >> 4) & 3;
        this.highPass[ch] = (value >> 6) & 1;
        this.ringMod[ch] = (value >> 7) & 1;
        break;
      }
      case 0x06: {
        this.noiseClock = value & 3;
        const vl = (value >> 2) & 3;
        this.vlTable = vl === 0 ? POLY17 : vl === 1 ? POLY15 : vl === 2 ? POLY11 : POLY9;
        this.pVL %= this.vlTable.length;
        this.noiseIs7bit = (value & 0x10) !== 0;
        this.noiseLowPass = (value & 0x20) !== 0;
        this.noiseHighPass = (value & 0x40) !== 0;
        this.noiseRingMod = (value & 0x80) !== 0;
        break;
      }
      case 0x07:
        // Bits 0-2 hold a tone channel in sync (stopped, output low); on
        // release it restarts from a full period.
        for (let ch = 0; ch < 3; ch++) {
          if (value & (1 << ch)) { this.run[ch] = 0; this.osc[ch] = 0; }
          else if (!this.run[ch]) { this.phase[ch] = this.freq[ch]; this.run[ch] = 1; }
        }
        this.dacLeft = (value & 0x08) !== 0;
        this.dacRight = (value & 0x10) !== 0;
        this.sndSource = (value >> 5) & 3;
        break;
      case 0x08: case 0x09: case 0x0A: case 0x0B:
        this.left[reg & 3] = value & 0x3F;
        break;
      case 0x0C: case 0x0D: case 0x0E: case 0x0F:
        this.right[reg & 3] = value & 0x3F;
        break;
      case 0x14: {
        // Even bits enable a source, odd bits clear its latch. A disabled
        // source cannot hold its latch either.
        this.sndEnable = (value & 0x01) !== 0;
        if (!this.sndEnable || (value & 0x02)) this.sndLatch = false;
        this.secEnable = (value & 0x04) !== 0;
        if (!this.secEnable || (value & 0x08)) this.secLatch = false;
        this.int1Enable = (value & 0x10) !== 0;
        if (!this.int1Enable || (value & 0x20)) this.int1Latch = false;
        this.int2Enable = (value & 0x40) !== 0;
        if (!this.int2Enable || (value & 0x80)) this.int2Latch = false;
        break;
      }
      case 0x15:
        this.keyboardRow = value & 0x0F;
        this.remote = (value >> 6) & 3;
        break;
      case 0x1F: {
        this.tPerTick = (value & 0x02) ? 24 : 16;
        const mode = (value >> 2) & 3;
        if (mode !== this.waitMode) {
          this.waitMode = mode;
          this.onWaitModeChange?.(mode);
        }
        break;
      }
    }
  }

  /** Port 0xB4: each source's current state in the even bit and its latch
   *  in the odd one. */
  readInterrupts(): number {
    return (this.sndState | (this.sndLatch ? 2 : 0))
      | ((this.secState | (this.secLatch ? 2 : 0)) << 2)
      | ((this.int1State | (this.int1Latch ? 2 : 0)) << 4)
      | ((this.int2State | (this.int2Latch ? 2 : 0)) << 6);
  }

  /** Dave's settings and interrupt sources as written, for the debugger's
   *  `chip_state`. Reads nothing that a port read would change. */
  debugState(): DaveDebugState {
    const tone = [0, 1, 2].map(ch => ({
      divider: this.freq[ch], source: this.src[ch], highPass: this.highPass[ch] !== 0,
      ringMod: this.ringMod[ch] !== 0, held: this.run[ch] === 0,
    }));
    const src = (state: number, enable: boolean, latch: boolean) => ({ state: state !== 0, enable, latch });
    return {
      tone,
      noise: {
        clock: this.noiseClock, vlBits: [17, 15, 11, 9][VL_TABLES.indexOf(this.vlTable)],
        swapped: this.noiseIs7bit, lowPass: this.noiseLowPass, highPass: this.noiseHighPass, ringMod: this.noiseRingMod,
      },
      left: [...this.left], right: [...this.right], dacLeft: this.dacLeft, dacRight: this.dacRight,
      soundSource: this.sndSource,
      sound: src(this.sndState, this.sndEnable, this.sndLatch),
      second: src(this.secState, this.secEnable, this.secLatch),
      int1: src(this.int1State, this.int1Enable, this.int1Latch),
      int2: src(this.int2State, this.int2Enable, this.int2Latch),
      tPerTick: this.tPerTick,
    };
  }

  /** INT1 (Nick's VINT). Dave latches the falling edge of its input — the
   *  line goes low at the end of a block that had VINT set. */
  setInt1(high: boolean): void {
    const prev = this.int1State;
    this.int1State = high ? 1 : 0;
    if (this.int1Enable && prev && !high) this.int1Latch = true;
  }

  /** Advance Dave by `t` Z80 T-states. `mixAudio` false skips sample
   *  accumulation (turbo) but keeps the timers and interrupts running. */
  advance(t: number, mixAudio: boolean): void {
    this.tRemainder += t;
    const per = this.tPerTick;
    while (this.tRemainder >= per) {
      this.tRemainder -= per;
      this.tick(mixAudio);
    }
  }

  /** One 250kHz Dave cycle. */
  private tick(mixAudio: boolean): void {
    // Polynomial counters run free; whichever one the noise channel uses is
    // instead clocked by the noise channel's clock source (below).
    if (--this.p4 < 0) this.p4 = POLY4.length - 1;
    this.s4 = POLY4[this.p4];
    if (--this.p5 < 0) this.p5 = POLY5.length - 1;
    this.s5 = POLY5[this.p5];
    const clockSrc = this.noiseClock === 0 ? this.clk31kState : this.out[this.noiseClock - 1];
    const noiseEdge = clockSrc < this.noiseClockPrev;
    this.noiseClockPrev = clockSrc;
    if (!this.noiseIs7bit) {
      if (--this.p7 < 0) this.p7 = POLY7.length - 1;
      this.s7 = POLY7[this.p7];
      if (noiseEdge) {
        if (--this.pVL < 0) this.pVL = this.vlTable.length - 1;
        this.sVL = this.vlTable[this.pVL];
        this.noiseIn = this.sVL;
        if (!this.noiseLowPass) this.noiseHeld = this.sVL;
      }
    } else {
      if (noiseEdge) {
        if (--this.p7 < 0) this.p7 = POLY7.length - 1;
        this.s7 = POLY7[this.p7];
        this.noiseIn = this.s7;
        if (!this.noiseLowPass) this.noiseHeld = this.s7;
      }
      if (--this.pVL < 0) this.pVL = this.vlTable.length - 1;
      this.sVL = this.vlTable[this.pVL];
    }

    // Timebase and the tone dividers.
    this.clk31k--;
    this.clk1k--;
    for (let ch = 0; ch < 3; ch++) this.phase[ch] -= this.run[ch];

    // The sound interrupt's source is read before anything reloads: the 1kHz
    // or 50Hz divider, or a tone channel's divider, running out.
    const kHz = this.clk1k < 0;
    if (kHz) this.clk50--;
    const src = this.sndSource;
    const sndEvent = src === 0 ? kHz : src === 1 ? kHz && this.clk50 < 0 : this.phase[src - 2] < 0;
    if (kHz) {
      this.clk1k = 249;
      if (this.clk50 < 0) {
        this.clk50 = 19;
        if (--this.clk1 < 0) {
          this.clk1 = 49;
          this.secState ^= 1;
          if (this.secEnable) this.secLatch = true;
        }
      }
    }
    if (sndEvent) {
      this.sndState ^= 1;
      if (this.sndEnable) this.sndLatch = true;
    }
    if (this.clk31k < 0) { this.clk31k = 3; this.clk31kState ^= 1; }

    // The channel network, evaluated 3, 2, 1, 0 so each filter and ring
    // modulator sees its source channel's state as ep128emu orders them.
    const out = this.out, prev = this.prev;
    prev[3] = out[3];
    if (this.noiseLowPass && out[2] < prev[2]) this.noiseHeld = this.noiseIn;
    if (this.noiseHighPass && out[0] < prev[0]) this.noiseHeld = 0;
    out[3] = this.noiseRingMod ? this.noiseHeld ^ (out[1] ^ 1) : this.noiseHeld;

    this.toneChannel(2, 3, 0);
    this.toneChannel(1, 2, 3);
    this.toneChannel(0, 1, 2);

    if (!mixAudio) return;
    let l = 0, r = 0;
    if (this.dacLeft) l = this.left[0] << 2;
    else for (let ch = 0; ch < 4; ch++) if (out[ch]) l += this.left[ch];
    if (this.dacRight) r = this.right[0] << 2;
    else for (let ch = 0; ch < 4; ch++) if (out[ch]) r += this.right[ch];
    if (this.channels.on) {
      // Each at its louder side; channel 0's volumes are the sample in DAC mode.
      for (let ch = 0; ch < 4; ch++) {
        const left = this.dacLeft ? (ch === 0 ? l : 0) : out[ch] ? this.left[ch] : 0;
        const right = this.dacRight ? (ch === 0 ? r : 0) : out[ch] ? this.right[ch] : 0;
        this.channels.add(ch, Math.max(left, right));
      }
      this.channels.weigh(1);
    }
    this.sumL += l;
    this.sumR += r;
    this.sumN++;
  }

  /** Tone channel `ch`: its divider, distortion, a high-pass reset on the
   *  falling edge of channel `hpFrom` and ring modulation by `rmFrom`. */
  private toneChannel(ch: number, hpFrom: number, rmFrom: number): void {
    const out = this.out, prev = this.prev;
    prev[ch] = out[ch];
    if (this.phase[ch] < 0) {
      this.phase[ch] = this.freq[ch];
      switch (this.src[ch]) {
        case SRC_SQUARE: this.osc[ch] ^= 1; break;
        case SRC_POLY4: this.osc[ch] = this.s4; break;
        case SRC_POLY5: this.osc[ch] = this.s5; break;
        case SRC_POLY7: this.osc[ch] = this.noiseIs7bit ? this.sVL : this.s7; break;
      }
    }
    if (this.highPass[ch] && out[hpFrom] < prev[hpFrom]) this.osc[ch] = 0;
    out[ch] = this.ringMod[ch] ? this.osc[ch] ^ (out[rmFrom] ^ 1) : this.osc[ch];
  }

  /** The mixer's PSG hook: the average output since the last sample, DC
   *  blocked so a parked channel at full volume does not hold a level. */
  generateSampleStereo(): { left: number; right: number } {
    const n = this.sumN || 1;
    const l = this.sumL / (n * FULL_SCALE);
    const r = this.sumR / (n * FULL_SCALE);
    this.sumL = this.sumR = this.sumN = 0;
    if (this.channels.on) this.channels.store(0, 1 / FULL_SCALE);
    this.level = l > r ? l : r;
    // Raw: the mixer's DC blocker centres it.
    return { left: l, right: r };
  }

  // ── Snapshot state ──────────────────────────────────────────────────────

  /** The counters, timebase, channel network, mixer settings, interrupt
   *  sources and latches, and the I/O latches. Paging is the memory's. */
  saveState(w: StateWriter): void {
    w.u32(this.p4); w.u32(this.p5); w.u32(this.p7); w.u32(this.pVL);
    w.u8(this.s4); w.u8(this.s5); w.u8(this.s7); w.u8(this.sVL);
    w.u8(VL_TABLES.indexOf(this.vlTable)); w.bool(this.noiseIs7bit);
    w.i32(this.clk31k); w.u8(this.clk31kState); w.i32(this.clk1k); w.i32(this.clk50); w.i32(this.clk1);
    w.f64(this.tRemainder); w.u8(this.tPerTick);
    for (let ch = 0; ch < 3; ch++) {
      w.i32(this.freq[ch]); w.i32(this.phase[ch]); w.u8(this.run[ch]); w.u8(this.osc[ch]);
      w.u8(this.src[ch]); w.u8(this.highPass[ch]); w.u8(this.ringMod[ch]);
    }
    w.raw(this.out); w.raw(this.prev);
    w.u8(this.noiseClock); w.u8(this.noiseClockPrev); w.u8(this.noiseIn); w.u8(this.noiseHeld);
    w.bool(this.noiseLowPass); w.bool(this.noiseHighPass); w.bool(this.noiseRingMod);
    w.raw(this.left); w.raw(this.right); w.bool(this.dacLeft); w.bool(this.dacRight);
    w.u8(this.sndSource);
    w.u8(this.sndState); w.u8(this.secState); w.u8(this.int1State); w.u8(this.int2State);
    w.bool(this.sndEnable); w.bool(this.secEnable); w.bool(this.int1Enable); w.bool(this.int2Enable);
    w.bool(this.sndLatch); w.bool(this.secLatch); w.bool(this.int1Latch); w.bool(this.int2Latch);
    w.u8(this.keyboardRow); w.u8(this.remote); w.u8(this.waitMode);
  }

  /** Restore {@link saveState}. The machine re-reads `waitMode` itself. */
  loadState(r: StateReader): void {
    this.p4 = r.u32(); this.p5 = r.u32(); this.p7 = r.u32(); this.pVL = r.u32();
    this.s4 = r.u8(); this.s5 = r.u8(); this.s7 = r.u8(); this.sVL = r.u8();
    const vl = VL_TABLES[r.u8()];
    if (!vl) throw new Error('Snapshot is corrupt (Dave noise counter)');
    this.vlTable = vl; this.noiseIs7bit = r.bool();
    this.clk31k = r.i32(); this.clk31kState = r.u8(); this.clk1k = r.i32(); this.clk50 = r.i32(); this.clk1 = r.i32();
    this.tRemainder = r.f64(); this.tPerTick = r.u8() === 24 ? 24 : 16;
    for (let ch = 0; ch < 3; ch++) {
      this.freq[ch] = r.i32(); this.phase[ch] = r.i32(); this.run[ch] = r.u8(); this.osc[ch] = r.u8();
      this.src[ch] = r.u8() & 3; this.highPass[ch] = r.u8(); this.ringMod[ch] = r.u8();
    }
    r.rawInto(this.out); r.rawInto(this.prev);
    this.noiseClock = r.u8() & 3; this.noiseClockPrev = r.u8(); this.noiseIn = r.u8(); this.noiseHeld = r.u8();
    this.noiseLowPass = r.bool(); this.noiseHighPass = r.bool(); this.noiseRingMod = r.bool();
    r.rawInto(this.left); r.rawInto(this.right); this.dacLeft = r.bool(); this.dacRight = r.bool();
    this.sndSource = r.u8() & 3;
    this.sndState = r.u8(); this.secState = r.u8(); this.int1State = r.u8(); this.int2State = r.u8();
    this.sndEnable = r.bool(); this.secEnable = r.bool(); this.int1Enable = r.bool(); this.int2Enable = r.bool();
    this.sndLatch = r.bool(); this.secLatch = r.bool(); this.int1Latch = r.bool(); this.int2Latch = r.bool();
    this.keyboardRow = r.u8() & 0x0F; this.remote = r.u8() & 3; this.waitMode = r.u8() & 3;
    this.pVL %= this.vlTable.length;
    this.sumL = this.sumR = this.sumN = 0;
    this.level = 0;
  }

  /** The mixer's sample-rate hook — Dave's averaging needs nothing. */
  setSampleRate(_rate: number): void { /* sample-rate independent */ }
}
