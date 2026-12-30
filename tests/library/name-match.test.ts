/** Library search: the marks in a name that people leave out or type another way. */

import { describe, expect, it } from 'vitest';
import { nameMatches } from '@/library/name-match.ts';

describe('nameMatches', () => {
  it.each(["dk'tronics light", 'dktronics light', 'dk tronics light', 'DK’Tronics Light'])(
    "finds DK'Tronics Light Pen by %s", (text) => {
      expect(nameMatches("DK'Tronics Light Pen", text)).toBe(true);
    },
  );

  it('takes a hyphen or a space for a hyphen', () => {
    expect(nameMatches('3D-Tanx', '3d-tanx')).toBe(true);
    expect(nameMatches('3D-Tanx', '3d tanx')).toBe(true);
    expect(nameMatches('F-16 Fighting Falcon', 'f 16')).toBe(true);
    expect(nameMatches('X - Y', 'x y')).toBe(true);
  });

  it('ignores accents on either side', () => {
    expect(nameMatches('Las Aventuras de Pérez', 'perez')).toBe(true);
    expect(nameMatches('Perez', 'pérez')).toBe(true);
  });

  it('matches part of a name while it is still being typed', () => {
    expect(nameMatches("Q's Armoury", 'q')).toBe(true);
    expect(nameMatches("Q's Armoury", "q'")).toBe(true);
    expect(nameMatches("Q's Armoury", 'qs')).toBe(true);
    expect(nameMatches("Q's Armoury", 'qs armoury')).toBe(true);
  });

  it('does not run other words together', () => {
    expect(nameMatches('Light Pen', 'lightpen')).toBe(false);
    expect(nameMatches('Star Trek', 'art')).toBe(false);
  });

  it('keeps other marks, which tell names apart', () => {
    expect(nameMatches('Formula 3', '+3')).toBe(false);
    expect(nameMatches('Games for the +3', '+3')).toBe(true);
  });

  it('looks for an apostrophe typed alone, not for everything', () => {
    expect(nameMatches("Q's Armoury", "'")).toBe(true);
    expect(nameMatches('Rookie', "'")).toBe(false);
  });

  it('finds nothing in a missing name', () => {
    expect(nameMatches(undefined, 'ocean')).toBe(false);
  });
});
