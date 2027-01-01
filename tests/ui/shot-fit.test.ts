import { describe, expect, it } from 'vitest';
import { fitShot, screenOfSize } from '@/ui/components/shot-fit.ts';

const tms = { width: 320, height: 240, pixelAspectX: 1, activeWidth: 256, activeHeight: 192, borderLeft: 32, borderTop: 24 };
const pcw = { width: 768, height: 288, pixelAspectX: 0.5, activeWidth: 720, activeHeight: 256, borderLeft: 24, borderTop: 16 };
const vectrex = { width: 640, height: 800, pixelAspectX: 1, activeWidth: 640, activeHeight: 800, borderLeft: 0, borderTop: 0 };

describe('fitting a library picture in its frame', () => {
  it('leaves a picture that fits at its own size, its border cut off', () => {
    expect(fitShot(tms, 256, 192)).toEqual({ width: 320, height: 240, left: -32, top: -24, exact: true });
  });

  it('never enlarges one', () => {
    expect(fitShot(tms, 400, 192)).toEqual({ width: 320, height: 240, left: 40, top: -24, exact: true });
  });

  it('shrinks a wide display to the width, at the shape of its pixels', () => {
    // 720 half-width pixels are 360 across: the scale is 270 / 360.
    expect(fitShot(pcw, 270, 192)).toEqual({ width: 288, height: 216, left: -9, top: -12, exact: false });
  });

  it('shrinks a tall display to the height', () => {
    expect(fitShot(vectrex, 256, 256)).toEqual({ width: 204.8, height: 256, left: 26, top: 0, exact: false });
  });

  it('centres on the display when the border is uneven', () => {
    const uneven = { ...tms, borderLeft: 50, borderTop: 10 };
    expect(fitShot(uneven, 256, 192)).toMatchObject({ left: -50, top: -10 });
  });

  it('tells the models of a family apart by the size of the picture', () => {
    expect(screenOfSize([tms, pcw], 768, 288)).toBe(pcw);
    expect(screenOfSize([tms, pcw], 768, 240)).toBeUndefined();
  });
});
