/**
 * GigaScreen picture files: two Spectrum screens meant to be shown on
 * alternate frames, decoded to one still picture by blending the pair as a
 * 50 Hz CRT and the eye do (see machines/shared/frame-blend.ts).
 *
 *   .img / .gsc  13824 bytes: two plain 6912-byte screens back to back (bitmap,
 *                then 768 attributes, each). Some copies carry a 128-byte
 *                prefix (13952 bytes); the screens follow it.
 *   .mg1-.mg8    MultiArtist "MultiGigaScreen": a 256-byte header ("MGH", 1,
 *                then the attribute block height N), bitmap 1 at 0x100,
 *                bitmap 2 at 0x1900, then the attributes of each screen, one
 *                per 8xN block, 32 to a row:
 *                  N = 8, 4, 2: attributes 1 at 0x3100, 2 after them
 *                               (768, 1536 or 3072 bytes each).
 *                  N = 1:       a mixed layout: 8x1 attributes for the middle
 *                               16 columns (8-23), 16 a pixel line, at 0x3100
 *                               and 0x3D00; 8x8 for the outer 16 (0-7, then
 *                               24-31), 16 a character row, at 0x4900 and 0x4A80.
 * Layouts as RECOIL's decoder reads them (the format has no published spec).
 *
 * Flash is not animated: a still picture shows the unflashed colours.
 * The .img extension is also the +D's disk image; only a file of exactly a
 * GigaScreen size is taken for a picture.
 */

import { blendFrames } from '@/machines/shared/frame-blend.ts';
import { DISPLAY_WIDTH, DISPLAY_HEIGHT } from '@/machines/spectrum/ula.ts';

const SCR_SIZE = 6912;
const IMG_SIZE = SCR_SIZE * 2;          // 13824
const IMG_PREFIX = 128;
const MG_HEADER = 0x100;
const MG_BITMAP_1 = 0x100;
const MG_BITMAP_2 = 0x1900;
const MG_ATTRS = 0x3100;

/** File size of each MultiArtist variant, by attribute block height N: the
 *  header, two bitmaps, and two sets of 32 x 192/N attributes (N = 1 is the
 *  mixed layout, which ends at 0x4C00). */
const MG_SIZES: Record<number, number> = {
  1: 19456,
  2: 18688,   // 256 + 2 * 6144 + 2 * 3072
  4: 15616,   // 256 + 2 * 6144 + 2 * 1536
  8: 14080,   // 256 + 2 * 6144 + 2 * 768
};

export interface GigaScreenPicture {
  /** 256x192 RGBA, the two screens blended. */
  readonly rgba: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** What it was read as, for the status line ("GigaScreen", "MultiArtist 8x2"). */
  readonly format: string;
}

/** Offset of the attribute for pixel line y, character column c. */
type AttrAt = (y: number, c: number) => number;

/** Offset of the bitmap byte for pixel line y, column c, from the bitmap's start. */
function bitmapOffset(y: number, c: number): number {
  return ((y & 0xC0) << 5) | ((y & 0x07) << 8) | ((y & 0x38) << 2) | c;
}

/** Draw one screen: a bitmap and its attributes, unflashed. */
function drawScreen(data: Uint8Array, bitmap: number, attrAt: AttrAt, palette: Uint32Array): Uint8Array {
  const rgba = new Uint8Array(DISPLAY_WIDTH * DISPLAY_HEIGHT * 4);
  const px = new Uint32Array(rgba.buffer);
  for (let y = 0; y < DISPLAY_HEIGHT; y++) {
    for (let c = 0; c < 32; c++) {
      const bits = data[bitmap + bitmapOffset(y, c)];
      const attr = data[attrAt(y, c)];
      const bright = attr & 0x40 ? 8 : 0;
      const ink = palette[(attr & 7) + bright];
      const paper = palette[((attr >> 3) & 7) + bright];
      const at = y * DISPLAY_WIDTH + c * 8;
      for (let b = 0; b < 8; b++) px[at + b] = bits & (0x80 >> b) ? ink : paper;
    }
  }
  return rgba;
}

/** The two screens' bitmaps and attribute lookups, or null if this isn't a
 *  GigaScreen picture. */
function layoutOf(data: Uint8Array, filename: string): {
  bitmaps: [number, number]; attrs: [AttrAt, AttrAt]; format: string;
} | null {
  const ext = filename.toLowerCase().split('.').pop() ?? '';

  if ((ext === 'img' || ext === 'gsc') && (data.length === IMG_SIZE || data.length === IMG_SIZE + IMG_PREFIX)) {
    const base = data.length - IMG_SIZE;
    const plain = (screen: number): AttrAt => (y, c) => screen + 6144 + ((y >> 3) << 5) + c;
    return {
      bitmaps: [base, base + SCR_SIZE],
      attrs: [plain(base), plain(base + SCR_SIZE)],
      format: 'GigaScreen',
    };
  }

  if (/^mg[1248]$/.test(ext)) {
    // Go by the header, not the name: the block height is byte 4.
    if (data.length < MG_HEADER || data[0] !== 0x4D || data[1] !== 0x47 || data[2] !== 0x48 || data[3] !== 1) return null;
    const n = data[4];
    if (MG_SIZES[n] === undefined || data.length !== MG_SIZES[n]) return null;
    if (n === 1) {
      const mixed = (inner: number, outer: number): AttrAt => (y, c) =>
        c >= 8 && c < 24 ? inner + y * 16 + (c - 8) : outer + (y >> 3) * 16 + (c < 8 ? c : c - 16);
      return {
        bitmaps: [MG_BITMAP_1, MG_BITMAP_2],
        attrs: [mixed(0x3100, 0x4900), mixed(0x3D00, 0x4A80)],
        format: 'MultiArtist 8x1',
      };
    }
    const shift = Math.log2(n);
    const size = 6144 >> shift;
    const blocks = (base: number): AttrAt => (y, c) => base + (y >> shift) * 32 + c;
    return {
      bitmaps: [MG_BITMAP_1, MG_BITMAP_2],
      attrs: [blocks(MG_ATTRS), blocks(MG_ATTRS + size)],
      format: `MultiArtist 8x${n}`,
    };
  }

  return null;
}

/** Whether this file is a GigaScreen picture (by name, then size/header). */
export function isGigaScreenPicture(data: Uint8Array, filename: string): boolean {
  return layoutOf(data, filename) !== null;
}

/** Decode a GigaScreen picture in this palette, or null if it isn't one. */
export function decodeGigaScreenPicture(
  data: Uint8Array, filename: string, palette: Uint32Array,
): GigaScreenPicture | null {
  const layout = layoutOf(data, filename);
  if (!layout) return null;
  const a = drawScreen(data, layout.bitmaps[0], layout.attrs[0], palette);
  const b = drawScreen(data, layout.bitmaps[1], layout.attrs[1], palette);
  return { rgba: blendFrames(a, b), width: DISPLAY_WIDTH, height: DISPLAY_HEIGHT, format: layout.format };
}
