/**
 * Show a machine's picture in someone else's colours.
 *
 * Works on the finished frame, so any machine can be recoloured without its
 * video code knowing. How each colour is replaced depends on the two palettes:
 *
 * - As many colours in both, and the palette in the hardware's own order: one
 *   for one. Shared palettes are often in an order of the artist's own, which
 *   would scramble the picture, so the order is checked (see `sameOrder`).
 * - Otherwise each colour becomes the closest in the palette. A machine with
 *   no more colours than the palette gets a different one for each, so that no
 *   two that were distinct (ink and paper, say) turn out the same.
 *
 * Colours the hardware list does not hold (composite artefacts, or the
 * programmable palettes of the CPC Plus and ULAplus) take the closest.
 *
 * Pixels and packed colours are ABGR words, as in the frame buffers.
 */

/** 0xRRGGBB values as opaque ABGR words. */
export const packColors = (rgb: ArrayLike<number>): Uint32Array =>
  Uint32Array.from(rgb, c => (0xFF000000 | ((c & 0xFF) << 16) | (c & 0xFF00) | ((c >> 16) & 0xFF)) >>> 0);

/** A machine's colours: see `Machine.hardwareColors`. */
export type HardwareColors = ArrayLike<number | readonly number[]>;

type Lab = readonly [number, number, number];

/** Oklab, in which distance is close to how different two colours look. */
function lab(abgr: number): Lab {
  const lin = (v: number) => (v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
  const r = lin(abgr & 0xFF), g = lin((abgr >> 8) & 0xFF), b = lin((abgr >> 16) & 0xFF);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}

const distance = (a: Lab, b: Lab): number => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

/** Up to here a palette is taken to be in order: there is too little to tell by. */
const TOO_FEW_TO_TELL = 8;
/**
 * How many standard deviations from the average order counts as the right one.
 * Found from the 54 Spectrum palettes at github.com/r-lyeh/4bit-palettes: in
 * their own order they score -3.7 or beyond; shuffled, or sorted by hue or
 * lightness, almost none reach -3.6. A deliberate negative scores +2.9.
 */
const IN_ORDER = -3.6;
const INVERTED = 2.7;

/**
 * Whether a palette numbers its colours as the hardware does: that is, whether
 * it lies much closer, colour by colour, than the same colours in any old
 * order. The average and spread over every order have a closed form.
 */
function sameOrder(hardware: readonly number[], palette: readonly number[]): boolean {
  const n = hardware.length;
  if (n <= TOO_FEW_TO_TELL) return true;
  const to = palette.map(lab);
  const d = hardware.map((c) => { const l = lab(c); return to.map(t => Math.sqrt(distance(l, t))); });
  const row = d.map(r => r.reduce((a, b) => a + b) / n);
  const col = d.map((_, j) => d.reduce((a, r) => a + r[j], 0) / n);
  const mean = row.reduce((a, b) => a + b) / n;
  let spread = 0, actual = 0;
  for (let i = 0; i < n; i++) {
    actual += d[i][i];
    for (let j = 0; j < n; j++) spread += (d[i][j] - row[i] - col[j] + mean) ** 2;
  }
  const score = (actual - n * mean) / Math.sqrt(spread / (n - 1));
  return score <= IN_ORDER || score >= INVERTED;
}

const CACHE_BITS = 12;

export class Recolor {
  /** Whether the machine's colours were replaced one for one. */
  readonly inOrder: boolean;
  private readonly known = new Map<number, number>();
  private readonly palette: { readonly color: number; readonly lab: Lab }[];
  /** The last colours looked up, by a hash of the colour: most frames never
   *  get as far as the map. */
  private readonly cacheKey = new Uint32Array(1 << CACHE_BITS);
  private readonly cacheColor = new Uint32Array(1 << CACHE_BITS);
  private out = new Uint8Array(0);
  private out32 = new Uint32Array(0);

  /**
   * @param palette  the colours to show, packed
   * @param hardware the machine's own colours, packed, in the order its
   *   software numbers them. Leave it out for a programmable palette.
   */
  constructor(palette: Uint32Array, hardware: HardwareColors = []) {
    this.palette = [...new Set(palette)].map(color => ({ color, lab: lab(color) }));
    const own = Array.from(hardware, c => (typeof c === 'number' ? [c] : c).map(v => v >>> 0).filter(v => v !== 0));
    // Some editors fill a palette up to 256 with one colour.
    const spare = palette.subarray(own.length);
    const pairs = own.flatMap((shown, i) => (shown.length > 0 ? [[shown[0], palette[i]]] : []));
    this.inOrder = own.length > 0 && palette.length >= own.length && spare.every(c => c === spare[0])
      && sameOrder(pairs.map(p => p[0]), pairs.map(p => p[1]));
    if (this.inOrder) {
      // The first of any repeats: the picture cannot tell them apart.
      own.forEach((shown, i) => {
        for (const c of shown) if (!this.known.has(c)) this.known.set(c, palette[i]);
      });
    } else {
      const distinct = [...new Set(own.flat())];
      if (distinct.length <= this.palette.length) this.assign(distinct);
    }
    // An empty slot looks like one holding colour 0, an undrawn pixel.
    this.cacheColor[0] = this.color(0);
  }

  /** Give each colour one of its own, the closest pairs first. */
  private assign(colors: readonly number[]): void {
    const pairs = colors.flatMap((from) => {
      const l = lab(from);
      return this.palette.map(p => ({ from, to: p.color, d: distance(l, p.lab) }));
    }).sort((a, b) => a.d - b.d);
    const taken = new Set<number>();
    for (const { from, to } of pairs) {
      if (this.known.has(from) || taken.has(to)) continue;
      this.known.set(from, to);
      taken.add(to);
    }
  }

  /** What an ABGR colour is shown as. */
  color(abgr: number): number {
    const c = (abgr | 0xFF000000) >>> 0;
    let to = this.known.get(c);
    if (to === undefined) {
      const l = lab(c);
      let best = Infinity;
      to = c;
      for (const p of this.palette) {
        const d = distance(l, p.lab);
        if (d < best) { best = d; to = p.color; }
      }
      this.known.set(c, to);
    }
    return to;
  }

  /** A frame recoloured, in a buffer that the next call reuses. */
  apply(pixels: Uint8Array): Uint8Array {
    if (this.out.length !== pixels.length) {
      this.out = new Uint8Array(pixels.length);
      this.out32 = new Uint32Array(this.out.buffer);
    }
    const src = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.length >> 2);
    const { out32, cacheKey, cacheColor } = this;
    let last = 0, lastTo = this.color(0);
    for (let i = 0, n = src.length; i < n; i++) {
      const c = src[i];
      if (c !== last) {
        const h = Math.imul(c, 0x9E3779B1) >>> (32 - CACHE_BITS);
        if (cacheKey[h] !== c) { cacheKey[h] = c; cacheColor[h] = this.color(c); }
        last = c;
        lastTo = cacheColor[h];
      }
      out32[i] = lastTo;
    }
    return this.out;
  }

  /** HTML with every #rrggbb and #rgb colour in it recoloured (the TEXT overlay). */
  html(html: string): string {
    return html.replace(/(color|background):#([0-9a-f]{6}|[0-9a-f]{3})\b/gi, (_, prop: string, hex: string) => {
      const full = hex.length === 3 ? hex.replace(/./g, '$&$&') : hex;
      const to = this.color(packColors([parseInt(full, 16)])[0]);
      const rgb = ((to & 0xFF) << 16) | (to & 0xFF00) | ((to >> 16) & 0xFF);
      return `${prop}:#${rgb.toString(16).padStart(6, '0')}`;
    });
  }
}
