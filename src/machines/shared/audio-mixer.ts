/**
 * Audio mixer peripheral: beeper accumulation, a DC blocker per sound device,
 * and stereo sample generation (beeper + programmable sound generator + DAC + speech).
 *
 * Lives in `machines/shared/` because every machine (Spectrum, CPC, Einstein,
 * MSX, MTX) mixes its beeper/PSG output through it — it is genuinely machine-agnostic
 * DSP, not owned by any single machine folder.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import type { Audio } from '@/audio.ts';
import type { ChannelTap } from '@/cores/channel-tap.ts';
import type { AudioChannel } from '@/machines/machine.ts';
import { ChannelLanes, listChannels } from '@/machines/shared/channel-lanes.ts';
import { DcBlocker } from '@/machines/shared/dc-blocker.ts';
import type { NoteLog } from '@/machines/shared/note-log.ts';

export interface StereoAudioSource {
  generateSampleStereo(): { left: number; right: number };
  /** Present on a source that can filter its own DC. The mixer blocks every source
   *  itself, so it switches the source's own filter off to avoid filtering twice. */
  setDcBlocking?(enabled: boolean): void;
  /** True for a source whose output coupling is part of its hardware model (POKEY):
   *  the mixer leaves its DC handling alone. */
  readonly ownsDcCoupling?: boolean;
  /** The source's channels one by one, if it can tell them apart. */
  readonly channels?: ChannelTap;
}

/** A peripheral that contributes a mono signal to both channels, already level-set
 *  (a speech synthesiser, say). Asked for one sample per output sample. */
export interface MonoAudioSource {
  generateSampleMono(): number;
  readonly channels?: ChannelTap;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** Full-scale amplitude of the beeper path (before the DC-blocker). */
const BEEPER_SCALE = 0.8;
/** Amplitude of the auxiliary DAC path at a signed level of ±1. A DAC feeds a
 *  line-level output, so its full swing (±0.8) is twice the beeper's span. */
const AUX_SCALE = 0.8;
/** Highest aux gain: the DAC can be pushed above the speaker, since real drum
 *  samples only use part of the code range. */
const AUX_GAIN_MAX = 2;

export class AudioMixer {
  /** Previous beeper state for toggle detection (read by io-ports.ts) */
  prevBeeperBit = 0;

  /** T-states per audio sample */
  tStatesPerSample: number;

  /** CPU clock speed in Hz */
  private cpuClock: number;

  /** Beeper duty cycle accumulator for current audio sample */
  private beeperAccum = 0;
  beeperTStatesAccum = 0;

  /**
   * The most recent accumulate call (its level and duration). When one call
   * straddles an output-sample boundary, `generateSamples` uses it to cut that
   * call at the boundary — the part before it belongs to this sample, the rest
   * starts the next — instead of smearing the whole window's average over both.
   */
  private beeperLastLevel = 0;
  private beeperLastElapsed = 0;

  /** One DC blocker per sound device, so each is centred before it is scaled and
   *  mixed. The beeper and PSG prime on their first sample (a signal already at a DC
   *  level — the beeper held high across a reset — starts at zero instead of stepping);
   *  the signed aux DAC is exactly zero at idle and needs no priming. */
  private readonly beeperDC = new DcBlocker();
  private readonly psgDCLeft = new DcBlocker();
  private readonly psgDCRight = new DcBlocker();
  private readonly auxDC = new DcBlocker(44100, false);
  private readonly monoDC = new DcBlocker();
  private readonly boardDCLeft = new DcBlocker();
  private readonly boardDCRight = new DcBlocker();
  /** The PSG whose own filter has been switched off, so it is done once per source. */
  private rawPsg: StereoAudioSource | null = null;

  /** Gain factors for PSG/beeper balance (clamped to 0..1). */
  private _beeperGain = 1.0;
  private _ayGain = 1.0;

  /**
   * Auxiliary analogue channel for a peripheral DAC (e.g. the SpecDrum): its own
   * time-weighted accumulator, DC-blocker and gain, so it balances independently of
   * the beeper and PSG. Dormant — and bit-identical to a mixer without it — until
   * `accumulateAux` is first called.
   *
   * Its input is a SIGNED level in -1..+1, centred on the DAC's idle code. An idle
   * DAC is therefore exactly zero: switching the channel on or off at idle, or
   * resetting it, can't step the output, and the filter needs no priming. (The
   * high-pass still removes a DC level if software parks the DAC off-centre.)
   */
  private auxActive = false;
  private auxAccum = 0;
  private auxLastLevel = 0;
  private auxLastElapsed = 0;
  private _auxGain = 1.0;
  /** Gain of the mono source passed to `generateSamples` (a speech board), 0..2. */
  private _monoGain = 1.0;
  /** Gain of the second stereo source passed to `generateSamples` (a sound card), 0..2. */
  private _boardGain = 1.0;

  /** The channels side by side, while something wants them. */
  private lanes: ChannelLanes | null = null;

  /** Keep each source's channels apart as well as mixing them. `speaker`: the
   *  machine's beeper path is a speaker, not just the tape's sound. */
  splitChannels(on: boolean, speaker: boolean): void {
    if (on === (this.lanes !== null)) return;
    this.lanes?.release();
    this.lanes = on ? new ChannelLanes(speaker, this.cpuClock / this.tStatesPerSample) : null;
  }

  /** The sources last mixed, and the channel list made for them. */
  private heardChip: ChannelTap | null = null;
  private heardExtra: ChannelTap | null = null;
  private heardBoard: ChannelTap | null = null;
  private listed: { chip: ChannelTap | null; extra: ChannelTap | null; board: ChannelTap | null; dac: boolean; speaker: boolean; list: readonly AudioChannel[] } | null = null;

  /** Whether any source last mixed can tell what notes it is playing. */
  get tellsNotes(): boolean { return !!(this.heardChip?.notes || this.heardExtra?.notes || this.heardBoard?.notes); }

  /** Take down the notes the sources last mixed are playing. */
  logNotes(log: NoteLog): void { log.record(this.heardChip, this.heardExtra, this.heardBoard); }

  /** Every channel being mixed, whether kept apart or not. The same array until
   *  the sources change. */
  channelList(speaker: boolean): readonly AudioChannel[] {
    const { heardChip: chip, heardExtra: extra, heardBoard: board, auxActive: dac, listed } = this;
    if (listed && listed.chip === chip && listed.extra === extra && listed.board === board && listed.dac === dac && listed.speaker === speaker) return listed.list;
    const list = listChannels(chip, extra, speaker, dac, board);
    this.listed = { chip, extra, board, dac, speaker, list };
    return list;
  }

  get beeperGain(): number { return this._beeperGain; }
  set beeperGain(v: number) { this._beeperGain = clamp01(v); }

  get ayGain(): number { return this._ayGain; }
  set ayGain(v: number) { this._ayGain = clamp01(v); }
  /** Machine-neutral alias; `ayGain` remains for settings compatibility. */
  get psgGain(): number { return this._ayGain; }
  set psgGain(v: number) { this._ayGain = clamp01(v); }

  /** Aux (DAC) gain, 0..2 — it may exceed 1, unlike the beeper/PSG balance. */
  get auxGain(): number { return this._auxGain; }
  set auxGain(v: number) { this._auxGain = v < 0 ? 0 : v > AUX_GAIN_MAX ? AUX_GAIN_MAX : v; }

  /** Gain of the mono peripheral source (e.g. a speech synthesiser), 0..2 — like
   *  the aux DAC it may exceed unity, since it is a separate line-level source. */
  get monoGain(): number { return this._monoGain; }
  set monoGain(v: number) { this._monoGain = v < 0 ? 0 : v > AUX_GAIN_MAX ? AUX_GAIN_MAX : v; }

  /** Gain of the second stereo source (a sound card beside the machine's own chip),
   *  0..2 for the same reason. */
  get boardGain(): number { return this._boardGain; }
  set boardGain(v: number) { this._boardGain = v < 0 ? 0 : v > AUX_GAIN_MAX ? AUX_GAIN_MAX : v; }

  constructor(cpuClock: number) {
    this.cpuClock = cpuClock;
    // Default to 44100 Hz so the mixer is usable without an explicit init().
    // Audio drivers should still call init(audio.sampleRate) but a missing
    // init must not silently mute the beeper.
    this.tStatesPerSample = cpuClock / 44100;
  }

  /** The machine now runs from another clock (its TV standard changed). */
  setClock(cpuClock: number): void {
    const { sampleRate } = this;
    this.cpuClock = cpuClock;
    this.init(sampleRate);
  }

  /** Compute tStatesPerSample and DC alpha from actual audio sample rate. */
  init(sampleRate: number): void {
    this.tStatesPerSample = this.cpuClock / sampleRate;
    for (const dc of this.blockers()) {
      dc.setSampleRate(sampleRate);
    }
    this.lanes?.setSampleRate(sampleRate);
    // Drop in-flight accumulator state so a mid-stream sample-rate change
    // doesn't reinterpret old T-state counts in the new window size.
    this.discardPending();
  }

  /** Output samples a second, as last set by `init`. */
  get sampleRate(): number { return Math.round(this.cpuClock / this.tStatesPerSample); }

  private blockers(): DcBlocker[] {
    return [this.beeperDC, this.psgDCLeft, this.psgDCRight, this.auxDC, this.monoDC, this.boardDCLeft, this.boardDCRight];
  }

  /** Accumulate beeper duty for the given elapsed T-states. */
  accumulate(beeperBit: number, elapsed: number): void {
    const bit = beeperBit & 1;
    this.beeperAccum += bit * elapsed;
    this.beeperTStatesAccum += elapsed;
    this.beeperLastLevel = bit;
    this.beeperLastElapsed = elapsed;
  }

  /** Accumulate an analogue speaker level (0..1) for the given elapsed
   *  T-states. For outputs that are a weighted mix of several digital lines
   *  (e.g. the Spectrum ULA's EAR + MIC resistor network) rather than a
   *  single 0/1 beeper bit. */
  accumulateLevel(level: number, elapsed: number): void {
    this.beeperAccum += level * elapsed;
    this.beeperTStatesAccum += elapsed;
    this.beeperLastLevel = level;
    this.beeperLastElapsed = elapsed;
  }

  /**
   * Accumulate the auxiliary DAC channel (signed level -1..+1, 0 = idle) for the
   * given elapsed T-states. Call it right after `accumulate`/`accumulateLevel` with
   * the same `elapsed` — the aux channel shares their sample window
   * (`beeperTStatesAccum`).
   */
  accumulateAux(level: number, elapsed: number): void {
    this.auxActive = true;
    this.auxAccum += level * elapsed;
    this.auxLastLevel = level;
    this.auxLastElapsed = elapsed;
  }

  /** Drop all pending (not yet emitted) duty: the beeper's window and the aux
   *  accumulator together. Turbo skips audio, so the window is zeroed each
   *  instruction — and the duty that goes with it must go too, or the next real
   *  sample would be normalised against a window it no longer matches. */
  discardPending(): void {
    this.beeperAccum = 0;
    this.beeperTStatesAccum = 0;
    this.beeperLastElapsed = 0;
    this.auxAccum = 0;
    this.auxLastElapsed = 0;
  }

  /** Generate audio samples when enough T-states have accumulated. A null
   *  sink advances the sources and filters without queuing turbo audio. `board`
   *  is a sound card fitted beside the machine's own chip. */
  generateSamples(
    audio: Audio | null, psg: StereoAudioSource | null, psgEnabled: boolean,
    aux: MonoAudioSource | null = null, board: StereoAudioSource | null = null,
  ): void {
    // Called at instruction rate. Keep the common incomplete window small
    // enough to inline and enter the mixer only at sample rate.
    if (this.beeperTStatesAccum >= this.tStatesPerSample) {
      this.mixPending(audio, psg, psgEnabled, aux, board, true);
    }
  }

  /** For machines with sound chips but no beeper or sampled DAC. Keep the
   *  same sample clock without accumulating or filtering a silent speaker. */
  generateChipSamples(
    elapsed: number, audio: Audio | null, psg: StereoAudioSource,
    aux: MonoAudioSource | null = null, board: StereoAudioSource | null = null,
  ): void {
    this.beeperTStatesAccum += elapsed;
    if (this.beeperTStatesAccum >= this.tStatesPerSample) {
      this.mixPending(audio, psg, true, aux, board, false);
    }
  }

  private sampleBeeper(total: number, extra: number, tps: number): number {
    // Time-weighted duty of the window. The common case — an instruction that
    // straddles the sample boundary — is cut exactly at the boundary. When more
    // is pending than one call can explain (catch-up: snapshot restore,
    // step-frame, deferred drain) the duty is spread proportionally across the
    // windows rather than dumped into the first sample, leaving silence after.
    let duty: number;
    if (this.beeperLastElapsed > extra) {
      const carry = this.beeperLastLevel * extra;
      duty = (this.beeperAccum - carry) / tps;
      this.beeperAccum = carry;
      this.beeperLastElapsed = extra;
    } else {
      duty = this.beeperAccum / total;
      this.beeperAccum -= duty * tps;
      this.beeperLastElapsed = 0;
    }
    return this.beeperDC.process(duty * BEEPER_SCALE);
  }

  private mixPending(
    audio: Audio | null, psg: StereoAudioSource | null, psgEnabled: boolean,
    aux: MonoAudioSource | null, board: StereoAudioSource | null, beeper: boolean,
  ): void {
    const tps = this.tStatesPerSample;
    const lanes = this.lanes;
    do {
      this.heardChip = (psgEnabled && psg?.channels) || null;
      this.heardExtra = aux?.channels ?? null;
      this.heardBoard = board?.channels ?? null;
      if (lanes) {
        lanes.follow(this.heardChip, this.heardExtra, this.auxActive, this.heardBoard);
        audio?.openChannels(lanes.count);
      }
      const total = this.beeperTStatesAccum;
      const extra = total - tps;
      this.beeperTStatesAccum = extra;
      const beeperOut = beeper ? this.sampleBeeper(total, extra, tps) : 0;

      let left: number, right: number;
      if (psgEnabled && psg) {
        const psgSample = psg.generateSampleStereo();
        let psgL = psgSample.left;
        let psgR = psgSample.right;
        if (!psg.ownsDcCoupling) {
          if (psg !== this.rawPsg) {
            psg.setDcBlocking?.(false);
            this.rawPsg = psg;
          }
          psgL = this.psgDCLeft.process(psgL);
          psgR = this.psgDCRight.process(psgR);
        }
        left = psgL * this._ayGain + beeperOut * this._beeperGain;
        right = psgR * this._ayGain + beeperOut * this._beeperGain;
      } else {
        this.psgDCLeft.idle();
        this.psgDCRight.idle();
        left = beeperOut * this._beeperGain;
        right = beeperOut * this._beeperGain;
      }

      let auxOut = 0;
      if (this.auxActive) {
        // Same time-weighting and high-pass as the beeper, then mixed in mono at
        // the aux gain.
        let auxMean: number;
        if (this.auxLastElapsed > extra) {
          const carry = this.auxLastLevel * extra;
          auxMean = (this.auxAccum - carry) / tps;
          this.auxAccum = carry;
          this.auxLastElapsed = extra;
        } else {
          auxMean = this.auxAccum / total;
          this.auxAccum -= auxMean * tps;
          this.auxLastElapsed = 0;
        }
        auxOut = this.auxDC.process(auxMean * AUX_SCALE) * this._auxGain;
        left += auxOut;
        right += auxOut;
      }

      if (aux) {
        const a = this.monoDC.process(aux.generateSampleMono()) * this._monoGain;
        left += a;
        right += a;
      } else {
        this.monoDC.idle();
      }

      if (board) {
        const sample = board.generateSampleStereo();
        left += this.boardDCLeft.process(sample.left) * this._boardGain;
        right += this.boardDCRight.process(sample.right) * this._boardGain;
      } else {
        this.boardDCLeft.idle();
        this.boardDCRight.idle();
      }

      left = Math.max(-1, Math.min(1, left));
      right = Math.max(-1, Math.min(1, right));
      if (lanes) {
        lanes.sample(this._ayGain, this._monoGain, beeperOut * this._beeperGain, auxOut, this._boardGain);
        audio?.pushSample(left, right, lanes.levels);
      } else {
        audio?.pushSample(left, right);
      }
    } while (this.beeperTStatesAccum >= tps);
  }

  /** For boards that integrate their own sample window and feed complete
   * samples to the beeper and stereo PSG paths. Gains are host settings. */
  saveFilterState(w: StateSink): void {
    this.beeperDC.saveState(w);
    this.psgDCLeft.saveState(w);
    this.psgDCRight.saveState(w);
  }

  loadFilterState(r: StateSource): void {
    this.beeperDC.loadState(r);
    this.psgDCLeft.loadState(r);
    this.psgDCRight.loadState(r);
  }

  reset(): void {
    this.discardPending();
    this.prevBeeperBit = 0;
    this.auxActive = false;
    for (const dc of this.blockers()) {
      dc.reset();
    }
  }
}
