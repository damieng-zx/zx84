import { describe, it, expect } from 'vitest';
import { FrameBlender, mixChannel } from '@/machines/shared/frame-blend.ts';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { packColors, Recolor } from '@/display/recolor.ts';

/** A frame of `n` pixels all one RGB colour (alpha 255). */
function solid(n: number, r: number, g: number, b: number): Uint8Array {
  const f = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) f.set([r, g, b, 255], i * 4);
  return f;
}

// Expected values are the sRGB decode → average → encode worked out by hand
// from the IEC 61966-2-1 transfer functions (not from this code):
//   0 + 255 → 187.52 → 188     0 + 215 → 157.55 → 158
//   215 + 255 → 236.12 → 236   16 + 32 → 25.15 → 25
describe('mixChannel (light average of two sRGB values)', () => {
  it('black and full white make #BC, not the numeric midpoint #80', () => {
    expect(mixChannel(0, 255)).toBe(188);
  });

  it('black and the Spectrum non-bright level 0xD7 make 158', () => {
    expect(mixChannel(0, 0xD7)).toBe(158);
  });

  it('non-bright and bright levels make 236', () => {
    expect(mixChannel(0xD7, 0xFF)).toBe(236);
  });

  it('dark values on the linear segment of the curve', () => {
    expect(mixChannel(16, 32)).toBe(25);
  });

  it('is symmetric and leaves equal values alone', () => {
    expect(mixChannel(255, 0)).toBe(mixChannel(0, 255));
    for (const v of [0, 1, 127, 0xD7, 255]) expect(mixChannel(v, v)).toBe(v);
  });
});

describe('FrameBlender', () => {
  it('has no output before a frame is pushed', () => {
    const g = new FrameBlender();
    expect(g.outputFor(solid(4, 0, 0, 0))).toBeNull();
  });

  it('shows the first frame as it is (nothing to blend with)', () => {
    const g = new FrameBlender();
    const f = solid(4, 0xD7, 0, 0);
    g.push(f);
    expect(Array.from(g.outputFor(f)!)).toEqual(Array.from(f));
  });

  it('blends a frame with the one before it', () => {
    const g = new FrameBlender();
    const black = solid(4, 0, 0, 0);
    g.push(black);
    const white = solid(4, 255, 255, 255);
    g.push(white);
    expect(Array.from(g.outputFor(white)!.subarray(0, 4))).toEqual([188, 188, 188, 255]);
  });

  it('blends per channel: blue + red make a light magenta', () => {
    const g = new FrameBlender();
    g.push(solid(1, 0, 0, 0xD7));
    const red = solid(1, 0xD7, 0, 0);
    g.push(red);
    expect(Array.from(g.outputFor(red)!)).toEqual([158, 0, 158, 255]);
  });

  it('pairs each frame with the one just before it, not an older one', () => {
    const g = new FrameBlender();
    g.push(solid(1, 255, 255, 255));
    g.push(solid(1, 0, 0, 0));
    const last = solid(1, 0, 0, 0);
    g.push(last);
    // Black then black: the white two frames back is gone.
    expect(Array.from(g.outputFor(last)!)).toEqual([0, 0, 0, 255]);
  });

  it('keeps its own buffer: the frame pushed is not changed', () => {
    const g = new FrameBlender();
    g.push(solid(1, 0, 0, 0));
    const white = solid(1, 255, 255, 255);
    g.push(white);
    expect(Array.from(white)).toEqual([255, 255, 255, 255]);
  });

  it('starts afresh when the frame changes size', () => {
    const g = new FrameBlender();
    g.push(solid(4, 0, 0, 0));
    // A different size is a different layout (a border or resolution change):
    // shown as it is, not mixed with the old one.
    const white = solid(8, 255, 255, 255);
    g.push(white);
    expect(Array.from(g.outputFor(white)!.subarray(0, 4))).toEqual([255, 255, 255, 255]);
  });

  it('offers no blend for a buffer of another size', () => {
    const g = new FrameBlender();
    g.push(solid(4, 0, 0, 0));
    expect(g.outputFor(solid(8, 0, 0, 0))).toBeNull();
  });

  it('reset forgets the frame before', () => {
    const g = new FrameBlender();
    g.push(solid(1, 0, 0, 0));
    g.reset();
    const white = solid(1, 255, 255, 255);
    g.push(white);
    expect(Array.from(g.outputFor(white)!)).toEqual([255, 255, 255, 255]);
  });
});

// ── In a machine: a 128K flipping between its normal and shadow screens ──

describe('Frame blend on a 128K showing GigaScreen', () => {
  /** A 128K with screen 0 (bank 5) all blue paper and screen 1 (bank 7) all
   *  red paper, bitmaps clear, basic palette (blue = #0000CD, red = #CD0000). */
  function flipping(blend: boolean): Spectrum {
    const s = new Spectrum('zx128k', null);
    s.start = async () => {};   // headless: no AudioContext / rAF
    const settings: Record<string, unknown> = { 'color-map': 'basic' };
    s.applySettings({ get<T>(key: string, fallback: T): T { return (key in settings ? settings[key] : fallback) as T; } });
    s.setFrameBlend(blend);
    paint(s);
    return s;
  }

  function paint(s: Spectrum): void {
    const normal = s.memory.getRamBank(5);
    const shadow = s.memory.getRamBank(7);
    normal.fill(0, 0, 0x1800); normal.fill(0x08, 0x1800, 0x1B00);   // PAPER 1 (blue)
    shadow.fill(0, 0, 0x1800); shadow.fill(0x10, 0x1800, 0x1B00);   // PAPER 2 (red)
  }

  /** Offset of the middle of the 256x192 picture in the frame buffer. */
  function centreAt(s: Spectrum): number {
    const x = s.ula.borderLeft * s.ula.xScale + 128;
    const y = s.ula.borderTop + 96;
    return (y * s.ula.screenWidth + x) * 4;
  }

  /** The RGBA shown at the middle of the picture. */
  function shown(s: Spectrum): number[] {
    const i = centreAt(s);
    return Array.from(s.displayPixels().subarray(i, i + 4));
  }

  /** Run a frame showing the given screen (0 normal, 1 shadow). */
  function frameOf(s: Spectrum, screen: 0 | 1): void {
    s.cpu.portOutHandler!(0x7FFD, screen ? 0x08 : 0x00);
    s.tick();
  }

  it('shows the two screens averaged as light: blue + red = #960096', () => {
    const s = flipping(true);
    frameOf(s, 0);
    frameOf(s, 1);
    expect(shown(s)).toEqual([150, 0, 150, 255]);
    frameOf(s, 0);
    expect(shown(s)).toEqual([150, 0, 150, 255]);
  });

  it('off, shows only the screen of the last frame', () => {
    const s = flipping(false);
    frameOf(s, 0);
    frameOf(s, 1);
    expect(shown(s)).toEqual([0xCD, 0, 0, 255]);
  });

  it('leaves the ULA buffer as the true last frame', () => {
    const s = flipping(true);
    frameOf(s, 0);
    frameOf(s, 1);
    const i = centreAt(s);
    expect(Array.from(s.ula.pixels.subarray(i, i + 4))).toEqual([0xCD, 0, 0, 255]);
  });

  it('a reset forgets the frame before', () => {
    const s = flipping(true);
    frameOf(s, 0);
    s.reset();
    paint(s);   // the reset cleared RAM
    // The first frame after it has nothing to blend with: red, not purple.
    frameOf(s, 1);
    expect(shown(s)).toEqual([0xCD, 0, 0, 255]);
  });

  it('mixes the colours of a loaded palette, not the machine\'s before they are replaced', () => {
    const s = flipping(true);
    // Blue is closest to the black and red to the white: half of each is #BC.
    s.setRecolor(new Recolor(packColors([0x000000, 0xFFFFFF])));
    frameOf(s, 0);
    frameOf(s, 1);
    expect(shown(s)).toEqual([188, 188, 188, 255]);
    // Without it, no frame in the old colours is left in the mix.
    s.setRecolor(null);
    expect(shown(s)).toEqual([0xCD, 0, 0, 255]);
  });

  it('turned off, shows the true frame again at once', () => {
    const s = flipping(true);
    frameOf(s, 0);
    frameOf(s, 1);
    s.setFrameBlend(false);
    expect(shown(s)).toEqual([0xCD, 0, 0, 255]);
  });
});
