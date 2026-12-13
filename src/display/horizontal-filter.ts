/**
 * A compositor using bilinear filtering sees at most two adjacent columns.
 * At narrower pixel aspects (e.g. VBXE's 0.4), reduce to the physical
 * display width explicitly so no source column can fall between samples.
 */
export function backingWidth(width: number, aspect: number): number {
  if (aspect >= 0.5) return width;
  // The WebGL filter covers a two-to-three texel footprint with two
  // linear reads. Keep the existing CSS path for other ratios.
  const target = Math.round(width * aspect);
  return 2 * target <= width && width <= 3 * target ? target : width;
}

/** Horizontal box filter for the Canvas fallback. Count overlaps in integer
 * units: one input column spans dstWidth units, one output spans srcWidth.
 * Filter the cropped rows only, leaving vertical replication to drawImage. */
export function resampleRows(
  src: Uint8ClampedArray, stride: number, x: number, y: number, srcWidth: number, rows: number,
  dst: Uint8ClampedArray, dstWidth: number,
): void {
  let out = 0;
  for (let row = 0; row < rows; row++) {
    let at = ((row + y) * stride + x) * 4;
    let left = dstWidth;
    for (let col = 0; col < dstWidth; col++) {
      let need = srcWidth;
      let r = 0, g = 0, b = 0;
      while (need > 0) {
        const weight = Math.min(left, need);
        r += src[at] * weight;
        g += src[at + 1] * weight;
        b += src[at + 2] * weight;
        need -= weight;
        left -= weight;
        if (left === 0) {
          at += 4;
          left = dstWidth;
        }
      }
      dst[out++] = r / srcWidth;
      dst[out++] = g / srcWidth;
      dst[out++] = b / srcWidth;
      dst[out++] = 255;
    }
  }
}
