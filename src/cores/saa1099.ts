import type { ChannelNotes } from '@/cores/channel-notes.ts';
import { ChannelQueue } from '@/cores/channel-tap.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** A repeating envelope this fast is heard as a tone, not as a tremolo. */
const ENVELOPE_TONE_HZ = 20;

/**
 * Philips SAA1099. Independent of the host bus and its audio sample rate.
 * The timing and routing reference is damieng-zx/sam-coupe-spec, audio.md.
 * Output is a level model. Electrical PWM and filter response are not modelled.
 */
class Envelope {
  private control = 0;
  private pending = -1;
  private step = 0;
  private stopped = true;

  get enabled(): boolean { return !!(this.control & 0x80); }
  private get shape(): number { return (this.control >> 1) & 7; }

  write(value: number): void {
    // Constant shapes have no slope to finish. A disabled or completed
    // generator can also accept a new shape immediately.
    if (!this.enabled || !(value & 0x80) || this.stopped || this.shape < 2) {
      this.load(value);
    } else {
      this.control = (this.control & ~0x10) | (value & 0x10);
      this.pending = value;
    }
  }

  saveState(w: StateSink): void {
    w.u8(this.control); w.i32(this.pending); w.u8(this.step); w.bool(this.stopped);
  }

  loadState(r: StateSource): void {
    this.control = r.u8(); this.pending = r.i32(); this.step = r.u8(); this.stopped = r.bool();
    if (this.pending < -1 || this.pending > 255 || this.step > 33) throw new Error('Invalid SAA1099 envelope');
  }

  private load(value: number): void {
    this.control = value;
    this.pending = -1;
    this.step = 0;
    this.stopped = false;
  }

  clock(external: boolean): void {
    if (!this.enabled || this.stopped || external !== !!(this.control & 0x20)) return;
    const shape = this.shape;
    if (shape < 2) return;
    this.step += this.control & 0x10 ? 2 : 1;
    const length = shape === 4 || shape === 5 ? 32 : 16;
    if (this.step < length) return;
    if (this.pending >= 0) this.load(this.pending);
    else if (shape & 1) this.step = 0;
    else this.stopped = true;
  }

  /** Internal clocks in one cycle of a repeating shape, 0 for any other. */
  get cycle(): number {
    const shape = this.shape;
    if (!this.enabled || this.control & 0x20 || shape < 3 || !(shape & 1)) return 0;
    return (shape === 5 ? 32 : 16) / (this.control & 0x10 ? 2 : 1);
  }

  level(right: boolean): number {
    if (this.stopped) return 0;
    const shape = this.shape;
    let level: number;
    if (shape <= 1) level = shape * 15;
    else if (shape <= 3) level = 15 - this.step;
    else level = this.step < 16 ? this.step : 31 - this.step;
    if (right && (this.control & 1)) level = 15 - level;
    return level & (this.control & 0x10 ? 14 : 15);
  }
}

export class SAA1099 {
  private address = 0;
  private readonly registers = new Uint8Array(32);
  private readonly period = new Float64Array(6).fill(256 * 511);
  private readonly remaining = new Float64Array(6).fill(256 * 511);
  private tones = 0;
  private readonly noise = new Uint32Array([1, 1]);
  private readonly noiseRemaining = new Float64Array([256, 256]);
  private readonly envelopes = [new Envelope(), new Envelope()];
  private scale = 1;
  private left = 0;
  private right = 0;
  private leftArea = 0;
  private rightArea = 0;
  private duration = 0;
  private readonly sample = { left: 0, right: 0 };
  readonly channels = new ChannelQueue(
    ['CH 0', 'CH 1', 'CH 2', 'CH 3', 'CH 4', 'CH 5'], 1, (out, at) => this.readNotes(out, at));
  /** What each channel is putting out now, at its louder side. */
  private readonly levels = new Float64Array(6);

  /** `clockHz` only gives the notes their pitch: `advance` is told the time. */
  constructor(private readonly clockHz = 8_000_000) {}

  /** The register last selected, and a copy of all 32, for a debugger. */
  get selectedRegister(): number { return this.address; }
  getRegisters(): Uint8Array { return this.registers.slice(); }

  /** An integer subdivision of a chip clock lets the board represent both
   *  bus writes and sample edges exactly. Changing rates retains chip phase. */
  setClockScale(unitsPerClock: number): void {
    if (unitsPerClock === this.scale) return;
    if (!Number.isSafeInteger(unitsPerClock) || unitsPerClock < 1) throw new RangeError('Invalid clock scale');
    const ratio = unitsPerClock / this.scale;
    for (let i = 0; i < 6; i++) this.remaining[i] = Math.max(1, Math.round(this.remaining[i] * ratio));
    for (let g = 0; g < 2; g++) this.noiseRemaining[g] = Math.max(1, Math.round(this.noiseRemaining[g] * ratio));
    this.scale = unitsPerClock;
  }

  select(value: number): void {
    this.address = value & 31;
    // Provisional strobe routing: each envelope sees its own address pulse,
    // including repeated selections. Data writes never generate a clock.
    if (this.address === 0x18 || this.address === 0x19) {
      this.envelopes[this.address & 1].clock(true);
      this.mix();
    }
  }

  write(value: number): void {
    const r = this.address;
    const old = this.registers[r];
    this.registers[r] = value;
    if (r >= 8 && r <= 13) this.tune(r - 8);
    else if (r >= 0x10 && r <= 0x12) {
      this.tune((r - 0x10) * 2);
      this.tune((r - 0x10) * 2 + 1);
    } else if (r === 0x16) {
      for (let g = 0; g < 2; g++) {
        if ((old ^ value) & (3 << (4 * g))) this.noiseRemaining[g] = this.noisePeriod(g);
      }
    } else if (r === 0x18 || r === 0x19) {
      this.envelopes[r & 1].write(value);
    } else if (r === 0x1c && (value & 2)) {
      this.tones = 0;
      for (let i = 0; i < 6; i++) this.remaining[i] = this.period[i] * this.scale;
      for (let g = 0; g < 2; g++) this.noiseRemaining[g] = this.noisePeriod(g);
    }
    this.mix();
  }

  private tune(i: number): void {
    const oct = (this.registers[0x10 + (i >> 1)] >> (4 * (i & 1))) & 7;
    const half = (511 - this.registers[8 + i]) * (256 >> oct);
    // Approximate a live retune by preserving the fraction of the half wave.
    this.remaining[i] = Math.max(1, Math.round(this.remaining[i] * half / this.period[i]));
    this.period[i] = half;
  }

  private noiseMode(group: number): number {
    return (this.registers[0x16] >> (group * 4)) & 3;
  }

  private noisePeriod(group: number): number {
    return (256 << this.noiseMode(group)) * this.scale;
  }

  private shiftNoise(g: number): void {
    // The spec leaves taps and seed open. Use a repeatable 17-bit sequence.
    const n = this.noise[g];
    this.noise[g] = (n >> 1) | (((n ^ (n >> 3)) & 1) << 16);
  }

  private mix(): void {
    this.left = this.right = 0;
    this.levels.fill(0);
    if ((this.registers[0x1c] & 3) !== 1) return;
    for (let i = 0; i < 6; i++) {
      const amplitude = this.registers[i];
      if (!amplitude) continue;
      const g = i < 3 ? 0 : 1;
      const mask = 1 << i;
      const tone = (this.registers[0x14] & mask) && !(i === g * 3 && this.noiseMode(g) === 3);
      const noise = this.registers[0x15] & mask;
      const env = this.envelopes[g];
      const modulated = i === g * 3 + 2 && env.enabled;
      const high = !!(this.tones & mask);
      const bit = this.noise[g] & 1;
      // Provisional combined level: attenuate a high tone on low noise.
      const level = tone ? (high ? (noise && !bit ? 0.5 : 1) : 0)
        : noise ? bit : modulated ? 1 : 0;
      if (!level) continue;
      const l = amplitude & 15;
      const r = amplitude >> 4;
      const left = level * (modulated ? (l & 14) * env.level(false) / 16 : l);
      const right = level * (modulated ? (r & 14) * env.level(true) / 16 : r);
      this.left += left;
      this.right += right;
      this.levels[i] = Math.max(left, right);
    }
  }

  /**
   * The note on each channel, at its louder side. A tone turns over every half
   * period. The envelope on channels 2 and 5 steps with the tone before them, and
   * a fast repeating one is a tone in itself, heard where the channel's own is off.
   */
  private readNotes(out: ChannelNotes, at: number): void {
    const playing = (this.registers[0x1c] & 3) === 1;
    for (let i = 0; i < 6; i++) {
      const g = i < 3 ? 0 : 1;
      const mask = 1 << i;
      const left = this.registers[i] & 15, right = this.registers[i] >> 4;
      const tone = (this.registers[0x14] & mask) !== 0 && !(i === g * 3 && this.noiseMode(g) === 3);
      const noise = (this.registers[0x15] & mask) !== 0;
      let hz = tone ? this.toneHz(i) : 0;
      let level = Math.max(left, right) / 15;
      const env = this.envelopes[g];
      if (i === g * 3 + 2 && env.enabled) {
        const envHz = env.cycle > 0 ? this.toneHz(i - 1) / env.cycle : 0;
        if (envHz < ENVELOPE_TONE_HZ) {
          level = Math.max((left & 14) * env.level(false), (right & 14) * env.level(true)) / (16 * 15);
        } else if (!tone && !noise) {
          hz = envHz;
        }
      }
      out.set(at + i, hz, playing ? level : 0, noise);
    }
  }

  private toneHz(i: number): number { return this.clockHz / (2 * this.period[i]); }

  /** Integrate constant levels between divider edges. With the default scale
   *  the argument counts input clocks. Mute leaves every divider running. */
  advance(units: number): void {
    this.duration += units;
    const { channels, levels } = this;
    if (channels.on) channels.weigh(units);
    if (this.registers[0x1c] & 2) return;
    while (units > 0) {
      let span = units;
      for (let i = 0; i < 6; i++) span = Math.min(span, this.remaining[i]);
      for (let g = 0; g < 2; g++) {
        if (this.noiseMode(g) !== 3) span = Math.min(span, this.noiseRemaining[g]);
      }
      this.leftArea += span * this.left;
      this.rightArea += span * this.right;
      if (channels.on) for (let i = 0; i < 6; i++) channels.add(i, span * levels[i]);
      units -= span;
      let changed = false;
      for (let i = 0; i < 6; i++) {
        this.remaining[i] -= span;
        if (this.remaining[i] !== 0) continue;
        this.remaining[i] = this.period[i] * this.scale;
        this.tones ^= 1 << i;
        const g = i < 3 ? 0 : 1;
        if (i === g * 3 && this.noiseMode(g) === 3) this.shiftNoise(g);
        // Internal envelope cadence is provisional: one step per rising edge.
        if (i === g * 3 + 1 && (this.tones & (1 << i))) this.envelopes[g].clock(false);
        changed = true;
      }
      for (let g = 0; g < 2; g++) {
        if (this.noiseMode(g) === 3) continue;
        this.noiseRemaining[g] -= span;
        if (this.noiseRemaining[g] !== 0) continue;
        this.noiseRemaining[g] = this.noisePeriod(g);
        this.shiftNoise(g);
        changed = true;
      }
      if (changed) this.mix();
    }
  }

  /** Mean over the interval since the previous call, normalized to six
   *  full-scale channels. The output object is borrowed by the mixer. */
  generateSampleStereo(): { left: number; right: number } {
    const divisor = this.duration * 90;
    this.sample.left = divisor ? this.leftArea / divisor : 0;
    this.sample.right = divisor ? this.rightArea / divisor : 0;
    if (this.channels.on) this.channels.store(0, 1 / 90);
    this.discardSample();
    return this.sample;
  }

  saveState(w: StateSink): void {
    w.u8(this.address); w.raw(this.registers); w.u8(this.tones);
    for (const ticks of this.remaining) w.f64(ticks);
    for (let g = 0; g < 2; g++) {
      w.u32(this.noise[g]); w.f64(this.noiseRemaining[g]);
      this.envelopes[g].saveState(w);
    }
    w.f64(this.leftArea); w.f64(this.rightArea); w.f64(this.duration);
  }

  // The board sets the saved clock subdivision before restoring counters.
  loadState(r: StateSource): void {
    this.address = r.u8(); r.rawInto(this.registers); this.tones = r.u8();
    if (this.address > 31 || this.tones > 63) throw new Error('Invalid SAA1099 latch');
    for (let i = 0; i < 6; i++) {
      this.tune(i);
      const left = r.f64();
      if (!Number.isSafeInteger(left) || left < 1 || left > this.period[i] * this.scale) {
        throw new Error('Invalid SAA1099 divider');
      }
      this.remaining[i] = left;
    }
    for (let g = 0; g < 2; g++) {
      this.noise[g] = r.u32();
      const left = r.f64();
      if (this.noise[g] > 0x1ffff || !this.noise[g] ||
          !Number.isSafeInteger(left) || left < 1 || left > this.noisePeriod(g)) {
        throw new Error('Invalid SAA1099 noise state');
      }
      this.noiseRemaining[g] = left;
      this.envelopes[g].loadState(r);
    }
    this.leftArea = r.f64(); this.rightArea = r.f64(); this.duration = r.f64();
    if (!Number.isSafeInteger(this.duration) || this.duration < 0 ||
        !(this.leftArea >= 0 && this.leftArea <= 90 * this.duration) ||
        !(this.rightArea >= 0 && this.rightArea <= 90 * this.duration)) {
      throw new Error('Invalid SAA1099 sample');
    }
    this.mix();
  }

  discardSample(): void {
    this.leftArea = this.rightArea = this.duration = 0;
    this.channels.discard();
  }
}
