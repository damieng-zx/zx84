import { describe, expect, it } from 'vitest';
import { packColors, Recolor } from '@/display/recolor.ts';

const RGB8 = [0x000000, 0xFF0000, 0x00FF00, 0xFFFF00, 0x0000FF, 0xFF00FF, 0x00FFFF, 0xFFFFFF];
/** The Spectrum's sixteen, and the SU palette drawn for it. */
const ZX = [
  0x000000, 0x0000CD, 0xCD0000, 0xCD00CD, 0x00CD00, 0x00CDCD, 0xCDCD00, 0xCDCDCD,
  0x000000, 0x0000FF, 0xFF0000, 0xFF00FF, 0x00FF00, 0x00FFFF, 0xFFFF00, 0xFFFFFF,
];
const SU = [
  0x1D141C, 0x2F4A7B, 0x923417, 0x682444, 0x1F733F, 0x447894, 0xC2A645, 0x9A8F7D,
  0x1D141C, 0x415684, 0xB85042, 0x9E3A59, 0x4B7E57, 0x759DC4, 0xE2BF76, 0xCCCFD3,
];
const one = (rgb: number) => packColors([rgb])[0];

describe('Recolor', () => {
  it('packs colours as opaque ABGR', () => {
    expect(one(0x123456)).toBe(0xFF563412);
  });

  it('replaces colours one for one when the palette is in the machine\'s order', () => {
    const r = new Recolor(packColors(SU), packColors(ZX));
    expect(r.inOrder).toBe(true);
    ZX.forEach((c, i) => expect(r.color(one(c))).toBe(one(SU[i])));
  });

  it('goes by closeness when the same colours come in another order', () => {
    const r = new Recolor(packColors(ZX.slice().sort((a, b) => a - b)), packColors(ZX));
    expect(r.inOrder).toBe(false);
    for (const c of ZX) expect(r.color(one(c))).toBe(one(c));
  });

  it('keeps a deliberate negative as it is', () => {
    const r = new Recolor(packColors(ZX.map(c => 0xFFFFFF - c)), packColors(ZX));
    expect(r.color(one(0x000000))).toBe(one(0xFFFFFF));
    expect(r.color(one(0xFFFFFF))).toBe(one(0x000000));
  });

  it('ignores padding up to 256 colours', () => {
    const r = new Recolor(packColors([...SU, ...new Array(240).fill(0)]), packColors(ZX));
    expect(r.inOrder).toBe(true);
    expect(r.color(one(0xCD0000))).toBe(one(0x923417));
  });

  it('never turns two of the machine\'s colours into one while there are enough to go round', () => {
    // Two near-blacks: both are the closest to black and to blue.
    const palette = [0x000000, 0x000010, 0x200000, 0x300000, 0x400000, 0x500000, 0x600000, 0x700000, 0x800000];
    const r = new Recolor(packColors(palette), packColors(RGB8));
    expect(new Set(RGB8.map(c => r.color(one(c)))).size).toBe(8);
  });

  it('takes every variant of a colour, and skips one that is never drawn', () => {
    const r = new Recolor(packColors([0x111111, 0x222222, 0x333333]), [[], [one(0x0000FF), one(0x0000F0)], one(0xFFFFFF)]);
    expect(r.color(one(0x0000FF))).toBe(one(0x222222));
    expect(r.color(one(0x0000F0))).toBe(one(0x222222));
    expect(r.color(one(0xFFFFFF))).toBe(one(0x333333));
  });

  it('gives a colour the hardware list lacks the closest in the palette', () => {
    const r = new Recolor(packColors([0x000000, 0x00AA00, 0xFFFFFF]));
    expect(r.color(one(0x10C010))).toBe(one(0x00AA00));
  });

  it('recolours a frame into a buffer of its own', () => {
    const r = new Recolor(packColors(SU), packColors(ZX));
    const frame = new Uint8Array(packColors([0xFF0000, 0xFF0000, 0x000000, 0xFFFFFF]).buffer);
    const before = frame.slice();
    expect([...new Uint32Array(r.apply(frame).buffer)]).toEqual([0xB85042, 0xB85042, 0x1D141C, 0xCCCFD3].map(one));
    expect(frame).toEqual(before);
  });

  it('shows a pixel not drawn yet as black, wherever it comes', () => {
    const r = new Recolor(packColors(SU), packColors(ZX));
    const frame = new Uint8Array(Uint32Array.of(0, one(0xFFFFFF), 0).buffer);
    expect([...new Uint32Array(r.apply(frame).buffer)]).toEqual([0x1D141C, 0xCCCFD3, 0x1D141C].map(one));
  });

  it('recolours the colours in the TEXT overlay\'s HTML, and nothing else', () => {
    const r = new Recolor(packColors(SU), packColors(ZX));
    expect(r.html('<span style="color:#ff0000;background:#000">#ff0000</span>'))
      .toBe('<span style="color:#b85042;background:#1d141c">#ff0000</span>');
  });
});
