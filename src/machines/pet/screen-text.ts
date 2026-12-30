/** The PET's text screen as text. */

import { cbmTextRows } from '@/machines/shared/cbm/screen-text.ts';
import { petTextChar } from '@/ocr/pet.ts';
import type { PetMachine } from './pet-machine.ts';

export function petScreenText(m: PetMachine): string {
  const { screen } = m.memory;
  const { columns, swappedCase } = m.board;
  const start = m.video.textStart * (columns / 40);
  return cbmTextRows(columns, m.video.textRows, (i) =>
    petTextChar(screen[(start + i) & (screen.length - 1)], m.video.lowerCase, swappedCase) ?? '#');
}
