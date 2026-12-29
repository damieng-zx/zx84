/**
 * Graphic equalizer and stereo controls for the machine's sound, as Web Audio
 * nodes between the sound's source and the volume control.
 *
 * Ported from envyplayer: a preamp, ten peaking filters an octave apart, then
 * swap, balance, crossfeed and stereo width. The last four are all linear mixes
 * of the two sides, some of it delayed, so they are one pair of 2×2 matrices.
 */

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000] as const;
/** The most a band or the preamp lifts or cuts, in dB. */
export const EQ_RANGE = 12;

/** Bandwidth of each filter: about an octave, so neighbours overlap a little. */
const Q = 1.4;
/** Crossfeed's delay, the time sound takes to get round the head. */
const CROSSFEED_DELAY = 0.0003;
/** How much of one side full crossfeed puts in the other. */
const CROSSFEED_MOST = 0.4;
/** Time constant that every change is smoothed over, so none of them clicks. */
const SMOOTHING = 0.015;

export interface EqualizerSettings {
  /** Whether the preamp and bands do anything; the stereo controls always do. */
  enabled: boolean;
  /** dB. */
  preamp: number;
  /** dB for each of `EQ_FREQUENCIES`. */
  bands: readonly number[];
  swap: boolean;
  /** -100 (left only) to 100 (right only). */
  balance: number;
  /** 0 to 100. */
  crossfeed: number;
  /** 0 (mono) to 200; 100 leaves the width alone. */
  width: number;
}

export const EQ_NEUTRAL: EqualizerSettings = {
  enabled: true, preamp: 0, bands: EQ_FREQUENCIES.map(() => 0),
  swap: false, balance: 0, crossfeed: 0, width: 100,
};

/** Whether the settings leave the sound as it is. */
export function isNeutral(s: EqualizerSettings): boolean {
  const toneless = !s.enabled || (s.preamp === 0 && s.bands.every(g => g === 0));
  return toneless && !s.swap && s.balance === 0 && s.crossfeed === 0 && s.width === 100;
}

/** Band gains from their stored form, "0,3,-2,…"; flat if it is not ten numbers. */
export function parseBands(text: string): number[] {
  const bands = text.split(',').map(t => t.trim() === '' ? NaN : Number(t));
  if (bands.length !== EQ_FREQUENCIES.length || !bands.every(Number.isFinite)) return [...EQ_NEUTRAL.bands];
  return bands.map(g => Math.min(EQ_RANGE, Math.max(-EQ_RANGE, g)));
}

/**
 * dB the preamp and bands add at each of `frequencies`. The filters' own response,
 * worked out here so a display can show it without a sound graph. The formula is
 * the peaking filter of the Web Audio specification, which is the Audio EQ
 * Cookbook's.
 */
export function toneResponse(
  s: Pick<EqualizerSettings, 'enabled' | 'preamp' | 'bands'>, frequencies: readonly number[], sampleRate: number,
): number[] {
  if (!s.enabled) return frequencies.map(() => 0);
  // Web Audio holds a filter to the Nyquist frequency, where it does nothing.
  const working = EQ_FREQUENCIES.map((frequency, i) => ({ frequency, dB: s.bands[i] }))
    .filter(({ frequency, dB }) => dB !== 0 && frequency < sampleRate / 2);
  const filters = working.map(({ frequency, dB }) => {
    const w = 2 * Math.PI * frequency / sampleRate;
    const alpha = Math.sin(w) / (2 * Q);
    const a = 10 ** (dB / 40);
    return { cos: Math.cos(w), above: alpha * a, below: alpha / a };
  });
  return frequencies.map((frequency) => {
    const w = 2 * Math.PI * Math.min(frequency / sampleRate, 0.5);
    const sin = Math.sin(w);
    return filters.reduce((dB, f) => {
      const off = (Math.cos(w) - f.cos) ** 2;
      const top = off + (f.above * sin) ** 2, bottom = off + (f.below * sin) ** 2;
      return dB + 10 * Math.log10(top / bottom);
    }, s.preamp);
  });
}

/** Gains `[output][input]`, 0 for left and 1 for right. */
type Matrix = [[number, number], [number, number]];

/** What each side out takes from each side in: at once, and after the
 *  crossfeed's delay. */
export function stereoMatrix(s: EqualizerSettings): { direct: Matrix; delayed: Matrix } {
  // Equal power, held at unity: only the side being turned away from drops.
  const angle = (s.balance / 100 + 1) * Math.PI / 4;
  const left = Math.min(1, Math.SQRT2 * Math.cos(angle));
  const right = Math.min(1, Math.SQRT2 * Math.sin(angle));
  const [l, r] = s.swap ? [[0, left], [right, 0]] : [[left, 0], [0, right]];
  const cross = s.crossfeed / 100 * CROSSFEED_MOST;
  // Mid plus and minus the scaled side, multiplied out.
  const own = (1 + s.width / 100) / 2;
  const other = (1 - s.width / 100) / 2;
  const mix = (a: number[], b: number[], by: number): [number, number] =>
    [by * (own * a[0] + other * b[0]), by * (own * a[1] + other * b[1])];
  return {
    direct: [mix(l, r, 1), mix(r, l, 1)],
    delayed: [mix(r, l, cross), mix(l, r, cross)],
  };
}

export class Equalizer {
  /** Connect the sound to this… */
  readonly input: GainNode;
  /** …and this to whatever comes next. */
  readonly output: ChannelMergerNode;

  private readonly filters: BiquadFilterNode[];
  private readonly direct: AudioParam[][];
  private readonly delayed: AudioParam[][];
  /** Where each parameter was last sent. */
  private readonly targets = new Map<AudioParam, number>();

  /** Starts neutral, so putting it in the chain changes nothing. */
  constructor(private readonly ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.output = ctx.createChannelMerger(2);
    const splitter = ctx.createChannelSplitter(2);

    let last: AudioNode = this.input;
    this.filters = EQ_FREQUENCIES.map((frequency) => {
      const filter = ctx.createBiquadFilter();
      filter.type = 'peaking';
      filter.frequency.value = frequency;
      filter.Q.value = Q;
      filter.gain.value = 0;
      // Once a block will do, and saves working out the filter for every sample.
      filter.gain.automationRate = 'k-rate';
      last.connect(filter);
      last = filter;
      return filter;
    });
    last.connect(splitter);

    const delays = [0, 1].map((side) => {
      const delay = ctx.createDelay(0.01);
      delay.delayTime.value = CROSSFEED_DELAY;
      splitter.connect(delay, side);
      return delay;
    });
    const gain = (from: AudioNode, output: number, to: number, value: number): AudioParam => {
      const node = ctx.createGain();
      node.gain.value = value;
      from.connect(node, output);
      node.connect(this.output, 0, to);
      return node.gain;
    };
    this.direct = [0, 1].map(to => [0, 1].map(from => gain(splitter, from, to, to === from ? 1 : 0)));
    this.delayed = [0, 1].map(to => [0, 1].map(from => gain(delays[from], 0, to, 0)));
  }

  apply(s: EqualizerSettings): void {
    this.send(this.input.gain, s.enabled ? 10 ** (s.preamp / 20) : 1);
    this.filters.forEach((f, i) => this.send(f.gain, s.enabled ? s.bands[i] : 0));
    const { direct, delayed } = stereoMatrix(s);
    for (const to of [0, 1]) {
      for (const from of [0, 1]) {
        this.send(this.direct[to][from], direct[to][from]);
        this.send(this.delayed[to][from], delayed[to][from]);
      }
    }
  }

  private send(param: AudioParam, value: number): void {
    if (this.targets.get(param) === value) return;
    this.targets.set(param, value);
    param.setTargetAtTime(value, this.ctx.currentTime, SMOOTHING);
  }
}
