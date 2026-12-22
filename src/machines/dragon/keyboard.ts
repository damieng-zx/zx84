/** Dragon Data's wiring (Inside the Dragon, pp. 198–204). The first
 * two rows are digits and punctuation. Letters start on PA2. */
import { SamKeyboard, ENTER, type Cell, type CharKey } from '@/machines/shared/sam/keyboard.ts';

const physical: Record<string, Cell> = {
  ArrowUp: [5, 3], ArrowDown: [5, 4], ArrowLeft: [5, 5], ArrowRight: [5, 6],
  Backspace: [5, 5], Space: [5, 7], Enter: ENTER, NumpadEnter: ENTER,
  Home: [6, 1], Escape: [6, 2], Pause: [6, 2],
};

export const DRAGON_KEYS: Record<string, CharKey> = {};
for (const [row, legends] of ['01234567', '89:;,-./', '@ABCDEFG', 'HIJKLMNO', 'PQRSTUVW', 'XYZ'].entries()) {
  for (const [col, ch] of [...legends].entries()) {
    const cell: Cell = [row, col];
    DRAGON_KEYS[ch] = { cell, shift: false };
    if (row < 2) {
      const shifted = [' !"#$%&\'', '()*+<=>?'][row][col];
      if (shifted !== ' ') DRAGON_KEYS[shifted] = { cell, shift: true };
    } else if (ch !== '@') physical['Key' + ch] = cell;
  }
}
DRAGON_KEYS[' '] = { cell: physical.Space, shift: false };
DRAGON_KEYS['^'] = { cell: physical.ArrowUp, shift: false };
DRAGON_KEYS['_'] = { cell: physical.ArrowUp, shift: true };
DRAGON_KEYS['['] = { cell: physical.ArrowDown, shift: true };
DRAGON_KEYS[']'] = { cell: physical.ArrowRight, shift: true };
DRAGON_KEYS['\\'] = { cell: physical.Home, shift: true };

export class DragonKeyboard extends SamKeyboard {
  constructor() { super(physical, DRAGON_KEYS); }
}
