/**
 * Where the analyzer's bars go, in whole device pixels so segments stay crisp.
 *
 * The proportions are envyplayer's: gaps shrink with the box, from a reference of
 * 320 × 200 CSS pixels. A docked pane is narrower than envyplayer's window could
 * ever be, so gaps also give way to the bars when there are many bands to fit.
 */

import type { AnalyzerStyle } from '@/ui/analyzer/styles.ts';

export interface AnalyzerLayout {
  /** Left edge of each channel's first bar. */
  channelX: number[];
  bandWidth: number;
  channelWidth: number;
  /** Device pixels of glow at full strength. See {@link glowFor}. */
  glowSize: number;
  /** From one bar's left edge to the next. */
  bandStep: number;
  barsTop: number;
  barsHeight: number;
  ledHeight: number;
  /** From one segment's top edge to the next. */
  ledStep: number;
  /** Blocks across a segment; a single one is a solid segment. */
  pixels: { count: number; width: number; step: number };
  /** Lettering height, 0 to 1 of full size. */
  scale: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Largest share of a bar's or segment's pitch that may go to the gap. */
const MAX_GAP_SHARE = 0.35;

function gapFor(wanted: number, space: number, count: number): number {
  if (space < count * 2) return 0;
  return Math.max(1, Math.min(Math.round(wanted), Math.floor(space / count * MAX_GAP_SHARE)));
}

/** `width` and `height` are device pixels, `dpr` of them to a CSS pixel. */
export function layoutAnalyzer(
  width: number, height: number, dpr: number,
  style: AnalyzerStyle, channels: number, labels: boolean,
): AnalyzerLayout {
  const scale = clamp(Math.min(width / dpr / 320, height / dpr / 200), 0, 1);
  const bands = style.frequencies.length;
  const px = (css: number) => Math.round(css * dpr);

  const padX = px(8);
  // Many channels leave less between them.
  const channelGap = Math.min(px(clamp(24 * scale, 8, 24)), Math.floor(width * 0.15 / Math.max(1, channels - 1)));
  const channelWidth = Math.floor((width - padX * 2 - channelGap * (channels - 1)) / channels);
  const bandGap = gapFor(6 * scale * dpr, channelWidth, bands);
  const bandWidth = Math.max(1, Math.floor((channelWidth - bandGap * (bands - 1)) / bands));
  const bandStep = bandWidth + bandGap;
  const used = bandStep * bands - bandGap;

  // Without lettering the bars get the whole face, bar an even margin.
  const above = px(labels ? 18 : 8);
  const room = Math.max(style.segments, height - above - px(labels ? 20 : 8));
  const { ledHeight, ledGap } = stackSegments(style, room, 6 * scale * dpr);
  const ledStep = ledHeight + ledGap;
  const barsHeight = ledStep * style.segments - ledGap;
  const spare = Math.max(0, room - barsHeight);

  return {
    channelX: Array.from({ length: channels }, (_, c) =>
      padX + c * (channelWidth + channelGap) + Math.floor((channelWidth - used) / 2)),
    bandWidth, bandStep, barsHeight, channelWidth,
    glowSize: glowFor(Math.min(bandStep, ledStep * 3), dpr),
    // Any odd pixels go above labelled bars, which stand on their labels.
    barsTop: above + (labels ? spare : Math.floor(spare / 2)),
    ledHeight, ledStep,
    pixels: splitSegment(bandWidth, style, dpr),
    scale,
  };
}

/**
 * How far the glow reaches for bars `pitch` apart. A fixed size piles halo upon
 * halo when the bars are narrow, and one in proportion all but vanishes; growing
 * with the square root keeps the light between the bars about even.
 */
function glowFor(pitch: number, dpr: number): number {
  return Math.sqrt(pitch * 30 * dpr);
}

/** Fit whole-pixel segments to the height, trading a pixel of gap either way for
 *  the combination that leaves least of it unused. */
function stackSegments(style: AnalyzerStyle, room: number, wanted: number): { ledHeight: number; ledGap: number } {
  const count = style.segments;
  const at = (ledGap: number) => ({ ledGap, ledHeight: Math.max(1, Math.floor((room - ledGap * (count - 1)) / count)) });
  if (style.gradient) return at(0);
  const used = (s: { ledHeight: number; ledGap: number }) => s.ledHeight * count + s.ledGap * (count - 1);
  const gap = gapFor(wanted, room, count);
  let best = at(gap);
  for (const other of [at(gap + 1), at(gap - 1)]) {
    if (other.ledGap >= 1 && other.ledGap <= other.ledHeight && used(other) <= room && used(other) > used(best)) best = other;
  }
  return best;
}

/** Divide a segment into blocks, closing up the gaps and then giving up on the
 *  pattern altogether when the bar is too narrow to show it. */
function splitSegment(bandWidth: number, style: AnalyzerStyle, dpr: number): AnalyzerLayout['pixels'] {
  if (style.pixels) {
    const { count } = style.pixels;
    for (const gap of [Math.round(style.pixels.gap * dpr), 1]) {
      const width = Math.floor((bandWidth - gap * (count - 1)) / count);
      if (width >= gap) return { count, width, step: width + gap };
    }
  }
  return { count: 1, width: bandWidth, step: bandWidth };
}
