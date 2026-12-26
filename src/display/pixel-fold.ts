/**
 * How many dots of a frame buffer make one of the machine's pixels.
 *
 * Some machines draw every pixel as two or four dots across, as their finest
 * mode has that many more, and the BBC draws each line twice. Upscalers work
 * from the shape of a pixel's neighbours, so they have to be shown the pixels.
 */

export interface PixelFold { readonly x: number; readonly y: number }

/** The displayed part of a buffer `width` dots across. */
export interface PixelArea {
  readonly width: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

const NONE: PixelFold = { x: 1, y: 1 };

/**
 * The fold for this picture. `aspect` is a dot's width over its height, and
 * `linesEach` the number of buffer lines drawn for one of the machine's.
 *
 * It is judged on the whole picture, so it goes by the finest thing in it.
 * Square dots are left alone: there, a picture made of pairs is a machine's
 * coarse mode, and would change as soon as something finer was drawn on it.
 */
export function pixelFold(rgba: Uint8Array, area: PixelArea, aspect: number, linesEach: number): PixelFold {
  const px = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length >> 2);
  const { width, x: left, y: top, w, h } = area;
  const fits = (n: number) => aspect < 0.95 && aspect * n <= 2.01 && left % n === 0 && w % n === 0;

  let x = fits(4) ? 4 : fits(2) ? 2 : 1;
  for (let row = top; row < top + h && x > 1; row++) {
    const end = row * width + left + w;
    for (let i = row * width + left; i < end && x > 1; i += 2) {
      if (px[i] !== px[i + 1]) x = 1;
      else if (x === 4 && (i - left - row * width) % 4 === 0 && px[i] !== px[i + 2]) x = fits(2) ? 2 : 1;
    }
  }

  let y = linesEach === 2 && top % 2 === 0 && h % 2 === 0 ? 2 : 1;
  for (let row = top; row < top + h && y > 1; row += 2) {
    const start = row * width + left;
    for (let i = start; i < start + w; i++) {
      if (px[i] !== px[i + width]) { y = 1; break; }
    }
  }
  return x === 1 && y === 1 ? NONE : { x, y };
}
