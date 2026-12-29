/** Spectrum analyzer looks, carried over from envyplayer. */

export interface AnalyzerStyle {
  readonly name: string;
  /** Hz at the centre of each band. */
  readonly frequencies: readonly number[];
  /** LED segments per band. */
  readonly segments: number;
  readonly colors: {
    /** Lit segments, bottom to top. Six-digit hex: the glow appends an alpha. */
    readonly low: string;
    readonly mid: string;
    readonly high: string;
    readonly inactive: string;
    readonly peak?: string;
    readonly background: string;
    /** Lettering; the low colour when absent. */
    readonly foreground?: string;
  };
  /** How far up (0-1) the mid and high colours start. */
  readonly thresholds: { readonly mid: number; readonly high: number };
  /** Split each segment into this many blocks, `gap` CSS pixels apart. */
  readonly pixels?: { readonly count: number; readonly gap: number };
  /** Smooth bars that uncover a high → mid → low gradient, in place of segments. */
  readonly gradient?: boolean;
}

/** The faceplate behind styles that had envyplayer's own window colour. */
const DARK = '#0a0a0f';

export const ANALYZER_STYLES: Readonly<Record<string, AnalyzerStyle>> = {
  classic: {
    name: 'Classic',
    frequencies: [60, 170, 310, 600, 1000, 3000, 6000, 12000],
    segments: 16,
    colors: { low: '#33ff33', mid: '#ffcc00', high: '#ff3333', inactive: '#252532', background: DARK },
    thresholds: { mid: 0.5, high: 0.75 },
  },
  pioneerGr777: {
    name: 'Pioneer',
    frequencies: [32, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
    segments: 13,
    colors: {
      low: '#ffaa22', mid: '#ffaa22', high: '#ffaa22', inactive: '#2a0808', peak: '#ff3d3d',
      background: '#1a0a00', foreground: '#ffaa22',
    },
    thresholds: { mid: 0.5, high: 0.75 },
  },
  sonySeq711: {
    name: 'Sony',
    frequencies: [63, 160, 400, 1000, 2500, 6300, 16000],
    segments: 12,
    colors: {
      low: '#5eb8c4', mid: '#5eb8c4', high: '#5eb8c4', inactive: 'transparent', peak: '#ff6b35',
      background: DARK,
    },
    thresholds: { mid: 0.5, high: 0.75 },
    pixels: { count: 4, gap: 2 },
  },
  sonyPro: {
    name: 'Pro Gear',
    frequencies: [
      25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
      1000, 1600, 2500, 4000, 6300, 10000, 16000,
    ],
    segments: 24,
    colors: {
      low: '#5eb8c4', mid: '#5eb8c4', high: '#5eb8c4', inactive: 'rgba(255,255,255,0.05)', peak: '#ff6b35',
      background: DARK,
    },
    thresholds: { mid: 0.5, high: 0.75 },
  },
  indigo: {
    name: 'Indigo',
    frequencies: [100, 300, 800, 2000, 5000, 12000],
    segments: 10,
    colors: {
      low: '#1a1a2e', mid: '#1a1a2e', high: '#1a1a2e', inactive: 'rgba(0,0,0,0.03)', peak: '#2a2a4e',
      background: '#6b8cae', foreground: '#1a1a2e',
    },
    thresholds: { mid: 0.5, high: 0.75 },
    pixels: { count: 5, gap: 1 },
  },
  chillwave: {
    name: 'Chillwave',
    frequencies: [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
    segments: 16,
    colors: {
      low: '#4488ff', mid: '#aa88ff', high: '#ff88ff', inactive: 'rgba(0,0,0,0.03)', peak: '#ffaa44',
      background: DARK,
    },
    thresholds: { mid: 0.45, high: 0.7 },
    pixels: { count: 2, gap: 2 },
  },
  ember: {
    name: 'Ember',
    frequencies: [55, 110, 220, 440, 880, 1760, 3520, 7040, 14080],
    segments: 12,
    colors: {
      low: '#ffdd00', mid: '#ff6600', high: '#ff0000', inactive: 'rgba(0,0,0,0.04)', peak: '#440044',
      background: '#0a0404', foreground: '#ff6600',
    },
    thresholds: { mid: 0.3, high: 0.7 },
    pixels: { count: 3, gap: 2 },
  },
  lover: {
    name: 'Lover',
    frequencies: [80, 200, 400, 800, 1600, 3200, 6400, 12800],
    segments: 14,
    colors: {
      low: '#ffb6d9', mid: '#d4a5ff', high: '#a5d4ff', inactive: 'rgba(255,182,217,0.08)', peak: '#ffd700',
      background: '#1a0a14', foreground: '#ffb6d9',
    },
    thresholds: { mid: 0.4, high: 0.75 },
    pixels: { count: 2, gap: 3 },
  },
  midnights: {
    name: 'Midnights',
    frequencies: [50, 120, 280, 600, 1200, 2400, 5000, 10000, 16000],
    segments: 16,
    colors: {
      low: '#1e3a5f', mid: '#4a3470', high: '#8b7ec8', inactive: 'rgba(30,58,95,0.15)', peak: '#c0c0e0',
      background: '#0a0a12', foreground: '#8b7ec8',
    },
    thresholds: { mid: 0.35, high: 0.7 },
  },
  tracker: {
    name: 'Tracker',
    frequencies: [100, 300, 1000, 3000, 8000, 14000],
    segments: 20,
    colors: {
      low: '#22cc22', mid: '#ffcc00', high: '#ff3333', inactive: '#1a1a1a', peak: '#00ffff',
      background: '#0d0d0d', foreground: '#22cc22',
    },
    thresholds: { mid: 0.5, high: 0.75 },
    gradient: true,
  },
};

/** The style saved under `id`, or Classic for one that no longer exists. */
export function analyzerStyle(id: string): AnalyzerStyle {
  return Object.prototype.hasOwnProperty.call(ANALYZER_STYLES, id) ? ANALYZER_STYLES[id] : ANALYZER_STYLES.classic;
}

/** The colour of a lit segment, counted from 0 at the bottom. */
export function segmentColor(style: AnalyzerStyle, segment: number): string {
  const position = segment / style.segments;
  if (position > style.thresholds.high) return style.colors.high;
  if (position > style.thresholds.mid) return style.colors.mid;
  return style.colors.low;
}

/** Which channels run high to low: none, just one of a stereo pair, or all. */
export type MirrorMode = 'none' | 'left' | 'right' | 'both';

export function isMirrored(mode: string, channel: 'left' | 'right' | 'mono' | number): boolean {
  return mode === 'both' || mode === channel;
}
