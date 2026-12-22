/**
 * GigaScreen picture files, decoded to a still picture.
 *
 * Layouts (as RECOIL's decoder reads them; there is no published spec):
 *   .img  13824 = two 6912-byte screens (13952 with a 128-byte prefix).
 *   .mgN  "MGH", 1, N, header to 0x100; bitmaps at 0x100 and 0x1900; N = 8/4/2:
 *         attributes 32 a row, row = y / N, at 0x3100 and 0x3100 + 6144/N.
 *         N = 1: 8x1 attributes for columns 8-23 (16 a line) at 0x3100/0x3D00,
 *         8x8 for columns 0-7 then 24-31 (16 a char row) at 0x4900/0x4A80.
 * The bitmap is the Spectrum's interleaved layout: line 1 starts 0x100 in,
 * line 8 starts 0x20 in. Basic palette: 0xCD for normal, 0xFF for bright.
 * The two screens are blended as light (blue + red = 150, 0, 150).
 */

import { describe, it, expect } from 'vitest';
import { decodeGigaScreenPicture, isGigaScreenPicture } from '@/machines/spectrum/gigascreen-picture.ts';
import { PALETTES } from '@/machines/spectrum/ula.ts';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';

const BLACK = [0, 0, 0, 255];
const BLUE = [0, 0, 0xCD, 255];
const RED = [0xCD, 0, 0, 255];
const WHITE = [0xCD, 0xCD, 0xCD, 255];
const BRIGHT_GREEN = [0, 0xFF, 0, 255];
const BLUE_RED = [150, 0, 150, 255];

const PAPER_BLUE = 0x08;
const PAPER_RED = 0x10;
const INK_WHITE = 0x07;

function decode(data: Uint8Array, name: string) {
  const pic = decodeGigaScreenPicture(data, name, PALETTES.basic);
  if (!pic) throw new Error(`${name} did not decode`);
  return pic;
}

function pixel(pic: { rgba: Uint8Array; width: number }, x: number, y: number): number[] {
  const i = (y * pic.width + x) * 4;
  return Array.from(pic.rgba.subarray(i, i + 4));
}

/** A .img: two plain screens, `fill(screen, offset-into-screen)` to set them up. */
function img(setup: (scr: Uint8Array, which: 0 | 1) => void): Uint8Array {
  const data = new Uint8Array(13824);
  for (const which of [0, 1] as const) setup(data.subarray(which * 6912, which * 6912 + 6912), which);
  return data;
}

/** A MultiArtist file with block height n, zeroed after the header. */
function mg(n: 1 | 2 | 4 | 8): Uint8Array {
  const size = { 1: 19456, 2: 18688, 4: 15616, 8: 14080 }[n];
  const data = new Uint8Array(size);
  data.set([0x4D, 0x47, 0x48, 1, n]);
  return data;
}

describe('.img (two plain screens)', () => {
  it('blends screen 1 with screen 2', () => {
    const data = img((scr, which) => scr.fill(which ? PAPER_RED : PAPER_BLUE, 6144));
    const pic = decode(data, 'pic.img');
    expect(pic.width).toBe(256);
    expect(pic.height).toBe(192);
    expect(pixel(pic, 0, 0)).toEqual(BLUE_RED);
    expect(pixel(pic, 255, 191)).toEqual(BLUE_RED);
  });

  it('reads the bitmap interleaved: line 1 is 0x100 in, line 8 is 0x20 in', () => {
    const data = img((scr) => {
      scr.fill(INK_WHITE, 6144);   // black paper, white ink
      scr[0x100] = 0x80;           // line 1, leftmost pixel
      scr[0x20 + 1] = 0x01;        // line 8, column 1, rightmost pixel (x = 15)
    });
    const pic = decode(data, 'pic.img');
    expect(pixel(pic, 0, 1)).toEqual(WHITE);
    expect(pixel(pic, 0, 0)).toEqual(BLACK);
    expect(pixel(pic, 0, 2)).toEqual(BLACK);
    expect(pixel(pic, 15, 8)).toEqual(WHITE);
    expect(pixel(pic, 14, 8)).toEqual(BLACK);
  });

  it('uses bright, and shows flashing cells unflashed', () => {
    const data = img((scr) => {
      scr.fill(0x40 | 0x04 << 3, 6144);        // bright green paper
      scr[6144 + 1] = 0x80 | PAPER_BLUE;       // cell 1: flashing, blue paper
    });
    const pic = decode(data, 'pic.img');
    expect(pixel(pic, 0, 0)).toEqual(BRIGHT_GREEN);
    expect(pixel(pic, 8, 0)).toEqual(BLUE);
  });

  it('skips a 128-byte prefix', () => {
    const body = img((scr, which) => scr.fill(which ? PAPER_RED : PAPER_BLUE, 6144));
    const data = new Uint8Array(13952);
    data.fill(0xFF, 0, 128);
    data.set(body, 128);
    expect(pixel(decode(data, 'pic.img'), 0, 0)).toEqual(BLUE_RED);
  });

  it('takes .gsc too', () => {
    expect(isGigaScreenPicture(new Uint8Array(13824), 'pic.gsc')).toBe(true);
  });

  it('leaves a +D-sized .img alone (it is a disk image)', () => {
    expect(isGigaScreenPicture(new Uint8Array(819200), 'disk.img')).toBe(false);
  });

  it('does not take a plain .scr', () => {
    expect(isGigaScreenPicture(new Uint8Array(13824), 'pic.scr')).toBe(false);
  });
});

describe('MultiArtist', () => {
  it('8x8: attributes at 0x3100 and 0x3400 blend', () => {
    const data = mg(8);
    data.fill(PAPER_BLUE, 0x3100, 0x3100 + 768);
    data.fill(PAPER_RED, 0x3400, 0x3400 + 768);
    const pic = decode(data, 'pic.mg8');
    expect(pixel(pic, 0, 0)).toEqual(BLUE_RED);
    expect(pixel(pic, 255, 191)).toEqual(BLUE_RED);
  });

  it('8x8: bitmaps at 0x100 and 0x1900, one per screen', () => {
    const data = mg(8);
    data.fill(INK_WHITE, 0x3100, 0x3100 + 2 * 768);
    data[0x100] = 0x80;     // screen 1: pixel (0,0) set
    data[0x1900] = 0x80;    // screen 2: the same pixel
    data[0x1900 + 1] = 0x80; // screen 2 only: pixel (8,0)
    const pic = decode(data, 'pic.mg8');
    expect(pixel(pic, 0, 0)).toEqual(WHITE);
    // White on one screen, black on the other: 0xCD + 0 mixes to 150.
    expect(pixel(pic, 8, 0)).toEqual([150, 150, 150, 255]);
  });

  it('8x4: an attribute row covers 4 lines, second set at 0x3700', () => {
    const data = mg(4);
    const set = (base: number) => data.fill(PAPER_BLUE, base + 32, base + 64);   // row 1 = lines 4-7
    set(0x3100);
    set(0x3100 + 1536);
    const pic = decode(data, 'pic.mg4');
    expect(pixel(pic, 0, 3)).toEqual(BLACK);
    expect(pixel(pic, 0, 4)).toEqual(BLUE);
    expect(pixel(pic, 255, 7)).toEqual(BLUE);
    expect(pixel(pic, 0, 8)).toEqual(BLACK);
  });

  it('8x2: an attribute row covers 2 lines, second set at 0x3D00', () => {
    const data = mg(2);
    const set = (base: number) => data.fill(PAPER_RED, base + 3 * 32, base + 4 * 32);   // row 3 = lines 6-7
    set(0x3100);
    set(0x3100 + 3072);
    const pic = decode(data, 'pic.mg2');
    expect(pixel(pic, 0, 5)).toEqual(BLACK);
    expect(pixel(pic, 0, 6)).toEqual(RED);
    expect(pixel(pic, 0, 7)).toEqual(RED);
    expect(pixel(pic, 0, 8)).toEqual(BLACK);
  });

  describe('8x1 (mixed layout)', () => {
    it('middle columns: an attribute per line, 16 a line', () => {
      const data = mg(1);
      // Line 5, column 8 (the first middle column) and column 23 (the last).
      for (const base of [0x3100, 0x3D00]) {
        data[base + 5 * 16 + 0] = PAPER_BLUE;
        data[base + 5 * 16 + 15] = PAPER_RED;
      }
      const pic = decode(data, 'pic.mg1');
      expect(pixel(pic, 64, 5)).toEqual(BLUE);
      expect(pixel(pic, 64, 4)).toEqual(BLACK);
      expect(pixel(pic, 64, 6)).toEqual(BLACK);
      expect(pixel(pic, 23 * 8, 5)).toEqual(RED);
    });

    it('outer columns: 8x8, columns 0-7 then 24-31 in each 16-byte row', () => {
      const data = mg(1);
      for (const base of [0x4900, 0x4A80]) {
        data[base + 16 + 0] = PAPER_BLUE;   // char row 1, column 0
        data[base + 16 + 8] = PAPER_RED;    // char row 1, column 24
        data[base + 16 + 15] = PAPER_RED;   // char row 1, column 31
      }
      const pic = decode(data, 'pic.mg1');
      expect(pixel(pic, 0, 8)).toEqual(BLUE);
      expect(pixel(pic, 0, 15)).toEqual(BLUE);
      expect(pixel(pic, 0, 7)).toEqual(BLACK);
      expect(pixel(pic, 24 * 8, 12)).toEqual(RED);
      expect(pixel(pic, 255, 12)).toEqual(RED);
      expect(pixel(pic, 23 * 8, 12)).toEqual(BLACK);   // a middle column: not from this table
    });

    it('screen 2 has its own tables', () => {
      const data = mg(1);
      data.fill(PAPER_BLUE, 0x3100, 0x3D00);
      data.fill(PAPER_RED, 0x3D00, 0x4900);
      data.fill(PAPER_BLUE, 0x4900, 0x4A80);
      data.fill(PAPER_RED, 0x4A80, 0x4C00);
      const pic = decode(data, 'pic.mg1');
      expect(pixel(pic, 100, 100)).toEqual(BLUE_RED);
      expect(pixel(pic, 0, 191)).toEqual(BLUE_RED);
    });
  });

  it('goes by the header, not the extension', () => {
    const data = mg(8);
    expect(isGigaScreenPicture(data, 'misnamed.mg2')).toBe(true);
  });

  it('rejects a bad signature, an unknown block height, or the wrong size', () => {
    const bad = mg(8); bad[0] = 0x4E;
    expect(isGigaScreenPicture(bad, 'pic.mg8')).toBe(false);
    const height = mg(8); height[4] = 3;
    expect(isGigaScreenPicture(height, 'pic.mg8')).toBe(false);
    const ver = mg(8); ver[3] = 2;
    expect(isGigaScreenPicture(ver, 'pic.mg8')).toBe(false);
    expect(isGigaScreenPicture(mg(8).subarray(0, 14079), 'pic.mg8')).toBe(false);
    // An 8x2 header on an 8x4-sized file.
    const mixed = mg(4); mixed[4] = 2;
    expect(isGigaScreenPicture(mixed, 'pic.mg4')).toBe(false);
  });
});

describe('Spectrum media routing', () => {
  function spectrum(): Spectrum {
    const s = new Spectrum('zx48k', null);
    s.start = async () => {};   // headless: no AudioContext / rAF
    return s;
  }

  it('a GigaScreen-sized .img comes back as a picture, nothing mounted', async () => {
    const r = await spectrum().services.media.mount(new Uint8Array(13824), 'art.img');
    expect(r.ok).toBe(true);
    expect(r.target).toBe('picture');
    expect(r.picture?.width).toBe(256);
    expect(r.picture?.height).toBe(192);
    expect(r.picture?.title).toBe('art.img (GigaScreen)');
  });

  it('a disk-sized .img still goes to the +D', async () => {
    const r = await spectrum().services.media.mount(new Uint8Array(819200), 'disk.img');
    expect(r.ok).toBe(false);
    expect(r.picture).toBeUndefined();
    expect(r.message).toBe('Enable the MGT +D in Hardware first');
  });

  it('a .mg8 that is not one is refused by name', async () => {
    const r = await spectrum().services.media.mount(new Uint8Array(100), 'junk.mg8');
    expect(r.ok).toBe(false);
    expect(r.message).toBe('Not a recognised GigaScreen picture: junk.mg8');
  });

  it('the picture extensions are declared loadable', () => {
    const exts = spectrum().services.media.accepts().map(t => t.ext);
    for (const e of ['.img', '.gsc', '.mg1', '.mg2', '.mg4', '.mg8']) expect(exts).toContain(e);
  });
});
