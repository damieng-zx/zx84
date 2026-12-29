import { describe, expect, it } from 'vitest';
import { decodePaletteFile } from '@/display/palette-file.ts';

const text = (s: string) => new TextEncoder().encode(s);

describe('decodePaletteFile', () => {
  it('reads JASC-PAL with either line ending, ignoring opacity', () => {
    expect(decodePaletteFile(text('JASC-PAL\r\n0100\r\n2\r\n29 20 28\r\n255 0 1\r\n'))).toEqual([0x1D141C, 0xFF0001]);
    expect(decodePaletteFile(text('JASC-PAL\n0100\n2\n1 2 3 255\n4  5\t6 0'))).toEqual([0x010203, 0x040506]);
  });

  it.each([
    ['fewer colours than it says', 'JASC-PAL\n0100\n3\n1 2 3\n4 5 6\n'],
    ['a level over 255', 'JASC-PAL\n0100\n2\n1 2 3\n4 5 256\n'],
    ['a missing level', 'JASC-PAL\n0100\n2\n1 2 3\n4 5\n'],
    ['a single colour', 'JASC-PAL\n0100\n1\n1 2 3\n'],
    ['more than 256 colours', `JASC-PAL\n0100\n257\n${'1 2 3\n'.repeat(257)}`],
    ['something else entirely', 'GIMP Palette\n0 0 0\n'],
    ['nothing', ''],
  ])('refuses a file with %s', (_, s) => {
    expect(() => decodePaletteFile(text(s))).toThrow();
  });

  it('reads the data chunk of a RIFF palette, wherever it is', () => {
    const file = [
      ...text('RIFF'), 0, 0, 0, 0, ...text('PAL '),
      ...text('junk'), 3, 0, 0, 0, 9, 9, 9, 0,          // odd length, so padded
      ...text('data'), 12, 0, 0, 0, 0, 3, 2, 0, 0x11, 0x22, 0x33, 0, 0xAA, 0xBB, 0xCC, 4,
    ];
    expect(decodePaletteFile(Uint8Array.from(file))).toEqual([0x112233, 0xAABBCC]);
    expect(() => decodePaletteFile(Uint8Array.from(file.slice(0, -1)))).toThrow(/cut short/);
  });

  it('reads 256 bare triplets, and an .act that says fewer are in use', () => {
    const raw = Uint8Array.from({ length: 768 }, (_, i) => i & 0xFF);
    const colors = decodePaletteFile(raw);
    expect(colors.length).toBe(256);
    expect(colors[1]).toBe(0x030405);
    expect(decodePaletteFile(Uint8Array.from([...raw, 0, 16, 0xFF, 0xFF])).length).toBe(16);
    expect(() => decodePaletteFile(raw.slice(1))).toThrow();
  });

  it('reads a VICE .vpl, with or without the dither column', () => {
    expect(decodePaletteFile(text('#\n# VICE Palette file\n#\n00 00 00 0\nFF ff FF e\n68 37 2B\n')))
      .toEqual([0x000000, 0xFFFFFF, 0x68372B]);
  });
});
