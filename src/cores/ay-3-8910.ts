/*
  AY-3-8910 / YM2149 Sound Chip Emulator
  Provides two register-update modes:
    - writeRegister(reg, value)  — per-register writes (Z80 I/O driven)
    - setRegisters(regs)         — bulk frame load (YM file driven)
*/

import type { ChannelNotes } from '@/cores/channel-notes.ts';
import { ChannelQueue } from '@/cores/channel-tap.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { PsgOutputStage } from '@/cores/psg-output.ts';
import type { PsgAntialiasMode } from '@/cores/psg-output.ts';

// AY-3-8910 DAC voltage levels (5-bit register, 32 entries) — measured
// values (the "Hacker Kay" AY-3-8910 levels). Despite the register being 5
// bits, the DAC ladder only produces 16 distinguishable voltages:
// consecutive pairs read the same level (0/1 → same, 2/3 → same, etc.).
// ~3 dB per 4-bit step.
export const VOLUME_TABLE: number[] = [
  0.0000, 0.0000, 0.0128, 0.0128, 0.0185, 0.0185, 0.0271, 0.0271,
  0.0400, 0.0400, 0.0591, 0.0591, 0.0823, 0.0823, 0.1347, 0.1347,
  0.1586, 0.1586, 0.2549, 0.2549, 0.3561, 0.3561, 0.4469, 0.4469,
  0.5640, 0.5640, 0.7083, 0.7083, 0.8423, 0.8423, 1.0000, 1.0000
];

/**
 * Read-back bit mask per register. Registers narrower than 8 bits have no
 * physical latch for their unused high bits — real hardware returns 0 there
 * regardless of what was last written, and chip-detect routines rely on it.
 * R0/R2/R4 (tone fine), R7 (mixer), R11/R12 (envelope period), R14/R15 (I/O)
 * are full 8-bit latches. Applied only on read; the stored register value
 * (writeRegister/getRegisters/snapshots) keeps the raw byte as written.
 */
const REG_READ_MASK: readonly number[] = [
  0xFF, 0x0F, 0xFF, 0x0F, 0xFF, 0x0F, 0x1F, 0xFF,
  0x1F, 0x1F, 0x1F, 0xFF, 0xFF, 0x0F, 0xFF, 0xFF,
];

/** A channel's level on its own: what a hard-panned one adds to its side. */
const CHANNEL_LEVEL = 0.5;

/** A repeating envelope this fast is heard as a tone, not as a tremolo. */
const ENVELOPE_TONE_HZ = 20;
/** Past this a tone is only a level, as when a program parks its period at 0. */
const HIGHEST_TONE_HZ = 20_000;

export type AYStereoMode = 'MONO' | 'ABC' | 'ACB' | 'BAC' | 'BCA' | 'CAB' | 'CBA';

/** The chip's anti-aliasing strategy — see {@link PsgOutputStage.antialias}. */
export type AYAntialiasMode = PsgAntialiasMode;

export class AY3891x {
  chipFreq: number;
  sampleRate: number;
  cyclesPerSample: number;
  cycleFrac: number;

  // Tone generators (3 channels)
  toneCounter: Float64Array;
  toneOutput: Uint8Array;
  tonePeriod: Uint16Array;

  // Noise generator
  noiseCounter: number;
  noisePeriod: number;
  noiseOutput: number;
  noiseRng: number;
  // Extra ÷2 prescaler ahead of the noise counter — real hardware clocks
  // noise at half the tone/envelope rate (master/16 vs master/8).
  noisePrescale: number;

  // Envelope
  envCounter: number;
  envPeriod: number;
  envShape: number;
  envStep: number;
  envHolding: boolean;
  envVolume: number;
  envAttack: number;
  envContinue: boolean;
  envAlternate: boolean;
  envHold: boolean;

  // Mixer and amplitude
  mixer: number;
  amplitude: Uint8Array;

  // Registers
  regs: Uint8Array;

  // Selected register (for Z80 I/O port-driven access)
  selectedReg: number;

  // Stereo panning mode
  stereoMode: AYStereoMode;

  readonly channels = new ChannelQueue(['A', 'B', 'C'], 1, (out, at) => this.readNotes(out, at));

  /** The shared AC-coupling / anti-alias output stage (see psg-output.ts). */
  private readonly out: PsgOutputStage;

  /** DC-blocking filter. Core default is on (matches the real chip's coupling);
   *  the mixer blocks every source itself and switches this off, and
   *  conformance tests disable it to match raw VGMPlay output. */
  get dcBlocking(): boolean { return this.out.dcBlocking; }
  set dcBlocking(on: boolean) { this.out.dcBlocking = on; }

  /** Resampler anti-aliasing mode. Core default is 'none' (deterministic
   *  point-sampling for conformance tests); the app sets it from the user's
   *  Sound-panel choice via emulator.ts. */
  get antialias(): AYAntialiasMode { return this.out.antialias; }
  set antialias(mode: AYAntialiasMode) { this.out.antialias = mode; }

  /** Same as assigning `dcBlocking`, for the mixer's `StereoAudioSource`
   *  contract. */
  setDcBlocking(enabled: boolean): void {
    this.out.dcBlocking = enabled;
  }

  /** Recompute the 'mute' anti-alias period threshold for the current
   *  chipFreq/sampleRate — see PsgOutputStage.muteThresholdPeriod. */
  private _recomputeMuteThreshold(): void {
    this.out.muteThresholdPeriod = Math.floor(this.chipFreq / (16 * (this.sampleRate / 2)));
  }

  constructor(chipFreq: number, sampleRate: number, stereoMode: AYStereoMode = 'ABC') {
    this.chipFreq = chipFreq || 1773400;
    this.sampleRate = sampleRate;
    this.cyclesPerSample = this.chipFreq / (sampleRate * 8);
    this.cycleFrac = 0;
    this.stereoMode = stereoMode;

    this.toneCounter = new Float64Array(3);
    this.toneOutput = new Uint8Array(3);
    this.tonePeriod = new Uint16Array([1, 1, 1]);

    this.noiseCounter = 0;
    this.noisePeriod = 1;
    this.noiseOutput = 0;
    this.noiseRng = 1;
    this.noisePrescale = 0;

    this.envCounter = 0;
    this.envPeriod = 1;
    this.envShape = 0;
    this.envStep = 0;
    this.envHolding = false;
    this.envVolume = 0;
    this.envAttack = 0;
    this.envContinue = false;
    this.envAlternate = false;
    this.envHold = false;

    this.mixer = 0;
    this.amplitude = new Uint8Array(3);

    this.regs = new Uint8Array(16);

    this.selectedReg = 0;

    this.out = new PsgOutputStage(sampleRate);
    this._recomputeMuteThreshold();
  }

  /** Update the sample rate after construction (e.g. once the AudioContext
   * reports its real platform rate). Recomputes derived constants so tones
   * stay tuned at the new rate.
   */
  setSampleRate(sampleRate: number): void {
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return;
    this.sampleRate = sampleRate;
    this.cyclesPerSample = this.chipFreq / (sampleRate * 8);
    this.out.setSampleRate(sampleRate);
    this._recomputeMuteThreshold();
  }

  reset(): void {
    this.cycleFrac = 0;
    this.toneCounter.fill(0);
    this.toneOutput.fill(0);
    this.tonePeriod.fill(1);
    this.noiseCounter = 0;
    this.noisePeriod = 1;
    this.noiseOutput = 0;
    this.noiseRng = 1;
    this.noisePrescale = 0;
    this.envCounter = 0;
    this.envPeriod = 1;
    this.envShape = 0;
    this.envStep = 0;
    this.envHolding = false;
    this.envVolume = 0;
    this.envAttack = 0;
    this.envContinue = false;
    this.envAlternate = false;
    this.envHold = false;
    this.mixer = 0;
    this.amplitude.fill(0);
    this.regs.fill(0);
    this.selectedReg = 0;
    this.out.reset();
  }

  writeRegister(reg: number, value: number): void {
    reg &= 0x0F;
    this.regs[reg] = value;

    switch (reg) {
      case 0: case 1:
        this.tonePeriod[0] = (this.regs[0] | ((this.regs[1] & 0x0F) << 8)) || 1;
        break;
      case 2: case 3:
        this.tonePeriod[1] = (this.regs[2] | ((this.regs[3] & 0x0F) << 8)) || 1;
        break;
      case 4: case 5:
        this.tonePeriod[2] = (this.regs[4] | ((this.regs[5] & 0x0F) << 8)) || 1;
        break;
      case 6:
        this.noisePeriod = (value & 0x1F) || 1;
        break;
      case 7:
        this.mixer = value;
        break;
      case 8:
        this.amplitude[0] = value & 0x1F;
        break;
      case 9:
        this.amplitude[1] = value & 0x1F;
        break;
      case 10:
        this.amplitude[2] = value & 0x1F;
        break;
      case 11: case 12:
        this.envPeriod = (this.regs[11] | (this.regs[12] << 8)) || 1;
        break;
      case 13:
        this.envShape = value & 0x0F;
        this.envStep = 0;
        // Real hardware restarts the envelope generator's sub-step counter
        // too, not just the 32-step position — without this, the first
        // step after a retrigger only runs for whatever fraction of
        // envPeriod was already elapsed before the write, not the full
        // period.
        this.envCounter = 0;
        this.envHolding = false;
        this.envContinue = (this.envShape & 0x08) !== 0;
        this.envAttack = (this.envShape & 0x04) ? 0x1F : 0x00;
        this.envAlternate = (this.envShape & 0x02) !== 0;
        this.envHold = (this.envShape & 0x01) !== 0;
        this.envVolume = this.envAttack ? 0 : 31;
        break;
    }
  }

  readRegister(reg: number): number {
    reg &= 0x0F;
    return this.regs[reg] & REG_READ_MASK[reg];
  }

  /** Latch a register address (the Z80 I/O "select register" bus cycle).
   *  Real 8910/8912 silicon only accepts a value whose upper nibble is
   *  zero (register 0-15 as a byte); anything else deselects the chip
   *  instead of masking down to a valid register, leaving whichever
   *  register was already selected active. FUSE and some other emulators
   *  just mask with `& 0x0F`, which wrongly lets an out-of-range latch
   *  silently switch to a valid-looking register. */
  selectRegister(val: number): void {
    if ((val & 0xF0) === 0) this.selectedReg = val;
  }

  getRegisters(): Uint8Array {
    return new Uint8Array(this.regs.subarray(0, 14));
  }

  setRegisters(regs: Uint8Array): void {
    for (let i = 0; i < Math.min(regs.length, 14); i++) {
      this.regs[i] = regs[i];
    }

    this.tonePeriod[0] = (this.regs[0] | ((this.regs[1] & 0x0F) << 8)) || 1;
    this.tonePeriod[1] = (this.regs[2] | ((this.regs[3] & 0x0F) << 8)) || 1;
    this.tonePeriod[2] = (this.regs[4] | ((this.regs[5] & 0x0F) << 8)) || 1;
    this.noisePeriod = (this.regs[6] & 0x1F) || 1;
    this.mixer = this.regs[7];
    this.amplitude[0] = this.regs[8] & 0x1F;
    this.amplitude[1] = this.regs[9] & 0x1F;
    this.amplitude[2] = this.regs[10] & 0x1F;

    const newEnvPeriod = this.regs[11] | (this.regs[12] << 8);
    this.envPeriod = newEnvPeriod || 1;

    if (this.regs[13] !== 0xFF) {
      this.envShape = this.regs[13] & 0x0F;
      this.envStep = 0;
      this.envHolding = false;
      this.envContinue = (this.envShape & 0x08) !== 0;
      this.envAttack = (this.envShape & 0x04) ? 0x1F : 0x00;
      this.envAlternate = (this.envShape & 0x02) !== 0;
      this.envHold = (this.envShape & 0x01) !== 0;
      this.envVolume = this.envAttack ? 0 : 31;
    }
  }

  /**
   * The note on each channel. Tone f = clock / (16·TP). A repeating envelope is
   * a tone generator too, and with the channel's own tone off (or too high to
   * hear) it is the one that plays: a ramp lasts 256·EP / clock, and the
   * triangles (shapes 10 and 14) take two for a cycle.
   */
  private readNotes(out: ChannelNotes, at: number): void {
    const repeats = this.envContinue && !this.envHold;
    const envHz = repeats ? this.chipFreq / ((this.envAlternate ? 512 : 256) * this.envPeriod) : 0;
    const envIsTone = envHz >= ENVELOPE_TONE_HZ;
    for (let ch = 0; ch < 3; ch++) {
      const amp = this.amplitude[ch];
      const toneHz = ((this.mixer >> ch) & 1) === 0 ? this.chipFreq / (16 * this.tonePeriod[ch]) : 0;
      const toneHeard = toneHz > 0 && toneHz <= HIGHEST_TONE_HZ;
      const noise = ((this.mixer >> (ch + 3)) & 1) === 0;
      if ((amp & 0x10) === 0) out.set(at + ch, toneHeard ? toneHz : 0, amp / 15, noise);
      else if (envIsTone) out.set(at + ch, toneHeard ? toneHz : envHz, 1, noise);
      else out.set(at + ch, toneHeard ? toneHz : 0, this.envVolume / 31, noise);
    }
  }

  private shiftNoise(): void {
    const bit = ((this.noiseRng ^ (this.noiseRng >>> 3)) & 1);
    this.noiseRng = (this.noiseRng >>> 1) | (bit << 16);
    this.noiseOutput = this.noiseRng & 1;
  }

  clock(): void {
    for (let ch = 0; ch < 3; ch++) {
      this.toneCounter[ch]++;
      if (this.toneCounter[ch] >= this.tonePeriod[ch]) {
        this.toneCounter[ch] = 0;
        this.toneOutput[ch] ^= 1;
      }
    }

    this.noisePrescale ^= 1;
    if (this.noisePrescale === 0) {
      this.noiseCounter++;
      if (this.noiseCounter >= this.noisePeriod) {
        this.noiseCounter = 0;
        this.shiftNoise();
      }
    }

    this.envCounter++;
    if (this.envCounter >= this.envPeriod) {
      this.envCounter = 0;
      if (!this.envHolding) {
        this.envStep++;
        if (this.envStep >= 32) {
          if (!this.envContinue) {
            this.envVolume = 0;
            this.envHolding = true;
          } else if (this.envHold) {
            if (this.envAlternate) {
              this.envVolume = this.envAttack ? 0 : 31;
            } else {
              this.envVolume = this.envAttack ? 31 : 0;
            }
            this.envHolding = true;
          } else if (this.envAlternate) {
            this.envAttack ^= 0x1F;
            this.envStep = 0;
          } else {
            this.envStep = 0;
          }
        }
        if (!this.envHolding) {
          this.envVolume = (this.envAttack ? this.envStep : (31 - this.envStep)) & 0x1F;
        }
      }
    }
  }

  private getChannelOutput(ch: number): number {
    const toneEnable = !((this.mixer >> ch) & 1);
    const noiseEnable = !((this.mixer >> (ch + 3)) & 1);

    // 'mute' anti-alias: a tone at or above Nyquist for the current sample
    // rate is ultrasonic and inaudible on real hardware. Force the tone gate
    // high so the channel emits a steady level (DC, removed by AC coupling)
    // instead of a tone that would alias into an audible whine.
    const toneOut = (toneEnable && !this.out.isUltrasonic(this.tonePeriod[ch])) ? this.toneOutput[ch] : 1;
    const noiseOut = noiseEnable ? this.noiseOutput : 1;

    if (toneOut & noiseOut) {
      const amp = this.amplitude[ch];
      if (amp & 0x10) {
        return VOLUME_TABLE[this.envVolume];
      } else {
        if (amp > 0) {
          return VOLUME_TABLE[amp * 2 + 1];
        }
      }
    }
    return 0;
  }

  output(): number {
    let sum = 0;
    for (let ch = 0; ch < 3; ch++) {
      const level = this.getChannelOutput(ch);
      sum += level;
      if (this.channels.on) this.channels.add(ch, level);
    }
    if (this.channels.on) this.channels.weigh(1);
    return sum / 3 * 0.75;
  }

  // Pre-allocated stereo output — reused every call to avoid GC pressure in hot loop
  private readonly _stereoOut = { left: 0, right: 0 };

  // Stereo output with configurable panning modes
  outputStereo(): { left: number; right: number } {
    const a = this.getChannelOutput(0);
    const b = this.getChannelOutput(1);
    const c = this.getChannelOutput(2);
    const out = this._stereoOut;
    if (this.channels.on) {
      this.channels.add(0, a);
      this.channels.add(1, b);
      this.channels.add(2, c);
      this.channels.weigh(1);
    }

    switch (this.stereoMode) {
      case 'MONO':
        out.left = out.right = (a + b + c) / 3 * 0.75;
        break;
      case 'ABC':
        out.left = (a + b * 0.5) / 1.5 * 0.75;
        out.right = (c + b * 0.5) / 1.5 * 0.75;
        break;
      case 'ACB':
        out.left = (a + c * 0.5) / 1.5 * 0.75;
        out.right = (b + c * 0.5) / 1.5 * 0.75;
        break;
      case 'BAC':
        out.left = (b + a * 0.5) / 1.5 * 0.75;
        out.right = (c + a * 0.5) / 1.5 * 0.75;
        break;
      case 'BCA':
        out.left = (b + c * 0.5) / 1.5 * 0.75;
        out.right = (a + c * 0.5) / 1.5 * 0.75;
        break;
      case 'CAB':
        out.left = (c + a * 0.5) / 1.5 * 0.75;
        out.right = (b + a * 0.5) / 1.5 * 0.75;
        break;
      case 'CBA':
        out.left = (c + b * 0.5) / 1.5 * 0.75;
        out.right = (a + b * 0.5) / 1.5 * 0.75;
        break;
    }

    return out;
  }

  /** 'bandlimited': the channels after a clock `age` output samples ago. */
  private stepChannels(age: number): void {
    for (let ch = 0; ch < 3; ch++) this.channels.step(ch, this.getChannelOutput(ch), age);
  }

  // Fixed zero amplitudes guarantee silence regardless of the generators.
  // Envelope selection (bit 4) and separate channel taps need the normal path.
  private get silent(): boolean {
    return (this.amplitude[0] | this.amplitude[1] | this.amplitude[2]) === 0 && !this.channels.on;
  }

  /** Return the age of the first clock, or a negative age if none elapsed.
   * Only that clock can change the filter input. Keep every divider running. */
  private clockSilent(): number {
    this.cycleFrac += this.cyclesPerSample;
    const first = (this.cycleFrac - 1) / this.cyclesPerSample;
    // An unused expansion chip settles here after its initial envelope.
    // With all periods at one, every tone toggles on every tick and the
    // noise register shifts on every second tick. Keep the exact phase
    // even if software programs the chip much later.
    if (this.envHolding && this.envPeriod === 1 && this.noisePeriod === 1 &&
        this.tonePeriod[0] === 1 && this.tonePeriod[1] === 1 && this.tonePeriod[2] === 1) {
      const ticks = Math.floor(this.cycleFrac);
      if (!ticks) return first;
      this.cycleFrac -= ticks;
      this.envCounter = 0;
      for (let ch = 0; ch < 3; ch++) {
        this.toneCounter[ch] = 0;
        this.toneOutput[ch] ^= ticks & 1;
      }
      const clocks = ticks + this.noisePrescale;
      this.noisePrescale = clocks & 1;
      if (clocks >= 2) this.noiseCounter = 0;
      for (let i = 2; i <= clocks; i += 2) this.shiftNoise();
      return first;
    }
    while (this.cycleFrac >= 1) {
      this.cycleFrac--;
      this.clock();
    }
    return first;
  }

  generateSample(): number {
    if (this.silent) {
      const age = this.clockSilent();
      if (this.antialias !== 'bandlimited') return this.out.processMono(0);
      if (age >= 0) this.out.stepMonoTo(0, age);
      return this.out.finishMono();
    }
    if (this.antialias === 'bandlimited') {
      this.cycleFrac += this.cyclesPerSample;
      for (let ticks = Math.floor(this.cycleFrac); ticks > 0; ticks--) {
        this.cycleFrac--;
        this.clock();
        // What is left of cycleFrac is how long ago this clock was.
        const age = this.cycleFrac / this.cyclesPerSample;
        this.out.stepMonoTo(this.output(), age);
        if (this.channels.on) this.stepChannels(age);
      }
      if (this.channels.on) this.channels.storeSteps(0, CHANNEL_LEVEL);
      return this.out.finishMono();
    }

    let raw: number;
    if (this.antialias === 'box') {
      // Average the chip output across every clock in this output sample
      // (box-filter decimation) — anti-aliases content near the sample rate,
      // so ultrasonic tones collapse to ~DC instead of aliasing to a whine.
      let acc = 0, n = 0;
      this.cycleFrac += this.cyclesPerSample;
      for (let ticks = Math.floor(this.cycleFrac); ticks > 0; ticks--) {
        this.cycleFrac--;
        this.clock();
        acc += this.output();
        n++;
      }
      raw = n > 0 ? acc / n : this.output();
    } else {
      this.cycleFrac += this.cyclesPerSample;
      for (let ticks = Math.floor(this.cycleFrac); ticks > 0; ticks--) {
        this.cycleFrac--;
        this.clock();
      }
      raw = this.output();
    }
    if (this.channels.on) this.channels.store(0, CHANNEL_LEVEL);
    return this.out.processMono(raw);
  }

  generateSampleStereo(): { left: number; right: number } {
    if (this.silent) {
      const age = this.clockSilent();
      if (this.antialias !== 'bandlimited') return this.out.processStereo(0, 0);
      if (age >= 0) this.out.stepStereoTo(0, 0, age);
      return this.out.finishStereo();
    }
    if (this.antialias === 'bandlimited') {
      this.cycleFrac += this.cyclesPerSample;
      for (let ticks = Math.floor(this.cycleFrac); ticks > 0; ticks--) {
        this.cycleFrac--;
        this.clock();
        const o = this.outputStereo();
        const age = this.cycleFrac / this.cyclesPerSample;
        this.out.stepStereoTo(o.left, o.right, age);
        if (this.channels.on) this.stepChannels(age);
      }
      if (this.channels.on) this.channels.storeSteps(0, CHANNEL_LEVEL);
      return this.out.finishStereo();
    }

    let l: number, r: number;
    if (this.antialias === 'box') {
      // Box-filter decimation per channel (see generateSample)
      let accL = 0, accR = 0, n = 0;
      this.cycleFrac += this.cyclesPerSample;
      for (let ticks = Math.floor(this.cycleFrac); ticks > 0; ticks--) {
        this.cycleFrac--;
        this.clock();
        const o = this.outputStereo();
        accL += o.left;
        accR += o.right;
        n++;
      }
      if (n > 0) {
        l = accL / n;
        r = accR / n;
      } else {
        const o = this.outputStereo();
        l = o.left;
        r = o.right;
      }
    } else {
      this.cycleFrac += this.cyclesPerSample;
      for (let ticks = Math.floor(this.cycleFrac); ticks > 0; ticks--) {
        this.cycleFrac--;
        this.clock();
      }
      const o = this.outputStereo();
      l = o.left;
      r = o.right;
    }
    if (this.channels.on) this.channels.store(0, CHANNEL_LEVEL);
    return this.out.processStereo(l, r);
  }

  setStereoMode(mode: AYStereoMode): void {
    this.stereoMode = mode;
  }

  // ── Snapshot state ────────────────────────────────────────────────────
  /** The registers, the latched register address and the generators (tone,
   *  noise, envelope) mid-cycle. The output filters, stereo placement and
   *  resampler settings belong to the host's audio path, not the chip. */
  saveState(w: StateSink): void {
    w.raw(this.regs);
    w.u8(this.selectedReg);
    w.f64(this.cycleFrac);
    for (let ch = 0; ch < 3; ch++) {
      w.f64(this.toneCounter[ch]); w.u8(this.toneOutput[ch]); w.u16(this.tonePeriod[ch]);
      w.u8(this.amplitude[ch]);
    }
    w.f64(this.noiseCounter); w.u8(this.noisePeriod); w.u8(this.noiseOutput);
    w.u32(this.noiseRng); w.u8(this.noisePrescale);
    w.f64(this.envCounter); w.u32(this.envPeriod); w.u8(this.envShape); w.u8(this.envStep);
    w.bool(this.envHolding); w.u8(this.envVolume); w.u8(this.envAttack);
    w.bool(this.envContinue); w.bool(this.envAlternate); w.bool(this.envHold);
    w.u8(this.mixer);
  }

  loadState(r: StateSource): void {
    r.rawInto(this.regs);
    this.selectedReg = r.u8();
    this.cycleFrac = r.f64();
    for (let ch = 0; ch < 3; ch++) {
      this.toneCounter[ch] = r.f64(); this.toneOutput[ch] = r.u8(); this.tonePeriod[ch] = r.u16();
      this.amplitude[ch] = r.u8();
    }
    this.noiseCounter = r.f64(); this.noisePeriod = r.u8(); this.noiseOutput = r.u8();
    this.noiseRng = r.u32(); this.noisePrescale = r.u8();
    this.envCounter = r.f64(); this.envPeriod = r.u32(); this.envShape = r.u8(); this.envStep = r.u8();
    this.envHolding = r.bool(); this.envVolume = r.u8(); this.envAttack = r.u8();
    this.envContinue = r.bool(); this.envAlternate = r.bool(); this.envHold = r.bool();
    this.mixer = r.u8();
    this.out.reset();
  }
}
