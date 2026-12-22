/**
 * The dished keycaps of the Spectrum+ and 128K, as SVG paths in design units.
 *
 * Every cap is a flat, square-cornered plate with a round dish in it: a circle
 * eight tenths of the cap across, with a raised lip round its sides and foot,
 * whose top is lost where the dish runs out level with the plate three tenths
 * of the way down. A wide key stretches the circle into a pill, and ENTER bends
 * it round the corner. Measured off photographs (Wikimedia Commons, "ZX
 * Spectrum 128 (6945755966)" and "ZX Spectrum128K").
 */

/** All from the height of a one-row cap. */
const CAP = 46;
const RADIUS = 0.4 * CAP;
const MARGIN = (CAP - 2 * RADIUS) / 2;
const FOOT = CAP - 3.2;
const TOP = 0.3 * CAP;
/** How far the top edge bows down between its corners. */
const SAG = 2.6;

const CENTRE_Y = FOOT - RADIUS;
/** Half the width of the circle where the top edge cuts it. */
const REACH = Math.sqrt(RADIUS ** 2 - (CENTRE_Y - TOP) ** 2);

const n = (value: number) => Number(value.toFixed(2));

/** The dish of a one-row cap `width` wide. On a square cap it is one circle. */
export function dishPath(width: number): string {
  const left = MARGIN + RADIUS;
  const right = width - left;
  return `M${n(left - REACH)} ${n(TOP)}`
    + `A${n(RADIUS)} ${n(RADIUS)} 0 0 0 ${n(left)} ${n(FOOT)}`
    + `H${n(right)}`
    + `A${n(RADIUS)} ${n(RADIUS)} 0 0 0 ${n(right + REACH)} ${n(TOP)}`
    + `Q${n(right + REACH / 2)} ${n(TOP + SAG)} ${n(right)} ${n(TOP + SAG)}`
    + `H${n(left)}`
    + `Q${n(left - REACH / 2)} ${n(TOP + SAG)} ${n(left - REACH)} ${n(TOP)}Z`;
}

/** ENTER: a two-row cap whose stem starts `stem` in from the left of the foot. */
export interface BootShape {
  readonly width: number;
  readonly height: number;
  readonly footTop: number;
  readonly stem: number;
}

export function bootPlatePath(boot: BootShape): string {
  return `M${boot.stem} 0H${boot.width}V${boot.height}H0V${boot.footTop}H${boot.stem}Z`;
}

export function bootDishPath(boot: BootShape): string {
  const left = MARGIN + RADIUS;
  const inner = boot.stem + MARGIN;
  const outer = boot.width - MARGIN;
  const foot = boot.footTop + FOOT;
  const footTop = boot.footTop + TOP;
  const top = TOP - 1.5;
  return `M${n(inner)} ${n(top + 1)}Q${n(inner)} ${n(top)} ${n(inner + 1.5)} ${n(top)}`
    + `Q${n((inner + outer) / 2)} ${n(top + SAG)} ${n(outer - 1.5)} ${n(top)}`
    + `Q${n(outer)} ${n(top)} ${n(outer)} ${n(top + 1)}`
    + `V${n(foot - RADIUS)}`
    + `A${n(RADIUS)} ${n(RADIUS)} 0 0 1 ${n(outer - RADIUS)} ${n(foot)}`
    + `H${n(left)}`
    + `A${n(RADIUS)} ${n(RADIUS)} 0 0 1 ${n(left - REACH)} ${n(footTop)}`
    + `Q${n(left - REACH / 2)} ${n(footTop + SAG)} ${n(left)} ${n(footTop + SAG)}`
    + `H${n(inner)}Z`;
}
