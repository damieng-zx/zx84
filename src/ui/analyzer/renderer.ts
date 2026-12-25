/**
 * Draws the analyzer to a canvas.
 *
 * envyplayer gives every segment its own element. Here the emulator shares the
 * main thread, so a bar of each height is drawn once, its glow separately, and a
 * frame is then a couple of images per bar however wide the glow. A frame in which
 * no segment changed is not drawn at all.
 *
 * All the glow goes on a layer under all the segments, and the lettering on top,
 * so a wide glow from one bar never washes out the next.
 */

import { frequencyLabel, type BandMeter } from '@/ui/analyzer/bands.ts';
import { layoutAnalyzer, type AnalyzerLayout } from '@/ui/analyzer/layout.ts';
import { segmentColor, type AnalyzerStyle } from '@/ui/analyzer/styles.ts';

/** How far the glow swells before blurring, as a share of its size. */
const GLOW_SPREAD = 0.25;
/** Halos pile up as they widen, so the layer dims toward this at full glow to keep
 *  the segments standing out from it. */
const FULL_GLOW_OPACITY = 0.8;

export interface AnalyzerView {
  style: AnalyzerStyle;
  /** Strength of the glow around lit segments, 0 (none) to 100. */
  glow: number;
  peaks: boolean;
  labels: boolean;
}

export interface AnalyzerChannel {
  name: string;
  meter: BandMeter;
  mirrored: boolean;
}

/** Everything that depends on the size and settings but not on the sound. */
interface Scene {
  layout: AnalyzerLayout;
  /** Faceplate and unlit segments. */
  backdrop: HTMLCanvasElement;
  /** Names and frequencies; null when they are off. */
  lettering: HTMLCanvasElement | null;
  /** Null when there is no glow, or the style has smooth bars. */
  glow: GlowArt | null;
  /** Lit bars by height in segments, made as they are first needed. */
  bars: Map<number, HTMLCanvasElement>;
}

interface GlowArt {
  layer: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  opacity: number;
  /** How far the glow images overhang the bar on every side. */
  margin: number;
  /** One segment's glow, by colour. */
  segments: Map<string, HTMLCanvasElement>;
  /** Whole bars' glow by height in segments. */
  bars: Map<number, HTMLCanvasElement>;
}

export class AnalyzerRenderer {
  private readonly ctx: CanvasRenderingContext2D;
  private scene: Scene | null = null;
  /** What is on screen, as a lit height and a peak position per bar. */
  private drawn: number[] = [];
  private next: number[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.ctx = context(canvas);
  }

  /** Rebuild the scene on the next draw: the size or any setting changed. */
  invalidate(): void { this.scene = null; }

  resize(width: number, height: number): void {
    if (this.canvas.width === width && this.canvas.height === height) return;
    this.canvas.width = width;
    this.canvas.height = height;
    this.invalidate();
  }

  draw(view: AnalyzerView, channels: readonly AnalyzerChannel[]): void {
    const { width, height } = this.canvas;
    if (width === 0 || height === 0) return;
    const rebuilt = !this.scene;
    const scene = this.scene ??= buildScene(view, channels, width, height);
    if (!this.measure(view, channels, scene.layout) && !rebuilt) return;

    const { ctx } = this;
    const { style } = view;
    const { layout, glow } = scene;
    ctx.drawImage(scene.backdrop, 0, 0);
    if (glow) {
      glow.ctx.clearRect(0, 0, width, height);
      this.eachBar(channels, layout, (x, lit, peak) => drawGlow(style, layout, glow, x, lit, peak));
      ctx.globalAlpha = glow.opacity;
      ctx.drawImage(glow.layer, 0, 0);
      ctx.globalAlpha = 1;
    }
    this.eachBar(channels, layout, (x, lit, peak) => {
      if (style.gradient) drawSmoothBar(ctx, style, layout, x, lit, peak);
      else drawSegments(ctx, style, scene, x, lit, peak);
    });
    if (scene.lettering) ctx.drawImage(scene.lettering, 0, 0);
  }

  private eachBar(
    channels: readonly AnalyzerChannel[], layout: AnalyzerLayout,
    visit: (x: number, lit: number, peak: number) => void,
  ): void {
    let at = 0;
    channels.forEach(({ meter }, c) => {
      for (let i = 0; i < meter.bandCount; i++, at += 2) {
        visit(layout.channelX[c] + i * layout.bandStep, this.drawn[at], this.drawn[at + 1]);
      }
    });
  }

  /** Work out each bar's state; true if any differs from what is on screen. */
  private measure(view: AnalyzerView, channels: readonly AnalyzerChannel[], layout: AnalyzerLayout): boolean {
    const steps = view.style.gradient ? layout.barsHeight : view.style.segments;
    const next = this.next;
    next.length = 0;
    for (const { meter, mirrored } of channels) {
      for (let i = 0; i < meter.bandCount; i++) {
        const band = mirrored ? meter.bandCount - 1 - i : i;
        const lit = Math.floor(meter.levels[band] * steps);
        const peak = Math.floor(meter.peaks[band] * steps);
        // -1: no marker, because it is off, at rest, or inside the lit bar.
        next.push(lit, view.peaks && peak > 0 && peak >= lit && peak < steps ? peak : -1);
      }
    }
    const changed = next.length !== this.drawn.length || next.some((v, i) => v !== this.drawn[i]);
    this.next = this.drawn;
    this.drawn = next;
    return changed;
  }
}

// ── Per frame ───────────────────────────────────────────────────────────

/** Top of a segment, counted from 0 at the bottom, below the top of its bar. */
function segmentTop(layout: AnalyzerLayout, segment: number): number {
  return layout.barsHeight - segment * layout.ledStep - layout.ledHeight;
}

function peakColor(style: AnalyzerStyle, segment: number): string {
  return style.colors.peak ?? segmentColor(style, segment);
}

function drawSegments(
  ctx: CanvasRenderingContext2D, style: AnalyzerStyle, { layout, bars }: Scene,
  x: number, lit: number, peak: number,
): void {
  if (lit > 0) {
    let bar = bars.get(lit);
    if (!bar) {
      bar = makeCanvas(layout.bandWidth, layout.barsHeight);
      const barCtx = context(bar);
      for (let s = 0; s < lit; s++) {
        barCtx.fillStyle = segmentColor(style, s);
        fillSegment(barCtx, layout, 0, segmentTop(layout, s));
      }
      bars.set(lit, bar);
    }
    ctx.drawImage(bar, x, layout.barsTop);
  }
  if (peak >= 0) {
    ctx.fillStyle = peakColor(style, peak);
    fillSegment(ctx, layout, x, layout.barsTop + segmentTop(layout, peak));
  }
}

function drawGlow(
  style: AnalyzerStyle, layout: AnalyzerLayout, glow: GlowArt, x: number, lit: number, peak: number,
): void {
  const { margin, segments, bars } = glow;
  if (lit > 0) {
    let bar = bars.get(lit);
    if (!bar) {
      bar = makeCanvas(layout.bandWidth + margin * 2, layout.barsHeight + margin * 2);
      const barCtx = context(bar);
      for (let s = 0; s < lit; s++) {
        barCtx.drawImage(segments.get(segmentColor(style, s))!, 0, segmentTop(layout, s));
      }
      bars.set(lit, bar);
    }
    glow.ctx.drawImage(bar, x - margin, layout.barsTop - margin);
  }
  if (peak >= 0) {
    glow.ctx.drawImage(
      segments.get(peakColor(style, peak))!, x - margin, layout.barsTop + segmentTop(layout, peak) - margin);
  }
}

function drawSmoothBar(
  ctx: CanvasRenderingContext2D, style: AnalyzerStyle, layout: AnalyzerLayout,
  x: number, lit: number, peak: number,
): void {
  const bottom = layout.barsTop + layout.barsHeight;
  const gradient = ctx.createLinearGradient(0, layout.barsTop, 0, bottom);
  gradient.addColorStop(0, style.colors.high);
  gradient.addColorStop(0.5, style.colors.mid);
  gradient.addColorStop(1, style.colors.low);
  ctx.fillStyle = gradient;
  ctx.fillRect(x, bottom - lit, layout.bandWidth, lit);
  if (peak >= 0) {
    ctx.fillStyle = style.colors.peak ?? style.colors.high;
    ctx.fillRect(x, bottom - peak, layout.bandWidth, Math.min(peak, Math.round(2 * devicePixelRatio)));
  }
}

// ── Scene ───────────────────────────────────────────────────────────────

function buildScene(
  view: AnalyzerView, channels: readonly AnalyzerChannel[], width: number, height: number,
): Scene {
  const { style } = view;
  const layout = layoutAnalyzer(
    width, height, devicePixelRatio, style, channels.length, view.labels);

  const backdrop = makeCanvas(width, height);
  const ctx = context(backdrop);
  ctx.fillStyle = style.colors.background;
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = style.colors.inactive;
  channels.forEach(({ meter }, c) => {
    for (let i = 0; i < meter.bandCount; i++) {
      const x = layout.channelX[c] + i * layout.bandStep;
      if (style.gradient) {
        ctx.fillRect(x, layout.barsTop, layout.bandWidth, layout.barsHeight);
        continue;
      }
      for (let s = 0; s < style.segments; s++) fillSegment(ctx, layout, x, layout.barsTop + s * layout.ledStep);
    }
  });

  let lettering: HTMLCanvasElement | null = null;
  if (view.labels) {
    lettering = makeCanvas(width, height);
    drawLettering(context(lettering), style, channels, layout, height);
  }
  const glow = view.glow > 0 && !style.gradient ? makeGlow(style, layout, view.glow, width, height) : null;
  return { layout, backdrop, lettering, glow, bars: new Map() };
}

function makeGlow(
  style: AnalyzerStyle, layout: AnalyzerLayout, strength: number, width: number, height: number,
): GlowArt {
  const blur = layout.glowSize * strength / 100;
  const margin = Math.ceil(blur * (1 + GLOW_SPREAD));
  const { low, mid, high, peak } = style.colors;
  const segments = new Map<string, HTMLCanvasElement>();
  for (const color of [low, mid, high, peak]) {
    if (color && !segments.has(color)) segments.set(color, segmentGlow(layout, color, blur, margin));
  }
  const layer = makeCanvas(width, height);
  return {
    layer, ctx: context(layer), margin, segments, bars: new Map(),
    opacity: 1 - (1 - FULL_GLOW_OPACITY) * strength / 100,
  };
}

/** A segment's halo as CSS draws a box-shadow: swollen, then blurred. A canvas
 *  shadow cannot swell, so cast it from a larger segment that is off the canvas. */
function segmentGlow(layout: AnalyzerLayout, color: string, blur: number, margin: number): HTMLCanvasElement {
  const canvas = makeCanvas(layout.bandWidth + margin * 2, layout.ledHeight + margin * 2);
  const ctx = context(canvas);
  const spread = blur * GLOW_SPREAD;
  const away = canvas.width * 2;
  ctx.fillStyle = color;
  ctx.shadowColor = `${color}aa`;
  ctx.shadowBlur = blur;
  ctx.shadowOffsetX = away;
  const { count, width, step } = layout.pixels;
  for (let p = 0; p < count; p++) {
    ctx.fillRect(margin + p * step - spread - away, margin - spread, width + spread * 2, layout.ledHeight + spread * 2);
  }
  return canvas;
}

function drawLettering(
  ctx: CanvasRenderingContext2D, style: AnalyzerStyle, channels: readonly AnalyzerChannel[],
  layout: AnalyzerLayout, height: number,
): void {
  const { colors, frequencies } = style;
  const dpr = devicePixelRatio;
  const font = (css: number) => `${Math.round(css * dpr)}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillStyle = colors.foreground ?? colors.low;
  channels.forEach(({ name, mirrored }, c) => {
    const centre = (i: number) => layout.channelX[c] + i * layout.bandStep + layout.bandWidth / 2;
    const last = frequencies.length - 1;
    ctx.font = font(9);
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.6;
    ctx.fillText(name, (centre(0) + centre(last)) / 2, 9 * dpr, layout.channelWidth);
    ctx.globalAlpha = 1;

    ctx.font = font(9 + 3 * layout.scale);
    ctx.textBaseline = 'alphabetic';
    // Label every band if they fit, else every second, third…
    const texts = frequencies.map(frequencyLabel);
    if (mirrored) texts.reverse();
    const widest = Math.max(...texts.map(t => ctx.measureText(t).width));
    const every = Math.ceil((widest + 3 * dpr) / layout.bandStep);
    for (let i = 0; i <= last; i += every) ctx.fillText(texts[i], centre(i), height - 5 * dpr);
  });
}

function fillSegment(ctx: CanvasRenderingContext2D, layout: AnalyzerLayout, x: number, y: number): void {
  const { count, width, step } = layout.pixels;
  for (let p = 0; p < count; p++) ctx.fillRect(x + p * step, y, width, layout.ledHeight);
}

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  return canvas.getContext('2d')!;
}
