/**
 * The CPU raster for the vector screen (plan §4.2, §5.4): a known segment
 * lights the right pixels; energy is intensity × dwell, so a dot of dwell N
 * is N times a dot of dwell 1 and a slow line is brighter than a fast one of
 * the same length; decay after k frames is exp(-k·Δt/τ).
 */

import { describe, expect, it } from 'vitest';
import { VectorRaster } from '@/machines/vectrex/raster.ts';
import { createVectorFrame, pushSegment } from '@/display/vector-frame.ts';

const W = 640;
const H = 800;

function total(r: VectorRaster): number {
  let s = 0;
  for (const v of r.energy) s += v;
  return s;
}

function rowMax(r: VectorRaster, row: number, from: number, to: number): number {
  let m = 0;
  for (let x = from; x < to; x++) m = Math.max(m, r.energy[row * W + x]);
  return m;
}

describe('Vectrex CPU raster', () => {
  it('maps -1..1 across the width and +y up, with square pixels', () => {
    const r = new VectorRaster(W, H);
    expect(r.px(-1)).toBe(0);
    expect(r.px(1)).toBe(W);
    expect(r.py(0)).toBe(H / 2);
    // The same scale vertically: 1.25 units up is the top of an 800-high screen.
    expect(r.py(1.25)).toBe(0);
    expect(r.py(-1.25)).toBe(H);
  });

  it('lights a horizontal segment along its row and nowhere far from it', () => {
    const r = new VectorRaster(W, H);
    r.segment(100.5, 400.5, 500.5, 400.5, 400);
    expect(rowMax(r, 400, 110, 490)).toBeGreaterThan(0);
    // Beyond the beam's reach (2 px) the screen stays dark.
    expect(rowMax(r, 397, 0, W)).toBe(0);
    expect(rowMax(r, 404, 0, W)).toBe(0);
    expect(rowMax(r, 400, 0, 97)).toBe(0);
    expect(rowMax(r, 400, 504, W)).toBe(0);
  });

  it('deposits intensity × dwell in total, so a dot of dwell N is N times as bright', () => {
    const one = new VectorRaster(W, H);
    const many = new VectorRaster(W, H);
    const f1 = createVectorFrame(4, 30000, 1_500_000);
    const f9 = createVectorFrame(4, 30000, 1_500_000);
    pushSegment(f1, 0.1, 0.1, 0.1, 0.1, 0.5, 0, 1);
    pushSegment(f9, 0.1, 0.1, 0.1, 0.1, 0.5, 0, 9);
    one.deposit(f1);
    many.deposit(f9);
    expect(total(one)).toBeCloseTo(0.5, 4);
    expect(total(many)).toBeCloseTo(9 * total(one), 4);
  });

  it('draws a slow line brighter than a fast line of the same length', () => {
    const r = new VectorRaster(W, H);
    r.segment(100.5, 200.5, 300.5, 200.5, 100); // fast: 100 cycles
    r.segment(100.5, 600.5, 300.5, 600.5, 400); // slow: 400 cycles
    expect(rowMax(r, 600, 150, 250) / rowMax(r, 200, 150, 250)).toBeCloseTo(4, 3);
  });

  it('decays by exp(-k·Δt/τ) after k frames', () => {
    const r = new VectorRaster(W, H);
    r.segment(320.5, 400.5, 320.5, 400.5, 1);
    const before = r.energy[400 * W + 320];
    const dt = 0.02;
    for (let k = 0; k < 3; k++) r.decay(dt);
    expect(r.energy[400 * W + 320]).toBeCloseTo(before * Math.exp(-3 * dt / r.tuning.persistence), 8);
  });

  it('tone maps no energy to opaque black and saturates toward the tint', () => {
    const r = new VectorRaster(4, 4, { persistence: 0.01, gain: 8, beamSigma: 0.7, tint: [200, 100, 50] });
    r.energy[0] = 100;
    const out = new Uint8Array(4 * 4 * 4);
    r.toRgba(out);
    expect([...out.subarray(0, 4)]).toEqual([200, 100, 50, 255]);
    expect([...out.subarray(4, 8)]).toEqual([0, 0, 0, 255]);
  });

  it('skips segments with no dwell', () => {
    const r = new VectorRaster(W, H);
    const f = createVectorFrame(2, 30000, 1_500_000);
    pushSegment(f, 0, 0, 0.5, 0, 1, 10, 10);
    r.deposit(f);
    expect(total(r)).toBe(0);
  });
});
