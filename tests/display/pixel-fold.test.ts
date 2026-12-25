/** pixel-fold.ts — how many dots, and lines, the machine drew each pixel with. */

import { describe, it, expect } from 'vitest';
import { pixelFold } from '@/display/pixel-fold.ts';

/** A buffer from rows of digits, one digit a dot. */
function dots(...rows: string[]) {
  const width = rows[0].length;
  const px = new Uint32Array([...rows.join('')].map(c => 0xff000000 + Number(c)));
  return {
    rgba: new Uint8Array(px.buffer),
    area: { width, x: 0, y: 0, w: width, h: rows.length },
  };
}

describe('pixelFold', () => {
  const across = (aspect: number, ...rows: string[]) => {
    const { rgba, area } = dots(...rows);
    return pixelFold(rgba, area, aspect, 1).x;
  };

  it('finds the CPC\'s three widths of pixel', () => {
    expect(across(0.5, '11112222', '22221111')).toBe(4);
    expect(across(0.5, '11223344', '11112222')).toBe(2);
    expect(across(0.5, '12221111', '11112222')).toBe(1);
  });

  it('goes by the finest thing in the picture, wherever it is', () => {
    expect(across(0.5, '11112222', '11111112')).toBe(1);
    expect(across(0.5, '11112222', '11111122')).toBe(2);
  });

  it('runs that are even but out of step are not pixels', () => {
    expect(across(0.5, '12211221')).toBe(1);
    expect(across(0.5, '11222211')).toBe(2);
  });

  it('never makes a pixel more than twice as wide as it is tall', () => {
    expect(across(1, '11112222')).toBe(1);
    // The VIC-20's dots: two make a pixel 1.78 wide, and four would be 3.56.
    expect(across(0.889, '11112222')).toBe(2);
  });

  it('pairs up lines only where the machine draws each one twice', () => {
    const same = dots('1212', '1212', '2121', '2121'), odd = dots('1212', '1212', '2121', '2122');
    expect(pixelFold(same.rgba, same.area, 1, 2).y).toBe(2);
    expect(pixelFold(same.rgba, same.area, 1, 1).y).toBe(1);
    expect(pixelFold(odd.rgba, odd.area, 1, 2).y).toBe(1);
  });

  it('looks only at the part that is shown, and needs that to line up', () => {
    const { rgba, area } = dots('12112211', '12112211');
    expect(pixelFold(rgba, { ...area, x: 2, w: 6 }, 0.5, 1).x).toBe(2);
    const shifted = dots('01122110', '01122110');
    expect(pixelFold(shifted.rgba, { ...shifted.area, x: 1, w: 6 }, 0.5, 1).x).toBe(1);
  });
});
