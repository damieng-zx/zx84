/**
 * The Thomsons' on-screen keyboards: every contact of the matrix under one cap,
 * and, where the ROMs are here, what each legend says against what the machine
 * types. The matrix is the technical manuals', from `thomson-support.ts`.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';
import {
  MO5_CAPS, MO5_COLUMNS, TO770_CAPS, TO770_COLUMNS, type ThomsonKeyDef,
} from '@/machines/thomson/ui/keyboard/layout.ts';
import { ThomsonOnScreenKeys } from '@/machines/thomson/ui/keyboard/pad.ts';
import { KEYS, MO5_ONLY, NAMED } from './thomson-support.ts';

const FRENCH: Record<string, string> = {
  End: 'RAZ', Enter: 'ENTR', ControlLeft: 'CNT', Tab: 'ACC', Escape: 'STOP', Home: '↰', Insert: 'INS', Delete: 'EFF',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', AltLeft: 'BASIC',
};
const plain = (s: string) => s.replace(/[.]/g, '').replace('É', 'E');

describe.each([
  { name: 'MO5', caps: MO5_CAPS, columns: MO5_COLUMNS, shifts: 1, named: [...NAMED, ...MO5_ONLY] },
  { name: 'TO7/70', caps: TO770_CAPS, columns: TO770_COLUMNS, shifts: 2, named: NAMED },
])('the $name keyboard', ({ caps, columns, shifts, named }) => {
  const at = (row: number, col: number) => caps.filter(({ cell }) => cell[0] === row && cell[1] === col);

  it('has every contact under one cap, and SHIFT under as many as the machine has', () => {
    for (const [row, col, ch] of KEYS) {
      const found = at(row, col);
      expect(found.map((k) => k.main), ch).toEqual([ch === '0' ? 'Ø' : ch === ' ' ? '' : ch.toUpperCase()]);
    }
    for (const [row, col, code] of named) {
      const found = at(row, col);
      expect(found, code).toHaveLength(1);
      expect(plain(found[0].main || found[0].accent || '').startsWith(FRENCH[code]), code).toBe(true);
    }
    expect(at(0, 0)).toHaveLength(shifts);
    expect(caps).toHaveLength(KEYS.length + named.length + shifts);
  });

  it('lays no cap over another, and none outside the keyboard', () => {
    for (let row = 0; row < 5; row++) {
      let end = 0;
      for (const cap of caps.filter((k) => k.row === row).sort((a, b) => a.x - b.x)) {
        expect(cap.x, cap.main).toBeGreaterThanOrEqual(end);
        end = cap.x + cap.span;
      }
      expect(end).toBeLessThanOrEqual(columns);
    }
  });
});

const file = (name: string) => join(process.cwd(), 'mcp', '.cache', 'thomson', name);
const read = (name: string) => new Uint8Array(readFileSync(file(name)));
const have = (...names: string[]) => names.every((name) => existsSync(file(name)));

const BASIC_KEY = [0, 1] as const, SHIFT_KEY = [0, 0] as const, ACC_KEY = [1, 6] as const;

function bootMo5() {
  const m = new Mo5Machine();
  m.loadROM(read('mo5.rom'));
  m.reset();
  m.runUntil(100);
  return m;
}
function bootTo770() {
  const m = new To770Machine();
  m.loadROM(read('to770.rom'));
  m.insertCartridge(read('to7-basic.rom'), '');
  m.reset();
  m.runUntil(100);
  m.typeText('1');
  m.runUntil(120);
  return m;
}

/** What pressing each cap types, held with another key or after it. */
function typed(boot: () => Mo5Machine | To770Machine, caps: readonly ThomsonKeyDef[], other: readonly [number, number] | null, after = false) {
  const m = boot();
  const push = (cells: readonly (readonly [number, number])[]) => {
    for (const [row, col] of cells) { m.keyboard.setCell(row, col, true); m.runUntil(2); }
    m.runUntil(4);
    for (const [row, col] of [...cells].reverse()) m.keyboard.setCell(row, col, false);
    m.runUntil(6);
  };
  const before = m.ocrScreenForMcp().replace(/_\s*$/, '').trimEnd();
  for (const cap of caps) {
    if (other && after) { push([other]); push([cap.cell]); } else push(other ? [other, cap.cell] : [cap.cell]);
  }
  const text = m.ocrScreenForMcp();
  m.destroy();
  return text.slice(before.length).replace(/_\s*$/, '').replace(/\n/g, '').trim();
}

const faces = [
  { name: 'MO5', caps: MO5_CAPS, boot: bootMo5, roms: ['mo5.rom'] },
  { name: 'TO7/70', caps: TO770_CAPS, boot: bootTo770, roms: ['to770.rom', 'to7-basic.rom'] },
];
for (const { name, caps, boot, roms } of faces) {
  describe.skipIf(!have(...roms))(`the ${name}'s legends, against what it types`, () => {
    it('types the upper symbols with SHIFT', () => {
      // Its accent waits for a letter, so Ø's prints nothing alone.
      const upper = caps.filter((k) => k.shift && k.main !== 'Ø');
      expect(upper).toHaveLength(16);
      expect(typed(boot, upper, SHIFT_KEY)).toBe(upper.map((k) => (k.shift === '^' ? '↑' : k.shift)).join(''));
    });

    it('types the accented letters after ACC', () => {
      const accented = caps.filter((k) => k.accent && k.accent !== 'ACC');
      expect(typed(boot, accented, ACC_KEY, true)).toBe('éèùçà');
    });
  });
}

describe('clicking the caps with one pointer', () => {
  const pad = (press: (row: number, col: number, down: boolean) => void) => {
    const down = new Set<string>();
    const keys = new ThomsonOnScreenKeys({
      isDown: (row, col) => down.has(`${row},${col}`),
      press: (row, col) => { down.add(`${row},${col}`); press(row, col, true); },
      release: (row, col) => { down.delete(`${row},${col}`); press(row, col, false); },
    });
    return { keys, down: () => [...down].sort() };
  };
  const cap = (main: string) => MO5_CAPS.find((k) => k.main === main)!.cell;
  const look = (name: ThomsonKeyDef['look']) => MO5_CAPS.find((k) => k.look === name)!.cell;

  it.each([['SHIFT', look('shift')], ['CNT', cap('CNT')], ['BASIC', look('basic')]])('holds %s for the next key only', (_name, held) => {
    const { keys, down } = pad(() => {});
    keys.press(held); keys.release(held);
    expect(down()).toEqual([String(held)]);
    keys.press(cap('A'));
    expect(down()).toEqual([String(held), String(cap('A'))].sort());
    keys.release(cap('A'));
    expect(down()).toEqual([]);
  });

  it('lets a latched key go on a second click, and does not latch ACC', () => {
    const { keys, down } = pad(() => {});
    for (let i = 0; i < 2; i++) { keys.press(look('shift')); keys.release(look('shift')); }
    expect(down()).toEqual([]);
    keys.press(cap('ACC')); keys.release(cap('ACC'));
    expect(down()).toEqual([]);
  });

  it.skipIf(!have('mo5.rom'))('types a word, a sign and an accent on the machine', () => {
    const m = bootMo5();
    const { keys } = pad((row, col, down) => m.keyboard.setCell(row, col, down));
    for (const cell of [look('basic'), cap('P'), look('shift'), cap('1'), cap('ACC'), cap('6'), cap('A')]) {
      keys.press(cell); m.runUntil(6); keys.release(cell); m.runUntil(6);
    }
    expect(m.ocrScreenForMcp()).toMatch(/PSET!éA/);
    m.destroy();
  });
});

describe.skipIf(!have('mo5.rom'))("the MO5's BASIC key", () => {
  // A few at a time, as a line is 40 characters.
  const words = MO5_CAPS.filter((k) => k.basic);
  const groups = Array.from({ length: Math.ceil(words.length / 6) }, (_, i) => words.slice(i * 6, i * 6 + 6));
  it('has a word on 53 caps', () => expect(words).toHaveLength(53));
  it.each(groups.map((group) => [group.map((k) => k.basic).join(' '), group] as const))('types %s', (said, group) => {
    expect(typed(bootMo5, group, BASIC_KEY)).toBe(said.replace(/ /g, ''));
  });
});
