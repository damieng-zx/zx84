/**
 * Web Audio output for ZX Spectrum beeper + AY chip.
 *
 * Primary path: AudioWorklet with a SharedArrayBuffer ring buffer —
 * the emulation thread writes samples, the audio thread reads them
 * with zero copying. Requires Cross-Origin-Isolation headers.
 *
 * Fallback: ScriptProcessorNode (deprecated but universally supported).
 *
 * Both paths share a single AudioRing implementation. The only difference
 * is the backing buffer (SharedArrayBuffer vs ArrayBuffer); Atomics works
 * on both so the writer code is identical.
 */

import { Equalizer, EQ_NEUTRAL, isNeutral, type EqualizerSettings } from '@/equalizer.ts';

const RING_SIZE = 8192;
const RING_MASK = RING_SIZE - 1;
// Publish at least four times per 128-sample worklet quantum.
const PUBLISH_INTERVAL = 32;
/** Channels of the worklet's second output, which carries the machine's sound
 *  channels one by one for a display. */
const MAX_CHANNELS = 16;

interface AudioRing {
  l: Float32Array;
  r: Float32Array;
  pos: Int32Array;            // [0] = writePos, [1] = readPos
  buffer: ArrayBuffer | SharedArrayBuffer;
}

function makeRing(shared: boolean): AudioRing {
  const byteLength = RING_SIZE * 8 + 8;
  const buffer: ArrayBuffer | SharedArrayBuffer = shared
    ? new SharedArrayBuffer(byteLength)
    : new ArrayBuffer(byteLength);
  return {
    buffer,
    l: new Float32Array(buffer, 0, RING_SIZE),
    r: new Float32Array(buffer, RING_SIZE * 4, RING_SIZE),
    pos: new Int32Array(buffer, RING_SIZE * 8, 2),
  };
}

function ringBuffered(ring: AudioRing): number {
  return (Atomics.load(ring.pos, 0) - Atomics.load(ring.pos, 1) + RING_SIZE) & RING_MASK;
}

function ringReset(ring: AudioRing): void {
  Atomics.store(ring.pos, 0, 0);
  Atomics.store(ring.pos, 1, 0);
  ring.l.fill(0);
  ring.r.fill(0);
}

/** Inlined AudioWorklet processor (avoids a separate JS file). */
const WORKLET_SOURCE = `
class SpectrumProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = options.processorOptions;
    this.ringL = new Float32Array(o.buf, 0, o.size);
    this.ringR = new Float32Array(o.buf, o.size * 4, o.size);
    this.pos = new Int32Array(o.buf, o.size * 8, 2);
    this.mask = o.size - 1;
    this.lanes = [];
    this.port.onmessage = (e) => {
      const { buf, count } = e.data;
      this.lanes = Array.from({ length: count }, (_, c) => new Float32Array(buf, c * o.size * 4, o.size));
    };
  }
  process(inputs, outputs) {
    const out = outputs[0];
    if (!out || !out[0]) return true;
    const outL = out[0];
    const outR = out[1] || outL;
    let rp = Atomics.load(this.pos, 1);
    const wp = Atomics.load(this.pos, 0);
    const start = rp;
    for (let i = 0; i < outL.length; i++) {
      if (rp !== wp) {
        outL[i] = this.ringL[rp];
        outR[i] = this.ringR[rp];
        rp = (rp + 1) & this.mask;
      } else {
        outL[i] = 0;
        outR[i] = 0;
      }
    }
    const count = (rp - start) & this.mask;
    for (let c = 0; c < this.lanes.length; c++) {
      const from = this.lanes[c], to = outputs[1][c];
      for (let i = 0; i < count; i++) to[i] = from[(start + i) & this.mask];
    }
    Atomics.store(this.pos, 1, rp);
    return true;
  }
}
registerProcessor('spectrum-audio', SpectrumProcessor);
`;

export class Audio {
  ctx: AudioContext | null = null;
  private gainNode: GainNode | null = null;

  private workletNode: AudioWorkletNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private ring: AudioRing | null = null;
  private frameWrite = -1;
  private readLimit = 0;

  /** The separate channels' samples, end to end, at the ring's positions. */
  private channelRing: Float32Array<SharedArrayBuffer> | null = null;
  private channelCount = 0;

  /** Volume set before init() — applied at the end of init(). */
  private pendingVolume = 0.7;

  /** Built the first time it has something to do, and left in the chain. */
  private equalizer: Equalizer | null = null;
  private equalizerSettings: EqualizerSettings = EQ_NEUTRAL;

  // Default to 48 kHz — the platform default on Windows and most modern
  // DACs. Overwritten by init() with the AudioContext's actual rate.
  // (Avoid 44.1 kHz: AY tones come out subtly mistuned if we lie to consumers
  // about the rate before the context exists.)
  sampleRate = 48000;
  running = false;

  /**
   * Initialize audio context and output node.
   * Tries AudioWorklet + SharedArrayBuffer first; falls back to
   * ScriptProcessorNode if unavailable.
   */
  async init(): Promise<void> {
    if (this.ctx) {
      // Not awaited: until the first click or key press the browser leaves this
      // pending, and the machine runs without sound meanwhile.
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }

    // Let the platform pick the sample rate (don't force 44.1 kHz — the
    // platform default is usually 48 kHz on Windows / many DACs and forcing
    // a non-native rate adds a hidden resampler stage).
    this.ctx = new AudioContext();
    this.sampleRate = this.ctx.sampleRate;

    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = this.pendingVolume;

    if (typeof SharedArrayBuffer !== 'undefined' && this.ctx.audioWorklet) {
      try {
        const blob = new Blob([WORKLET_SOURCE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        await this.ctx.audioWorklet.addModule(url);
        URL.revokeObjectURL(url);

        this.ring = makeRing(true);
        this.workletNode = new AudioWorkletNode(this.ctx, 'spectrum-audio', {
          numberOfInputs: 0,
          numberOfOutputs: 2,
          outputChannelCount: [2, MAX_CHANNELS],
          processorOptions: { buf: this.ring.buffer, size: RING_SIZE },
        });
        this.workletNode.connect(this.gainNode);
        this.sendChannels();
      } catch {
        // Drop any SAB we may have allocated so the fallback path doesn't leak it.
        this.ring = null;
        this.initScriptProcessor();
      }
    } else {
      this.initScriptProcessor();
    }

    this.setEqualizer(this.equalizerSettings);   // as set before init()
    this.gainNode.connect(this.ctx.destination);
    this.running = true;
  }

  private initScriptProcessor(): void {
    if (!this.ctx || !this.gainNode) return;
    this.ring = makeRing(false);
    this.processor = this.ctx.createScriptProcessor(4096, 0, 2);
    this.processor.onaudioprocess = (e) => this.audioCallback(e);
    this.processor.connect(this.gainNode);
  }

  private audioCallback(e: AudioProcessingEvent): void {
    const outL = e.outputBuffer.getChannelData(0);
    const outR = e.outputBuffer.getChannelData(1);
    const ring = this.ring;
    if (!ring) {
      outL.fill(0);
      outR.fill(0);
      return;
    }
    let rp = Atomics.load(ring.pos, 1);
    const wp = Atomics.load(ring.pos, 0);
    for (let i = 0; i < outL.length; i++) {
      if (rp !== wp) {
        outL[i] = ring.l[rp];
        outR[i] = ring.r[rp];
        rp = (rp + 1) & RING_MASK;
      } else {
        outL[i] = 0;
        outR[i] = 0;
      }
    }
    Atomics.store(ring.pos, 1, rp);
  }

  /** The node the machine's sound comes out of, ahead of the volume control. Its
   *  second output, when it has one, carries the open channels. */
  get output(): AudioNode | null { return this.workletNode ?? this.processor; }

  /** The sound as the volume control gets it, equalized. The separate channels
   *  leave `output` before the equalizer. */
  get mix(): AudioNode | null { return this.equalizer?.output ?? this.output; }

  /** Carry `count` separate channels alongside the mix. Needs the worklet: the
   *  fallback node has a single output. */
  openChannels(count: number): void {
    if (count === this.channelCount) return;
    this.channelCount = Math.min(count, MAX_CHANNELS);
    this.sendChannels();
  }

  private sendChannels(): void {
    if (!this.workletNode || (this.channelCount === 0 && !this.channelRing)) return;
    this.channelRing ??= new Float32Array(
      new SharedArrayBuffer(RING_SIZE * MAX_CHANNELS * Float32Array.BYTES_PER_ELEMENT));
    this.workletNode.port.postMessage({ buf: this.channelRing.buffer, count: this.channelCount });
  }

  /** Only this thread writes. During a frame we can keep the producer cursor
   * locally and publish complete groups, including the separate channel data. */
  beginFrame(): void {
    if (!this.ring) return;
    this.frameWrite = Atomics.load(this.ring.pos, 0);
    this.readLimit = Atomics.load(this.ring.pos, 1);
  }

  /** Publish a short final group before pacing checks, even on a debug stop. */
  endFrame(): void {
    if (this.frameWrite < 0 || !this.ring) return;
    Atomics.store(this.ring.pos, 0, this.frameWrite);
    this.frameWrite = -1;
  }

  pushSample(left: number, right: number, channels?: Float32Array): void {
    const ring = this.ring;
    if (!ring) return;
    const batched = this.frameWrite >= 0;
    const at = batched ? this.frameWrite : Atomics.load(ring.pos, 0);
    const next = (at + 1) & RING_MASK;
    // A stale read position only underestimates free space. Refresh it
    // before dropping a sample, and always reserve one slot.
    if (!batched || next === this.readLimit) {
      this.readLimit = Atomics.load(ring.pos, 1);
      if (next === this.readLimit) return;
    }
    if (channels && this.channelRing) {
      for (let c = 0; c < this.channelCount; c++) this.channelRing[c * RING_SIZE + at] = channels[c];
    }
    ring.l[at] = left;
    ring.r[at] = right;
    if (batched) this.frameWrite = next;
    if (!batched || (next & (PUBLISH_INTERVAL - 1)) === 0) Atomics.store(ring.pos, 0, next);
  }

  bufferedSamples(): number {
    if (!this.ring) return 0;
    return ringBuffered(this.ring);
  }

  /** Samples consumed together by the active output backend. */
  get outputBlockSize(): number { return this.processor?.bufferSize ?? 128; }

  /** One ring slot is reserved to distinguish full from empty. */
  get bufferCapacity(): number { return RING_SIZE - 1; }

  setVolume(v: number): void {
    if (!Number.isFinite(v)) return;       // ignore NaN / ±Infinity
    const clamped = Math.max(0, Math.min(1, v));
    this.pendingVolume = clamped;
    if (this.gainNode) this.gainNode.gain.value = clamped;
  }

  setEqualizer(settings: EqualizerSettings): void {
    this.equalizerSettings = settings;
    const source = this.output;
    if (!this.ctx || !this.gainNode || !source) return;
    if (!this.equalizer) {
      if (isNeutral(settings)) return;
      this.equalizer = new Equalizer(this.ctx);
      source.disconnect(this.gainNode);
      source.connect(this.equalizer.input);
      this.equalizer.output.connect(this.gainNode);
    }
    this.equalizer.apply(settings);
  }

  reset(): void {
    if (this.ring) ringReset(this.ring);
    this.frameWrite = -1;
  }

  destroy(): void {
    if (this.workletNode) {
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.processor) {
      this.processor.disconnect();
      this.processor = null;
    }
    if (this.equalizer) {
      this.equalizer.output.disconnect();
      this.equalizer = null;
    }
    if (this.gainNode) {
      this.gainNode.disconnect();
      this.gainNode = null;
    }
    if (this.ctx) {
      // close() returns a promise; fire-and-forget but swallow rejection so
      // we don't leak an unhandled-rejection. The context is already detached.
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.ring = null;
    this.channelRing = null;
    this.frameWrite = -1;
    this.running = false;
  }
}
