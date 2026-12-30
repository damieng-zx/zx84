/**
 * The thin capitals and figures of both consoles, built on circles: every key
 * legend, and MICROPROCESSOR, MAGNAVOX and POWER on the Odyssey²'s case. Drawn
 * from the photographs named in `scene-geometry.ts` and `case-branding.tsx`.
 *
 * 100 units tall. Free ends run past the line, for `level` to trim.
 */

import type { Alphabet } from '@/machines/shared/ui/stroke-lettering.tsx';

const CIRCLE = 'M50 0A50 50 0 1 1 49.9 0Z';

export const ROUND: Alphabet = {
  A: { d: 'M-4.2 110L42 0L88.2 110M14 68H70', width: 84 },
  B: { d: 'M0 48V0H28A24 24 0 0 1 28 48H0M28 48H32A26 26 0 0 1 32 100H0V48', width: 58 },
  C: { d: 'M88 18A50 50 0 1 0 88 82', width: 88 },
  D: { d: 'M0 0H26A50 50 0 0 1 26 100H0Z', width: 76 },
  E: { d: 'M48 0H0V100H48M0 50H44', width: 48 },
  F: { d: 'M46 0H0V110M0 50H42', width: 46 },
  G: { d: 'M88 18A50 50 0 1 0 100 54H56', width: 100 },
  H: { d: 'M0 -10V110M66 -10V110M0 50H66', width: 66 },
  I: { d: 'M0 -10V110', width: 0 },
  J: { d: 'M46 -10V74A23 26 0 0 1 0 74', width: 46 },
  K: { d: 'M0 -10V110M68.6 -10L4 56M22 38L70 110', width: 63 },
  L: { d: 'M0 -10V100H44', width: 44 },
  M: { d: 'M-0.9 110L9 0L46 90L83 0L92.9 110', width: 92 },
  N: { d: 'M0 110V0L66 100V-10', width: 66 },
  O: { d: CIRCLE, width: 100 },
  P: { d: 'M0 110V0H30A27 27 0 0 1 30 54H0', width: 57 },
  Q: { d: `${CIRCLE}M46 78Q62 66 72 82T100 92`, width: 100 },
  R: { d: 'M0 110V0H30A26 26 0 0 1 30 52H0M28 52L62 110', width: 57 },
  S: { d: 'M48 18Q42 0 25 0Q2 0 2 24Q2 43 26 49Q52 55 52 76Q52 100 26 100Q4 100 0 80', width: 52 },
  T: { d: 'M0 0H56M28 0V110', width: 56 },
  U: { d: 'M0 -10V68A31 32 0 0 0 62 68V-10', width: 62 },
  V: { d: 'M-4.2 -10L42 100L88.2 -10', width: 84 },
  W: { d: 'M-3.2 -10L30 100L62 0L94 100L127.2 -10', width: 124 },
  X: { d: 'M-6.6 -10L72.6 110M72.6 -10L-6.6 110', width: 66 },
  Y: { d: 'M-6 -10L34 52L74 -10M34 52V110', width: 68 },
  Z: { d: 'M2 0H60L0 100H62', width: 62 },
  0: { d: CIRCLE, width: 100 },
  1: { d: 'M0 0H20V110', width: 20 },
  2: { d: 'M1 30A29 29 0 1 1 53 46L2 100H61', width: 60 },
  3: { d: 'M4 0H56L27 38A31 31 0 1 1 0 80', width: 58 },
  4: { d: 'M50 110V0L0 74H66', width: 66 },
  5: { d: 'M54 0H14L7 46Q18 36 30 36A32 32 0 1 1 0 80', width: 62 },
  6: { d: 'M46 -6L7 52M32 36A32 32 0 1 1 31.9 36Z', width: 64 },
  7: { d: 'M0 0H58L16.6 110', width: 58 },
  8: { d: 'M31 0A24 24 0 1 1 30.9 0ZM31 48A26 26 0 1 1 30.9 48Z', width: 62 },
  9: { d: 'M32 0A32 32 0 1 1 31.9 0ZM57 48L18 106', width: 64 },
  '?': { d: 'M0 26A27 26 0 1 1 40 48Q28 55 28 70M28 92V102', width: 55 },
  // A full stop, half way up the key.
  '.': { d: 'M-1 50H1', width: 0 },
  '+': { d: 'M0 50H100M50 0V100', width: 100, tall: true },
  '−': { d: 'M0 50H104', width: 104 },
  '×': { d: 'M8 12L84 88M84 12L8 88', width: 92, tall: true },
  '÷': { d: 'M0 50H100M50 6V18M50 82V94', width: 100 },
  '=': { d: 'M0 32H100M0 68H100', width: 100 },
};
