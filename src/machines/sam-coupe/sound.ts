import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { Audio } from '@/audio.ts';
import { SAA1099 } from '@/cores/saa1099.ts';
import type { AudioMixer, StereoAudioSource } from '@/machines/shared/audio-mixer.ts';
import { CLOCK, FRAME } from './asic.ts';

// SAM master clock. One CPU T is four ticks, one SAA clock is three.
// In units of 1 / sampleRate master ticks a sample always spans MASTER units.
const MASTER = CLOCK * 4;

export class SamSound implements StereoAudioSource {
  readonly saa = new SAA1099(MASTER / 3);
  readonly channels = this.saa.channels;
  active = false;
  private rate = 0;
  private cursor = 0;
  private elapsed = 0;
  private speakerArea = 0;

  constructor(private readonly mixer: AudioMixer, private readonly audio: Audio) {
    this.setSampleRate(audio.sampleRate);
    this.setGains(1, 1);
  }

  setSampleRate(rate: number): void {
    if (this.rate === rate) return;
    this.saa.setClockScale(3 * rate);
    this.rate = rate;
    this.mixer.init(rate);
    this.clearWindow();
  }

  setGains(speaker: number, psg: number): void {
    // Leave headroom for simultaneous signals. The mixer scales the
    // speaker by 0.8, giving it 40% and the six-channel sum 60% at unity.
    this.mixer.beeperGain = 0.5 * speaker;
    this.mixer.psgGain = 0.6 * psg;
  }

  private clearWindow(): void {
    this.saa.discardSample();
    this.speakerArea = this.elapsed = 0;
  }

  reset(): void {
    // The computer's reset line does not reset the SAA or its dividers.
    this.cursor = 0;
    this.active = false;
    this.clearWindow();
    this.mixer.reset();
  }

  saveState(w: StateWriter): void {
    w.u32(this.rate); w.u32(this.cursor); w.u32(this.elapsed);
    w.f64(this.speakerArea); w.bool(this.active);
    this.saa.saveState(w);
    this.mixer.saveFilterState(w);
  }

  loadState(r: StateReader): void {
    const rate = r.u32();
    this.cursor = r.u32(); this.elapsed = r.u32();
    this.speakerArea = r.f64(); this.active = r.bool();
    if (rate < 8000 || rate > 768000 || this.cursor >= FRAME || this.elapsed >= MASTER ||
        !(this.speakerArea >= 0 && this.speakerArea <= this.elapsed)) throw new Error('Invalid SAM audio clock');
    this.saa.setClockScale(3 * rate);
    this.saa.loadState(r);
    this.mixer.loadFilterState(r);
    // A different output device cannot consume a partially integrated
    // sample in the old timebase. Keep oscillator phase and filter history.
    if (rate !== this.rate) {
      this.saa.setClockScale(3 * this.rate);
      this.clearWindow();
    }
  }

  generateSampleStereo() {
    const sample = this.saa.generateSampleStereo();
    if (sample.left || sample.right) this.active = true;
    return sample;
  }

  advance(t: number, speaker: number, silent: boolean): void {
    if (t <= this.cursor) return;
    let units = (t - this.cursor) * 4 * this.rate;
    this.cursor = t;
    while (units > 0) {
      const span = Math.min(units, MASTER - this.elapsed);
      this.saa.advance(span);
      this.speakerArea += span * speaker;
      units -= span;
      this.elapsed += span;
      if (this.elapsed === MASTER) {
        this.mixer.accumulateLevel(this.speakerArea / MASTER, this.mixer.tStatesPerSample);
        this.mixer.generateSamples(silent ? null : this.audio, this, true);
        this.speakerArea = this.elapsed = 0;
      }
    }
  }

  finishFrame(speaker: number, silent: boolean): void {
    this.advance(FRAME, speaker, silent);
    // An OUT spanning the boundary can already have advanced the next frame.
    this.cursor -= FRAME;
  }
}
