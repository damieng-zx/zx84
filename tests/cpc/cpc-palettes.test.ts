/** The CPC colour maps against the colour numbers in the CPC user guide. */

import { describe, expect, it } from 'vitest';
import { cpcFirmwareColors, CPC_PALETTES } from '@/machines/cpc/constants.ts';

describe('CPCEC colours', () => {
  it('are nothing, 0xB4 and full, in BASIC\'s order', () => {
    const inks = cpcFirmwareColors(CPC_PALETTES.cpcec).map(values => [...new Set(values)]);
    // INK n is 9 x green + 3 x red + blue. As ABGR words: 1 blue, 3 red, 13 white, 15 orange, 26 bright white.
    expect(inks[1]).toEqual([0xFFB40000]);
    expect(inks[3]).toEqual([0xFF0000B4]);
    expect(inks[13]).toEqual([0xFFB4B4B4]);
    expect(inks[15]).toEqual([0xFF00B4FF]);
    expect(inks[26]).toEqual([0xFFFFFFFF]);
    // Two of the hardware values that share a colour differ in none of them.
    expect(inks.every(values => values.length === 1)).toBe(true);
  });
});

describe('Magazine colours', () => {
  it('are at the CPC\'s own colour numbers', () => {
    const inks = cpcFirmwareColors(CPC_PALETTES.magazine).map(values => [...new Set(values)]);
    // Black 1C121B, blue 2D3C5A, red 7C3623, orange C17E4F and bright white CED3D9.
    expect(inks[0]).toEqual([0xFF1B121C]);
    expect(inks[1]).toEqual([0xFF5A3C2D]);
    expect(inks[3]).toEqual([0xFF23367C]);
    expect(inks[15]).toEqual([0xFF4F7EC1]);
    expect(inks[26]).toEqual([0xFFD9D3CE]);
    expect(inks.every(values => values.length === 1)).toBe(true);
  });
});
