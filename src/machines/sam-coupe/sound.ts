import type { Audio } from '@/audio.ts';
import { SAA1099 } from '@/cores/saa1099.ts';
import type { AudioMixer, StereoAudioSource } from '@/machines/shared/audio-mixer.ts';
import { CLOCK, FRAME } from './asic.ts';

// SAM master clock. One CPU T is four ticks, one SAA clock is three.
// In units of 1 / sampleRate master ticks a sample always spans MASTER units.
const MASTER = CLOCK * 4;

export class SamSound implements StereoAudioSource {
  readonly saa = new SAA1099();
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
