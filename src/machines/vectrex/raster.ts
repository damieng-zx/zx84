/**
 * The CPU raster for the vector screen (plan §4.2): splats a frame's beam
 * segments into a float energy buffer, decays it at the phosphor's rate, and
 * tone maps it to RGBA.
 *
 * Used wherever there is no GPU vector renderer: headless MCP screenshots,
 * the machine-image tools, tests, and the Canvas fallback. It is simpler than
 * the GPU path: no bloom, and a whole frame decays together instead of each
 * segment by its own age (so the picture shows what the eye integrates over
 * a frame, not the instant the frame ends).
 *
 * Energy: a segment deposits intensity × dwell (cycles), spread evenly along
 * its length, so a slow line is brighter than a fast one of the same length
 * and a dot (no length, long dwell) is a bright blob. The beam's cross
 * section is a Gaussian of `beamSigma` pixels.
 */

import { VECTOR_SEGMENT_FLOATS, type VectorFrame } from '@/display/vector-frame.ts';

export interface RasterTuning {
  /** Phosphor persistence time constant, seconds. */
  persistence: number;
  /** Tone-map gain: brightness = 1 - exp(-gain × energy). */
  gain: number;
  /** Beam cross-section, pixels (Gaussian sigma). */
  beamSigma: number;
  /** Phosphor colour at full brightness. */
  tint: [number, number, number];
}

export const DEFAULT_RASTER_TUNING: RasterTuning = {
  persistence: 0.014,
  gain: 8,
  beamSigma: 0.7,
  tint: [255, 255, 255],
};

/** Kernel reach in pixels each side of a splat's centre pixel. */
const REACH = 2;
const SIDE = REACH * 2 + 1;

export class VectorRaster {
  readonly width: number;
  readonly height: number;
  readonly energy: Float32Array;
  tuning: RasterTuning;
  /** Pixels per normalised unit (x -1..1 spans the width). */
  private readonly scale: number;
  private readonly wx = new Float32Array(SIDE);
  private readonly wy = new Float32Array(SIDE);

  constructor(width: number, height: number, tuning: RasterTuning = DEFAULT_RASTER_TUNING) {
    this.width = width;
    this.height = height;
    this.energy = new Float32Array(width * height);
    this.tuning = { ...tuning };
    this.scale = width / 2;
  }

  clear(): void { this.energy.fill(0); }

  /** Fade the picture by the phosphor's decay over `seconds`. */
  decay(seconds: number): void {
    const f = Math.exp(-seconds / this.tuning.persistence);
    const e = this.energy;
    for (let i = 0; i < e.length; i++) e[i] *= f;
  }

  /** Normalised x (-1..1 across) to a pixel column centre. */
  px(x: number): number { return (x + 1) * this.scale; }
  /** Normalised y (+up, same scale as x, 0 at the centre) to a pixel row. */
  py(y: number): number { return this.height / 2 - y * this.scale; }

  /** Splat every segment of `frame`. */
  deposit(frame: VectorFrame): void {
    const s = frame.segments;
    for (let n = 0; n < frame.count; n++) {
      const o = n * VECTOR_SEGMENT_FLOATS;
      const dwell = s[o + 6] - s[o + 5];
      if (dwell <= 0) continue;
      this.segment(this.px(s[o]), this.py(s[o + 1]), this.px(s[o + 2]), this.py(s[o + 3]), s[o + 4] * dwell);
    }
  }

  /** One segment in pixel coordinates carrying `energy` in total. */
  segment(x0: number, y0: number, x1: number, y1: number, energy: number): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.sqrt(dx * dx + dy * dy);
    // Steps at most half a pixel apart, each carrying an equal share.
    const steps = Math.max(1, Math.ceil(len * 2));
    const e = energy / steps;
    for (let k = 0; k < steps; k++) {
      const f = steps === 1 ? 0 : (k + 0.5) / steps;
      this.splat(x0 + dx * f, y0 + dy * f, e);
    }
  }

  /** Deposit `e` around (x, y) through the beam's Gaussian, normalised so the
   *  pixels it reaches receive `e` in total. The Gaussian is separable, so it
   *  is a row of weights times a column of weights. */
  private splat(x: number, y: number, e: number): void {
    const cx = Math.floor(x);
    const cy = Math.floor(y);
    if (cx < -REACH || cy < -REACH || cx >= this.width + REACH || cy >= this.height + REACH) return;
    const inv = 1 / (2 * this.tuning.beamSigma * this.tuning.beamSigma);
    const wx = this.wx;
    const wy = this.wy;
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < SIDE; i++) {
      const dx = cx - REACH + i + 0.5 - x;
      const dy = cy - REACH + i + 0.5 - y;
      sx += wx[i] = Math.exp(-dx * dx * inv);
      sy += wy[i] = Math.exp(-dy * dy * inv);
    }
    const k = e / (sx * sy);
    const buf = this.energy;
    for (let j = 0; j < SIDE; j++) {
      const py = cy - REACH + j;
      if (py < 0 || py >= this.height) continue;
      const row = py * this.width;
      const kj = wy[j] * k;
      for (let i = 0; i < SIDE; i++) {
        const px = cx - REACH + i;
        if (px < 0 || px >= this.width) continue;
        buf[row + px] += wx[i] * kj;
      }
    }
  }

  /** Tone map the energy into an RGBA buffer of the same size. */
  toRgba(out: Uint8Array): void {
    const { gain, tint } = this.tuning;
    const [r, g, b] = tint;
    const e = this.energy;
    for (let i = 0, o = 0; i < e.length; i++, o += 4) {
      const v = e[i];
      if (v <= 0) {
        out[o] = out[o + 1] = out[o + 2] = 0;
      } else {
        const l = 1 - Math.exp(-gain * v);
        out[o] = r * l;
        out[o + 1] = g * l;
        out[o + 2] = b * l;
      }
      out[o + 3] = 255;
    }
  }
}
