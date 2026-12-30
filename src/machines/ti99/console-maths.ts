/**
 * The numbers the console keeps at GROM >125B for the SQR, EXP, LOG, SIN and ATN
 * of BASIC, which Libre99 leaves out. Extended BASIC has the routines in its own
 * ROM and reads only the numbers from the console, by their place in the table.
 *
 * The places and the use of each number come from how that ROM reads them. The
 * coefficients are our own, fitted to the functions with 60 digits and then
 * scaled where that made the last digits come out better.
 *
 *   SQR  above / below, a first guess for x from 0.01 to 1, which Newton's method
 *        then improves
 *   EXP  10^f = (Q + fP) / (Q - fP), P and Q in f^2, for f from 0 to 0.5
 *   LOG  ln x = z P / Q, P and Q in z^2, where z = (x - 1) / (x + 1), for x from
 *        1/√10 to √10
 *   SIN  sin(xπ/2) = x P, P in x^2, for x from 0 to 1. COS and TAN use it too
 *   ATN  atn x = x P, P in x^2, for x up to tan(π/8)
 *
 * A polynomial has its highest power first and a word of >8080 after it.
 */

export const MATHS_ADDRESS = 0x125B;

const END = null;
const MATHS: ReadonlyArray<string | null> = [
  '127',                     // 00 127, the largest exponent
  '0.5',                     // 08 0.5
  '3.162277660168',          // 10 √10
  '0.43429448190325',        // 18 log10(e)
  '2.302585092994',          // 20 ln(10)
  '1.570796326795',          // 28 π/2
  '0.63661977236758',        // 30 2/π
  '0.78539816339745',        // 38 π/4
  '0.4142135623731',         // 40 tan(π/8)
  '2.414213562373',          // 48 tan(3π/8)
  // 50 SQR, above
  '0.58136463212949', '0.53042822513001', '0.0058136463212949',
  END,
  // 6A SQR, below; the 1 is also used by itself
  '1', '0.1',
  END,
  // 7C EXP, times f
  '0.29590626736629', '13.431434710604', '83.648311258288',
  END,
  // 96 EXP
  '0.01616377890153', '2.574900672315', '43.767621717285', '72.656',
  END,
  // B8 LOG, above
  '0.57928279367045', '-19.724919484363', '105.8764280752', '-181.7724817501',
  '97.216',
  END,
  // E2 LOG, below
  '1.635577937738', '-21.692983683516', '78.912916549673', '-107.0889075417',
  '48.608',
  END,
  // 10C SIN
  '-0.0000000006449471237809', '0.00000005688318064018', '-0.000003598810706314', '0.0001604411695631',
  '-0.0046817541314471', '0.07969262624568', '-0.64596409750622', '1.570796326795',
  END,
  // 14E ATN
  '0.02113537315769', '-0.04348052215716', '0.05688349226809', '-0.06640233930429',
  '0.07689953496307', '-0.09090773074808', '0.11111106180456', '-0.14285714180976',
  '0.19999999998855', '-0.33333333333328', '1',
  END,
];

/** A decimal as BASIC holds it: an exponent of 100 plus >40, then seven digits in
 *  base 100. The first word of a negative number is negated. */
export function radix100(decimal: string): number[] {
  const [whole, fraction = ''] = decimal.replace('-', '').split('.');
  const digits = (whole.length % 2 ? '0' : '') + whole + fraction + (fraction.length % 2 ? '0' : '');
  const pairs = digits.match(/../g)!.map(Number);
  const first = pairs.findIndex(n => n > 0);
  if (first < 0) return [0, 0, 0, 0, 0, 0, 0, 0];
  const exponent = 0x40 + Math.ceil(whole.length / 2) - 1 - first;
  const number = [exponent, ...pairs.slice(first, first + 7)];
  while (number.length < 8) number.push(0);
  if (decimal.startsWith('-')) {
    const word = -(number[0] << 8 | number[1]) & 0xFFFF;
    number[0] = word >> 8;
    number[1] = word & 0xFF;
  }
  return number;
}

export const mathsTable = (): number[] => MATHS.flatMap(n => (n === END ? [0x80, 0x80] : radix100(n)));
