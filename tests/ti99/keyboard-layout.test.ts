/** The on-screen keyboard's caps against the keys that type their legends. */

import { describe, expect, it } from 'vitest';
import { Ti99Keyboard } from '@/machines/ti99/ti99-keyboard.ts';
import { TI99_COLUMNS, TI99_KEYS, TI99_ROWS, TI99_STRIP } from '@/machines/ti99/ui/keyboard/layout.ts';

const FCTN = '0.4', SHIFT = '0.5';
const ARROWS: Readonly<Record<string, string>> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' };

/** The switches closed once `press` has settled, modifiers first. */
function closed(press: (kb: Ti99Keyboard) => unknown): string[] {
  const kb = new Ti99Keyboard();
  press(kb);
  kb.frame();
  kb.frame();
  const out: string[] = [];
  for (let c = 0; c < 8; c++) for (let r = 0; r < 8; r++) if (kb.lowRows(c, false) & (1 << r)) out.push(`${c}.${r}`);
  return out;
}
const typing = (char: string) => closed((kb) => {
  const code = ARROWS[char];
  return code ? kb.keyDown({ code, key: code, shift: false, ctrl: false, alt: false }) : kb.charDown(char);
});

describe('the caps', () => {
  it('are 48, and only ALPHA LOCK is outside the matrix', () => {
    expect(TI99_KEYS.length).toBe(48);
    expect(TI99_KEYS.filter((key) => !key.cell).map((key) => key.main)).toEqual(['ALPHA\nLOCK']);
    expect(new Set(TI99_KEYS.map((key) => key.id)).size).toBe(48);
    // 41 keys that type, SHIFT, CTRL and FCTN: SHIFT is on two caps.
    expect(new Set(TI99_KEYS.flatMap((key) => (key.cell ? [key.cell.join('.')] : []))).size).toBe(46);
  });

  it.each(TI99_KEYS.filter((key) => key.main.length === 1).map((key) => [key.main, key] as const))(
    '%s closes the switch that types it, its shifted legend and the one on its front', (_, key) => {
      const cell = key.cell!.join('.');
      expect(typing(key.main === 'Ø' ? '0' : key.main.toLowerCase())).toEqual([cell]);
      // Column 0 holds the modifiers and = as well, so sort as the matrix does.
      if (key.shift) expect(typing(key.shift)).toEqual([SHIFT, cell].sort());
      if (key.front) expect(typing(key.front)).toEqual([FCTN, cell].sort());
    });

  it('do not overlap, and fill the face', () => {
    for (const a of TI99_KEYS) {
      for (const b of TI99_KEYS) {
        if (a !== b && a.row === b.row) expect(a.x + a.span <= b.x || b.x + b.span <= a.x, `${a.id} on ${b.id}`).toBe(true);
      }
    }
    expect(Math.min(...TI99_KEYS.map((key) => key.x))).toBe(0);
    expect(Math.max(...TI99_KEYS.map((key) => key.x + key.span))).toBe(TI99_COLUMNS);
    expect(new Set(TI99_KEYS.map((key) => key.row)).size).toBe(TI99_ROWS);
  });

  it('the strip names each number key and =', () => {
    expect(TI99_STRIP.length).toBe(TI99_KEYS.filter((key) => key.row === 0).length);
  });
});

describe('keys held on the screen', () => {
  it('close their own switch, and a modifier closes with them', () => {
    expect(closed((kb) => { kb.setCell(0, 4, true); kb.setCell(5, 2, true); })).toEqual([FCTN, '5.2']);
    expect(closed((kb) => { kb.setCell(0, 4, true); kb.setCell(0, 4, false); })).toEqual([]);
  });

  it('stay down when the same modifier is let go on the host', () => {
    expect(closed((kb) => {
      kb.setCell(0, 5, true);
      kb.keyDown({ code: 'ShiftLeft', key: 'Shift', shift: true, ctrl: false, alt: false });
      kb.keyUp({ code: 'ShiftLeft', key: 'Shift', shift: false, ctrl: false, alt: false });
    })).toEqual([SHIFT]);
  });
});
