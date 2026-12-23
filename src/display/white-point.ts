/**
 * The colour of a set's white. Broadcast monitors were lined up near the
 * daylight white the web still uses (6500 K); domestic televisions and many
 * computer monitors ran much bluer, because it looked brighter in the shop.
 */

/** The white of the display we are drawing on. */
export const NEUTRAL_KELVIN = 6500;

type Rgb = [number, number, number];

/** Linear sRGB of daylight at a colour temperature (CIE daylight locus,
 *  4000-25000 K), at unit luminance. */
function daylight(kelvin: number): Rgb {
  const t = 1000 / kelvin;
  const x = kelvin <= 7000
    ? ((-4.6070 * t + 2.9678) * t + 0.09911) * t + 0.244063
    : ((-2.0064 * t + 1.9018) * t + 0.24748) * t + 0.237040;
  const y = (-3 * x + 2.870) * x - 0.275;
  const X = x / y, Z = (1 - x - y) / y;
  return [
    3.2406 * X - 1.5372 - 0.4986 * Z,
    -0.9689 * X + 1.8758 + 0.0415 * Z,
    0.0557 * X - 0.2040 + 1.0570 * Z,
  ];
}

/** What to scale each linear channel by to give white this temperature. The
 *  strongest channel stays at 1, so nothing is pushed past full. */
export function whitePointGain(kelvin: number): Rgb {
  if (kelvin === NEUTRAL_KELVIN) return [1, 1, 1];
  const here = daylight(NEUTRAL_KELVIN);
  const gain = daylight(kelvin).map((v, i) => v / here[i]);
  const top = Math.max(...gain);
  return gain.map(v => v / top) as Rgb;
}
