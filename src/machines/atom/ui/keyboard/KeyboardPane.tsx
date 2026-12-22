/**
 * Acorn Atom on-screen keyboard: the machine's QWERTY deck on its black plate,
 * with the green ACORN ATOM badge beside the space bar.
 *
 * The deck itself is shared with the System machines (see
 * `@/ui/keyboard/AcornDeck.tsx`); this pane supplies the Atom's matrix driver.
 */

import { AcornDeck } from '@/ui/keyboard/AcornDeck.tsx';
import { StrokeText, type Alphabet } from '@/machines/shared/ui/stroke-lettering.tsx';
import { useAtomKeyboard } from './keyboard-common.tsx';
import { DECK_KEYS } from '@/ui/keyboard/deck-layout.ts';

/** Geometric capitals in one alphabet, 14 high; the first A leans into the word.
 *  Free ends run past the line, for `level` to trim. */
const LETTERS: Alphabet = {
  a: { d: 'M-2.14 17L10 0L12.43 17M4 9.6H11.2', width: 12 },
  A: { d: 'M-1.39 17L6.5 0L14.39 17M2.2 9.6H10.8', width: 13 },
  C: { d: 'M13 2.6A7 7 0 1 0 13 11.4', width: 13 },
  O: { d: 'M7 0A7 7 0 1 0 7 14A7 7 0 1 0 7 0Z', width: 14 },
  R: { d: 'M0 17V0H5A3.9 3.9 0 0 1 5 7.8H0M5 7.8L10.94 17', width: 9 },
  N: { d: 'M0 17V0L11 14V-3', width: 11 },
  T: { d: 'M0 0H10M5 0V17', width: 10 },
  M: { d: 'M-.64 17L3 0L8.5 11.5L14 0L17.64 17', width: 17 },
};

/** ACORN heavy and ATOM hairline, in green outline: 2.3 keys wide on the case. */
function AtomName() {
  return (
    <svg viewBox="0 0 135 17" role="img" aria-label="ACORN ATOM">
      <StrokeText text="aCORN" alphabet={LETTERS} x={1.5} y={1.5} scale={1} weight={2.7} tracking={3.6} level={[0, 14]} />
      <StrokeText text="ATOM" alphabet={LETTERS} x={78} y={1.5} scale={1} weight={1} tracking={1.6} level={[0, 14]} />
    </svg>
  );
}

export function KeyboardPane() {
  const keyboard = useAtomKeyboard(() => DECK_KEYS);
  return (
    <AcornDeck
      driver={keyboard}
      badge={<AtomName />}
      label="Acorn Atom keyboard"
    />
  );
}
