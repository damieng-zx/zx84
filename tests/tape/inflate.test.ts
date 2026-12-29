import { describe, it, expect } from 'vitest';
import { deflateSync } from 'node:zlib';
import { inflateZlibSync } from '@/media/tape/inflate.ts';

/** Deterministic pseudo-random bytes with some repetition so the encoder
 *  uses back-references as well as literals. */
function sample(n: number): Uint8Array {
  const out = new Uint8Array(n);
  let x = 12345;
  for (let i = 0; i < n; i++) {
    x = (x * 1103515245 + 12345) >>> 0;
    out[i] = i % 7 === 0 ? (x >>> 24) : (i & 0x0F);
  }
  return out;
}

describe('inflateZlibSync', () => {
  it('round-trips a stored (level 0) stream', () => {
    const src = sample(70_000); // > 65535 → spans several stored blocks
    expect(inflateZlibSync(deflateSync(src, { level: 0 }), 1 << 20)).toEqual(src);
  });

  it('round-trips a fixed-Huffman stream', () => {
    const src = new Uint8Array([1, 2, 3, 1, 2, 3, 1, 2, 3, 4]);
    expect(inflateZlibSync(deflateSync(src, { strategy: 4 /* Z_FIXED */ }), 1024)).toEqual(src);
  });

  it('round-trips a dynamic-Huffman stream', () => {
    const src = sample(200_000);
    expect(inflateZlibSync(deflateSync(src, { level: 9 }), 1 << 20)).toEqual(src);
  });

  it('round-trips an empty stream', () => {
    expect(inflateZlibSync(deflateSync(new Uint8Array(0)), 16).length).toBe(0);
  });

  // Streams put together bit by bit from RFC 1951, after a 78 01 header.
  const inflate = (...deflate: number[]) => Array.from(inflateZlibSync(Uint8Array.from([0x78, 0x01, ...deflate]), 64));

  it('reads the fixed code first bit first', () => {
    // 1 (last), 01 (fixed), 'a' = 0x30 + 0x61 = 10010001, end = 0000000.
    expect(inflate(0x4B, 0x04, 0x00)).toEqual([0x61]);
  });

  it('takes a stored block from the next whole byte', () => {
    // An empty fixed block (10 bits), then 1 (last), 00 (stored): the length
    // starts at byte 2.
    expect(inflate(0x02, 0x04, 0x02, 0x00, 0xFD, 0xFF, 0xAA, 0xBB)).toEqual([0xAA, 0xBB]);
  });

  it('refuses more codes of a length than there can be', () => {
    // A dynamic block that gives four symbols a code of one bit.
    expect(() => inflate(0x05, 0x00, 0x92, 0x04, 0, 0, 0, 0)).toThrow('Invalid deflate code lengths');
  });

  it('refuses output beyond the cap', () => {
    const src = new Uint8Array(10_000);
    expect(() => inflateZlibSync(deflateSync(src), 9_999)).toThrow(/exceeds/);
  });

  it('rejects a non-zlib header', () => {
    expect(() => inflateZlibSync(new Uint8Array([0x78, 0x00, 0, 0]), 16)).toThrow('Not a zlib stream');
  });

  it('rejects a truncated stream', () => {
    const z = deflateSync(sample(5000));
    expect(() => inflateZlibSync(z.subarray(0, z.length >> 1), 1 << 20)).toThrow(/Truncated/);
  });
});
