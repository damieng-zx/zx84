/**
 * GTIA palettes, after the analogue video model in the Altirra Hardware
 * Reference Manual (section 6.3, appendix D): evenly delayed hues from the
 * colour burst on NTSC, the PAL GTIA's per-line delays, and the measured luma
 * and saturation of each model.
 */

import { describe, it, expect } from 'vitest';
import {
  atariPaletteOptions, buildAtariPalette, resolveAtariPalette,
} from '@/machines/atari/palette.ts';

const rgb = (c: number) => [c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff];
const grey = (p: Uint32Array, l: number) => p[l] & 0xff;
/** Chroma strength of a colour: the spread between its channels. */
const spread = (c: number) => Math.max(...rgb(c)) - Math.min(...rgb(c));

describe('atari palette options', () => {
  it('offers NTSC a TV palette and a 1702 tint, PAL its two, and both XFormer\'s', () => {
    expect(atariPaletteOptions(false).map(o => o.value)).toEqual(['tv', 'monitor', 'xformer']);
    expect(atariPaletteOptions(true).map(o => o.value)).toEqual(['tv', 'uncorrected', 'xformer']);
  });

  it('falls back to the region default for a palette the region lacks', () => {
    // A PAL set has no tint control to centre like a 1702's.
    expect(resolveAtariPalette(true, 'monitor')).toBe('tv');
    expect(resolveAtariPalette(false, 'monitor')).toBe('monitor');
    expect(resolveAtariPalette(false, 'nonsense')).toBe('tv');
    // Ids of maps that no longer exist.
    expect(resolveAtariPalette(false, 'nominal')).toBe('tv');
    expect(resolveAtariPalette(false, 'uncorrected')).toBe('tv');
  });
});

describe('XFormer palette', () => {
  it('has the colours of Atari800\'s act/XFormer.act, in either region', () => {
    for (const pal of [false, true]) {
      const p = buildAtariPalette(pal, 'xformer');
      // Read from the file at byte 3 x the GTIA value: greys, the OS blue, the last hue.
      expect(p.length).toBe(256);
      expect(rgb(p[0x00])).toEqual([0, 0, 0]);
      expect(rgb(p[0x0f])).toEqual([0xfc, 0xfc, 0xfc]);
      expect(rgb(p[0x94])).toEqual([0x20, 0x50, 0x98]);
      expect(rgb(p[0xff])).toEqual([0xec, 0xd8, 0xa0]);
    }
  });
});

describe('atari NTSC palette', () => {
  /** Expect a colour within rounding of figures worked out by hand. */
  const near = (c: number, want: readonly number[]) => {
    rgb(c).forEach((channel, i) => expect(Math.abs(channel - want[i]), `${rgb(c)} against ${want}`).toBeLessThanOrEqual(1));
  };
  // On an 800, luma 8 is (1.056 - 0.640) / (1.440 - 0.640) = 0.52 and the
  // chroma vector is 0.35 long. The published SMPTE-C to sRGB matrix is
  // .9395 .0502 .0103 / .0178 .9658 .0164 / -.0016 -.0044 1.0060.
  const of800 = buildAtariPalette(false, 'tv', '800');

  it('puts hue 1 at the colour burst, on -U', () => {
    // U -0.35, V 0: RGB (0.52, 0.658, 0) in the signal.
    near(of800[0x18], [135, 168, 0]);
  });

  it('puts hue 8 opposite hue 1, halfway round the circle', () => {
    // U +0.35, V 0: RGB (0.52, 0.382, 1.231) in the signal.
    near(of800[0x88], [136, 107, 255]);
  });

  it('brings hue 15 round to hue 1, as the service manual sets the colour pot', () => {
    for (const value of ['tv', 'monitor'] as const) {   // XFormer's is a fixed table
      const p = buildAtariPalette(false, value);
      for (let l = 0; l < 16; l++) near(p[0xf0 | l], rgb(p[0x10 | l]));
    }
  });

  it('runs from gold through red, purple, blue and green', () => {
    const p = buildAtariPalette(false, 'tv');
    const strongest = (hue: number) => {
      const c = rgb(p[(hue << 4) | 8]);
      return 'RGB'[c.indexOf(Math.max(...c))];
    };
    expect([3, 4, 5].map(strongest).join('')).toBe('RRR');
    // Hue 11 is the cyan between the two, blue and green within 1% of each other.
    expect([6, 7, 8, 9, 10].map(strongest).join('')).toBe('BBBBB');
    expect([12, 13, 14].map(strongest).join('')).toBe('GGG');
  });

  it('gives neutral greys from black to white on every model', () => {
    for (const board of ['400', '800', 'xl'] as const) {
      const p = buildAtariPalette(false, 'tv', board);
      for (let l = 0; l < 16; l++) expect(spread(p[l])).toBe(0);
      expect(rgb(p[0])).toEqual([0, 0, 0]);
      expect(rgb(p[15])).toEqual([255, 255, 255]);
    }
  });

  it('saturates most on the 800, then the 400, then the XL', () => {
    const at = (board: '400' | '800' | 'xl') => spread(buildAtariPalette(false, 'tv', board)[0x48]);
    expect(at('800')).toBeGreaterThan(at('400'));
    expect(at('400')).toBeGreaterThan(at('xl'));
  });

  it('turns hue 1 redder under a 1702 monitor\'s tint', () => {
    const [tr, tg] = rgb(buildAtariPalette(false, 'tv')[0x18]);
    const [mr, mg] = rgb(buildAtariPalette(false, 'monitor')[0x18]);
    expect(mr / mg).toBeGreaterThan(tr / tg);
  });

  it('leaves the greys alone under the 1702 tint', () => {
    const t = buildAtariPalette(false, 'tv');
    const m = buildAtariPalette(false, 'monitor');
    for (let l = 0; l < 16; l++) expect(m[l]).toBe(t[l]);
  });

  it('makes the greys rise every step', () => {
    const p = buildAtariPalette(false, 'tv');
    for (let l = 1; l < 16; l++) expect(grey(p, l)).toBeGreaterThan(grey(p, l - 1));
  });

  it('keeps the OS background $94 blue in every palette', () => {
    for (const { value } of atariPaletteOptions(false)) {
      const [r, g, b] = rgb(buildAtariPalette(false, value)[0x94]);
      expect(b).toBeGreaterThan(r);
      expect(b).toBeGreaterThan(g);
    }
  });
});

describe('atari PAL palette', () => {
  it('makes hue 13 the stable -U reference that hue 1 is on NTSC', () => {
    // At the nominal step both lines of hue 13 decode to 180 degrees.
    expect(rgb(buildAtariPalette(true, 'uncorrected')[0xd8])).toEqual([136, 160, 12]);
  });

  it('always shows hue 15 as hue 1', () => {
    const p = buildAtariPalette(true, 'tv');
    for (let l = 0; l < 16; l++) expect(p[0xf0 | l]).toBe(p[0x10 | l]);
  });

  it('saturates most on the 800, then the 400, then the XL', () => {
    const at = (board: '400' | '800' | 'xl') => spread(buildAtariPalette(true, 'uncorrected', board)[0x88]);
    expect(at('800')).toBeGreaterThan(at('400'));
    expect(at('400')).toBeGreaterThan(at('xl'));
  });

  it('crowds luma 7 and 8 together, as the luma DAC does', () => {
    const p = buildAtariPalette(true, 'tv', 'xl');
    expect(grey(p, 8) - grey(p, 7)).toBeLessThan(grey(p, 7) - grey(p, 6));
  });
});
