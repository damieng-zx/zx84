/**
 * Frame blend: show each frame blended with the one before it.
 *
 * Software on many machines flips between two pictures every frame to show
 * more than the hardware can at once: the Spectrum's GigaScreen (the 128K's
 * normal and shadow screens, two attribute colours in a cell reading as a
 * third), C64 interlace pictures, the Atari's flicker modes, sprites
 * multiplexed across frames. At 50 or 60 Hz a CRT and the eye average the
 * pair. An emulator that shows frames one at a time can't do that on a
 * monitor running at another rate (frames are dropped or doubled, so the
 * picture flickers or beats), so this does the averaging itself.
 *
 * The average is of light, not of the RGB numbers: the palette values are
 * gamma-encoded (sRGB), and the eye integrates the light the tube emits, so
 * each channel is decoded to linear light, averaged and encoded again. Black
 * and bright white mixed by numbers come out as 50% grey (#808080), which is
 * too dark; mixed as light they come out as #BCBCBC, which is what the eye
 * sees on a CRT flicking between the two.
 *
 * Fed one finished frame at a time, it keeps a copy of the frame before and
 * writes the blend into its own buffer, leaving the machine's buffer alone so
 * the renderer and the debug tools still see the true frame.
 */

/** Linear light, 0..65535, for each 8-bit sRGB channel value. */
const TO_LINEAR = new Uint16Array(256);
/** The 8-bit sRGB value for each linear-light level 0..65535. */
const FROM_LINEAR = new Uint8Array(65536);

for (let v = 0; v < 256; v++) {
  const c = v / 255;
  const lin = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  TO_LINEAR[v] = Math.round(lin * 65535);
}
for (let l = 0; l < 65536; l++) {
  const lin = l / 65535;
  const c = lin <= 0.0031308 ? lin * 12.92 : 1.055 * lin ** (1 / 2.4) - 0.055;
  FROM_LINEAR[l] = Math.round(Math.min(1, Math.max(0, c)) * 255);
}

/** The light-average of two 8-bit sRGB channel values. */
export function mixChannel(a: number, b: number): number {
  return FROM_LINEAR[(TO_LINEAR[a] + TO_LINEAR[b]) >> 1];
}

/** The light-average of two RGBA pictures of the same size, as a new picture
 *  (alpha opaque). */
export function blendFrames(a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length);
  for (let o = 0; o < a.length; o += 4) {
    out[o] = FROM_LINEAR[(TO_LINEAR[a[o]] + TO_LINEAR[b[o]]) >> 1];
    out[o + 1] = FROM_LINEAR[(TO_LINEAR[a[o + 1]] + TO_LINEAR[b[o + 1]]) >> 1];
    out[o + 2] = FROM_LINEAR[(TO_LINEAR[a[o + 2]] + TO_LINEAR[b[o + 2]]) >> 1];
    out[o + 3] = 255;
  }
  return out;
}

export class FrameBlender {
  /** The frame before the last one pushed (RGBA). */
  private prev: Uint8Array | null = null;
  private prev32: Uint32Array | null = null;
  /** The blend of the last two frames pushed — the picture to show. */
  private out: Uint8Array | null = null;
  private out32: Uint32Array | null = null;

  /** Forget the frames held: the next frame pushed is shown as it is. */
  reset(): void {
    this.prev = this.prev32 = this.out = this.out32 = null;
  }

  /** Fold a finished frame in: the output becomes it blended with the frame
   *  pushed before it. The first frame, or the first of a new size (a border
   *  or resolution change: a different layout), has nothing to blend with and
   *  is shown as it is. */
  push(frame: Uint8Array): void {
    if (!this.prev || this.prev.length !== frame.length) {
      this.prev = frame.slice();
      this.prev32 = new Uint32Array(this.prev.buffer);
      this.out = frame.slice();
      this.out32 = new Uint32Array(this.out.buffer);
      return;
    }
    const prev = this.prev, prev32 = this.prev32!, out = this.out!, out32 = this.out32!;
    const cur32 = new Uint32Array(frame.buffer, frame.byteOffset, frame.length >> 2);
    for (let i = 0, n = cur32.length; i < n; i++) {
      const c = cur32[i];
      const p = prev32[i];
      if (c === p) {
        out32[i] = c;
      } else {
        const o = i << 2;
        out[o] = FROM_LINEAR[(TO_LINEAR[frame[o]] + TO_LINEAR[prev[o]]) >> 1];
        out[o + 1] = FROM_LINEAR[(TO_LINEAR[frame[o + 1]] + TO_LINEAR[prev[o + 1]]) >> 1];
        out[o + 2] = FROM_LINEAR[(TO_LINEAR[frame[o + 2]] + TO_LINEAR[prev[o + 2]]) >> 1];
        out[o + 3] = 255;
      }
      prev32[i] = c;
    }
  }

  /** The blended picture for a frame buffer of this size, or null when the
   *  blend held is for another size (or there is none yet) — the caller then
   *  shows the frame itself. */
  outputFor(frame: Uint8Array): Uint8Array | null {
    return this.out && this.out.length === frame.length ? this.out : null;
  }
}
