import type { SceneBox } from '@/ui/components/KeyboardScene.tsx';
import type { LatchCell } from '@/ui/keyboard/latch-keyboard.ts';
import { samKeyRows, type SamKey } from '../../keyboard.ts';

export interface SamCap {
  readonly key: SamKey;
  readonly label: string;
  readonly upper?: string;
  readonly style: 'main' | 'control' | 'function' | 'arrow' | 'return';
  readonly cells: readonly LatchCell[];
  readonly box: SceneBox;
}

const positions = new Map<SamKey, LatchCell>();
samKeyRows.forEach((row, r) => row.forEach((key, b) => positions.set(key, [r, b])));

// Five rows at 44 units per key. Return occupies the end of two rows.
// The two Shift, Symbol and full-stop caps share their respective contacts.
export function samCaps(): SamCap[] {
  const caps: SamCap[] = [];
  let x = 0, y = 0;
  function row(index: number, column = 0) {
    x = 46 + column * 44;
    y = 46 + index * 44;
  }
  function cap(key: SamKey, label: string, width = 1, style: SamCap['style'] = 'control', upper?: string) {
    const box = { x, y, width: width * 44 - 2, height: style === 'return' ? 86 : 42 };
    caps.push({ key, label, upper, style, cells: [positions.get(key)!], box });
    x += width * 44;
  }
  function letters(keys: readonly SamKey[], legends: string) {
    keys.forEach((key, i) => cap(key, key.toUpperCase(), 1, 'main', legends[i]?.trim()));
  }

  row(0);
  cap('Escape', 'ESC');
  letters(['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '+'], "!@#$%&'()~/*");
  cap('Delete', 'DELETE', 1.5);
  row(1);
  cap('Tab', 'TAB', 1.5);
  letters(['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '=', '"'], '<> []     _©');
  row(2);
  cap('CapsLock', 'CAPS', 1.75);
  letters(['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', ';', ':'], '   {}↑  £');
  row(1, 12.75);
  cap('Enter', 'RETURN', 1.75, 'return');
  row(3);
  cap('Shift', 'SHIFT', 2.25);
  letters(['z', 'x', 'c', 'v', 'b', 'n', 'm', ',', '.'], ' ?');
  cap('Inv', 'INV', 1, 'function', '\\');
  cap('Shift', 'SHIFT', 2.25);
  row(4);
  cap('Symbol', 'SYMBOL', 1.75);
  cap('Control', 'CNTRL', 1.5);
  cap(' ', '', 8, 'main');
  cap('Edit', 'EDIT', 1.5);
  cap('Symbol', 'SYMBOL', 1.75);

  const pad = [
    ['F7', 'F8', 'F9'], ['F4', 'F5', 'F6'], ['F1', 'F2', 'F3'],
  ] as const;
  pad.forEach((keys, i) => {
    row(i, 14.5);
    for (const key of keys) cap(key, key, 1, 'function');
  });
  row(3, 14.5);
  cap('F0', 'F0', 1, 'function');
  cap('ArrowUp', '⌃', 1, 'arrow');
  cap('.', '.', 1, 'function');
  row(4, 14.5);
  cap('ArrowLeft', '‹', 1, 'arrow');
  cap('ArrowDown', '⌄', 1, 'arrow');
  cap('ArrowRight', '›', 1, 'arrow');
  return caps;
}
