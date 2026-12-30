/**
 * The plate along the back of a PET's case, under the monitor: the maker on the
 * left, the machine in the middle and what it is on the right, as photographs
 * of each have them. The 2001's is blue and the rest are black.
 */

import { For } from 'solid-js';
import { Maker } from '@/machines/shared/ui/cbm-keyboard/CbmBadge.tsx';
import type { PetModel } from '@/machines/pet/models.ts';

interface Plate {
  readonly name: 'PET' | 'CBM';
  readonly line: string;
  /** What it says on the right, in one line or two. */
  readonly kind: readonly string[];
}

const PLATES: Readonly<Record<PetModel, Plate>> = {
  pet2001: { name: 'PET', line: '2001 Series', kind: ['personal', 'computer'] },
  pet3032: { name: 'CBM', line: '2001 Series', kind: ['professional', 'computer'] },
  pet4032: { name: 'PET', line: 'Model 4032', kind: ['computer'] },
  pet8032: { name: 'CBM', line: 'Model 8032', kind: ['computer'] },
};

/** The width of a letter of `personal computer`. */
const LETTER = 9.6;

export const PET_PLATE_HEIGHT = 38;

export function PetPlate(props: { model: PetModel; width: number }) {
  const plate = () => PLATES[props.model];
  const middle = () => props.width / 2;
  /** Both lines start together, and the longer one ends as far in as the logo starts. */
  const kindX = () => props.width - 16 - LETTER * Math.max(...plate().kind.map((word) => word.length));
  return (
    <svg
      class="pet-plate" classList={{ 'pet-plate--blue': props.model === 'pet2001' }}
      viewBox={`0 0 ${props.width} ${PET_PLATE_HEIGHT}`} role="img"
      aria-label={`commodore ${plate().name} ${plate().line} ${plate().kind.join(' ')}`}
    >
      <rect class="pet-plate__back" x=".5" y=".5" width={props.width - 1} height={PET_PLATE_HEIGHT - 1} rx="2" />
      <Maker colour="currentColor" logoX={16} logo={19} x={39} width={122} middle={PET_PLATE_HEIGHT / 2} />
      <text class="pet-plate__name" x={middle()} y="22" text-anchor="middle" textLength="78" lengthAdjust="spacingAndGlyphs">{plate().name}</text>
      <text class="pet-plate__line" x={middle()} y="33" text-anchor="middle" textLength="72" lengthAdjust="spacingAndGlyphs">{plate().line}</text>
      <For each={plate().kind}>
        {(word, i) => (
          <text
            class="pet-plate__kind" x={kindX()} y={(plate().kind.length === 1 ? 23 : 16) + i() * 13}
            textLength={word.length * LETTER} lengthAdjust="spacingAndGlyphs"
          >{word}</text>
        )}
      </For>
    </svg>
  );
}
