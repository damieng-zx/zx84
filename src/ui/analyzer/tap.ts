/**
 * Listens in on a machine's audio with Web Audio AnalyserNodes.
 *
 * The tap hangs off the output node ahead of the volume control and leads
 * nowhere, so it neither changes the sound nor follows the volume slider.
 */

import { FFT_SIZE } from '@/ui/analyzer/bands.ts';

type Spectrum = Uint8Array<ArrayBuffer>;

/** Web Audio's own smoothing between one spectrum and the next. */
const SMOOTHING = 0.5;
/** The spectrum's scale. A full-scale sine reads about -14 dB (halved between its
 *  two frequencies, then the Blackman window's 0.42), so that sits near the top. */
export const MIN_DB = -75;
export const MAX_DB = -10;

interface Graph {
  source: AudioNode;
  splitter: ChannelSplitterNode;
  left: AnalyserNode;
  right: AnalyserNode;
  mono: AnalyserNode;
  /** The machine's separate channels, from their source's second output. */
  channels: { source: AudioNode; splitter: ChannelSplitterNode; analysers: AnalyserNode[] } | null;
}

export class AudioTap {
  private graph: Graph | null = null;
  private readonly spectrum: Spectrum;

  /** A larger `fftSize` tells low notes apart better, but answers later. */
  constructor(private readonly fftSize = FFT_SIZE) {
    this.spectrum = new Uint8Array(fftSize / 2);
  }

  get sampleRate(): number { return this.graph?.source.context.sampleRate ?? 0; }

  /**
   * Follow `source`, the live machine's sound. Cheap to call every frame: a model
   * switch builds a new AudioContext, and this is how the tap notices. `channels`
   * is how many separate channels the second output of `channelSource` carries.
   * Returns true when the source changed.
   */
  follow(source: AudioNode | null, channels = 0, channelSource = source): boolean {
    const moved = source !== (this.graph?.source ?? null);
    if (moved) {
      this.detach();
      if (source) this.graph = connect(source, this.fftSize);
    }
    if (this.graph && channels !== (this.graph.channels?.analysers.length ?? 0)) {
      disconnectChannels(this.graph);
      if (channels > 0 && channelSource) this.graph.channels = connectChannels(channelSource, channels, this.fftSize);
    }
    return moved;
  }

  /** The current spectrum of a side, the mix, or a separate channel by number;
   *  valid until the next call. */
  read(channel: 'left' | 'right' | 'mono' | number): Uint8Array {
    const analyser = typeof channel === 'number' ? this.graph?.channels?.analysers[channel] : this.graph?.[channel];
    if (analyser) analyser.getByteFrequencyData(this.spectrum);
    else this.spectrum.fill(0);
    return this.spectrum;
  }

  detach(): void {
    const graph = this.graph;
    this.graph = null;
    if (!graph) return;
    disconnectChannels(graph);
    graph.splitter.disconnect();
    for (const node of [graph.splitter, graph.mono]) {
      // Throws if the machine was destroyed first and dropped its connections.
      try { graph.source.disconnect(node); } catch { /* already gone */ }
    }
  }
}

function disconnectChannels(graph: Graph): void {
  const channels = graph.channels;
  graph.channels = null;
  if (!channels) return;
  channels.splitter.disconnect();
  try { channels.source.disconnect(channels.splitter); } catch { /* already gone */ }
}

function connectChannels(source: AudioNode, count: number, fftSize: number): Graph['channels'] {
  const splitter = source.context.createChannelSplitter(count);
  const analysers = Array.from({ length: count }, (_, i) => {
    const node = createAnalyser(source.context, fftSize);
    splitter.connect(node, i);
    return node;
  });
  source.connect(splitter, 1);
  return { source, splitter, analysers };
}

function createAnalyser(ctx: BaseAudioContext, fftSize: number): AnalyserNode {
  const node = ctx.createAnalyser();
  node.fftSize = fftSize;
  node.smoothingTimeConstant = SMOOTHING;
  node.minDecibels = MIN_DB;
  node.maxDecibels = MAX_DB;
  return node;
}

function connect(source: AudioNode, fftSize: number): Graph {
  const ctx = source.context;
  const graph: Graph = {
    source, splitter: ctx.createChannelSplitter(2),
    left: createAnalyser(ctx, fftSize), right: createAnalyser(ctx, fftSize), mono: createAnalyser(ctx, fftSize),
    channels: null,
  };
  source.connect(graph.splitter);
  graph.splitter.connect(graph.left, 0);
  graph.splitter.connect(graph.right, 1);
  source.connect(graph.mono);
  return graph;
}
