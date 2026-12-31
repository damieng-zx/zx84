/**
 * An SP0256 as a sound source: the chip clocked by CPU time, and its 10 kHz
 * output brought to the mixer's rate through the low-pass filter every board puts
 * after it. Shared by the Spectrum's Currah µSpeech and the Einstein's speech unit.
 */

import type { ChannelTap } from '@/cores/channel-tap.ts';
import { Sp0256, SP0256_CLOCKS_PER_SAMPLE, SP0256_NOMINAL_CLOCK } from '@/cores/sp0256.ts';
import type { MonoAudioSource } from '@/machines/shared/audio-mixer.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';

/** The output filter: it rolls off below the 5 kHz Nyquist of a 10 kHz stream. */
const OUTPUT_CUTOFF_HZ = 3800;
/** The chip's output is quiet next to a sound chip; bring it to a comparable level. */
const OUTPUT_GAIN = 2.6;

export class Sp0256Voice implements MonoAudioSource {
  readonly chip = new Sp0256();

  private audioRate = 44100;
  private chipClock = SP0256_NOMINAL_CLOCK;
  private tStatesPerChipSample = 0;
  private phase = 0;
  private prev = 0;
  private cur = 0;
  private lp = 0;
  private lpAlpha = 0;

  constructor(private cpuClock: number) { this.derive(); }

  /** Follow the CPU clock and the audio rate (the audio context only reports its
   *  real rate once it has started). */
  setRates(cpuClock: number, audioRate: number): void {
    if (cpuClock === this.cpuClock && audioRate === this.audioRate) return;
    this.cpuClock = cpuClock;
    this.audioRate = audioRate;
    this.derive();
  }

  /** The SP0256's own clock, in Hz. */
  setChipClock(hz: number): void {
    if (hz === this.chipClock) return;
    this.chipClock = hz;
    this.derive();
  }

  private derive(): void {
    this.lpAlpha = 1 - Math.exp(-2 * Math.PI * OUTPUT_CUTOFF_HZ / this.audioRate);
    this.tStatesPerChipSample = this.cpuClock * SP0256_CLOCKS_PER_SAMPLE / this.chipClock;
  }

  reset(): void {
    this.chip.reset();
    this.phase = 0;
    this.prev = this.cur = this.lp = 0;
  }

  /** Advance the chip by `tStates` of CPU time. True if it made a sample, which
   *  is when its LRQ can have changed. */
  advance(tStates: number): boolean {
    this.phase += tStates;
    if (this.phase < this.tStatesPerChipSample) return false;
    do {
      this.phase -= this.tStatesPerChipSample;
      this.prev = this.cur;
      this.cur = this.chip.nextSample();
    } while (this.phase >= this.tStatesPerChipSample);
    return true;
  }

  readonly channels: ChannelTap = {
    names: ['SPEECH'], aside: true, on: false,
    read: (out, at) => { out[at] = this.lp * OUTPUT_GAIN; },
  };

  /** Next output sample at the audio rate: interpolated, then low-passed. */
  generateSampleMono(): number {
    const frac = this.phase / this.tStatesPerChipSample;
    const v = this.prev + (this.cur - this.prev) * frac;
    this.lp += this.lpAlpha * (v - this.lp);
    return this.lp * OUTPUT_GAIN;
  }

  saveState(w: StateSink): void {
    this.chip.saveState(w);
    w.f64(this.phase); w.f64(this.prev); w.f64(this.cur);
  }

  loadState(r: StateSource): void {
    this.chip.loadState(r);
    this.phase = r.f64(); this.prev = r.f64(); this.cur = r.f64();
    this.lp = this.cur;
  }
}
