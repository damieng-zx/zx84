/**
 * One frame of a vector screen: the beam's path as straight segments.
 *
 * The machine-blind seam between a vector machine's analogue board and
 * whatever draws it (the CPU raster, and later the GPU vector renderer). Pure
 * data, headless-safe.
 *
 * Coordinates are normalised screen units: x runs -1..1 across the width, y
 * uses the same scale (so a portrait screen's y range is wider than ±1), up
 * is +y. Each segment is VECTOR_SEGMENT_FLOATS floats:
 *
 *   x0, y0, x1, y1   the beam's start and end
 *   intensity        0..1
 *   tStart, tEnd     CPU cycles from the frame's start; tEnd - tStart is the
 *                    dwell, so a zero-length segment with a long dwell is a dot
 *
 * The producer owns and reuses the buffer: nothing is allocated per frame.
 */

export const VECTOR_SEGMENT_FLOATS = 7;

export interface VectorFrame {
  /** Packed segments, VECTOR_SEGMENT_FLOATS floats each. */
  readonly segments: Float32Array;
  /** Segments in use. */
  count: number;
  /** Segments the frame drew but `segments` had no room for. */
  dropped: number;
  /** Cycles the frame spans. */
  frameCycles: number;
  /** The cycle clock, for turning dwell and frame length into time. */
  readonly cyclesPerSecond: number;
}

export function createVectorFrame(capacity: number, frameCycles: number, cyclesPerSecond: number): VectorFrame {
  return {
    segments: new Float32Array(capacity * VECTOR_SEGMENT_FLOATS),
    count: 0,
    dropped: 0,
    frameCycles,
    cyclesPerSecond,
  };
}

/** Append one segment; counts it as dropped when the buffer is full. */
export function pushSegment(
  frame: VectorFrame,
  x0: number, y0: number, x1: number, y1: number,
  intensity: number, tStart: number, tEnd: number,
): void {
  const o = frame.count * VECTOR_SEGMENT_FLOATS;
  if (o + VECTOR_SEGMENT_FLOATS > frame.segments.length) { frame.dropped++; return; }
  const s = frame.segments;
  s[o] = x0; s[o + 1] = y0; s[o + 2] = x1; s[o + 3] = y1;
  s[o + 4] = intensity; s[o + 5] = tStart; s[o + 6] = tEnd;
  frame.count++;
}
