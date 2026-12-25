import { describe, expect, it } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { readPort } from '@/machines/sam-coupe/io.ts';
import { samCaps } from '@/machines/sam-coupe/ui/keyboard/layout.ts';

const caps = samCaps();

describe('SAM on-screen keyboard', () => {
  it('covers the 69 switches with shared pairs for Shift, Symbol and full stop', () => {
    const cells = caps.map(cap => cap.cells[0].join(','));
    expect(new Set(cells).size).toBe(69);
    const shared = caps.filter((_, i) => cells.indexOf(cells[i]) !== i);
    expect(shared.map(cap => cap.key).sort()).toEqual(['.', 'Shift', 'Symbol']);
  });

  it('drives the split matrix from cap legends including both sides of RDMSEL', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    const input = m.services.input;
    function press(label: string) {
      const [row, bit] = caps.find(cap => cap.label === label)!.cells[0];
      input.keyMatrix!.setKey(row, bit, true);
    }

    // interfaces.md gives these independent port examples.
    press('F9');
    expect(readPort(m, 0xfbf9, 0)).toBe(0x77);
    expect(readPort(m, 0xfbfe, 0) & 31).toBe(31);
    press('CNTRL');
    press('›');
    expect(readPort(m, 0xfffe, 0) & 31).toBe(0x0e);
    expect(readPort(m, 0x00fe, 0) & 31).toBe(31);
    input.releaseAll();
    press('RETURN');
    expect(readPort(m, 0xbffe, 0) & 31).toBe(30);
    expect(readPort(m, 0xfffe, 0) & 31).toBe(31);
    m.destroy();
  });

  it('temporarily replaces PC Shift with Symbol for less-than', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    const shift = { code: 'ShiftLeft', key: 'Shift', shift: true, ctrl: false, alt: false };
    const less = { ...shift, code: 'Comma', key: '<' };
    m.keyboard.keyDown(shift);
    m.keyboard.keyDown(less);
    expect(m.keyboard.scan(0xfe)).toBe(0xff);
    expect(m.keyboard.scan(0xfb)).toBe(0xfe); // Q
    expect(m.keyboard.scan(0x7f)).toBe(0xfd); // Symbol alone
    m.keyboard.keyUp(less);
    expect(m.keyboard.scan(0xfe)).toBe(0xfe);
    expect(m.keyboard.scan(0x7f)).toBe(0xff);
    m.destroy();
  });

  it('keeps the physical Page Up press independent of a pointer on F9', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 512);
    const input = m.services.input;
    const matrix = input.keyMatrix!;
    const page = { code: 'PageUp', key: 'PageUp', shift: false, ctrl: false, alt: false };
    input.keyDown(page);
    expect(matrix.rows[2]).toBe(0x7f);
    matrix.setKey(2, 7, true);
    matrix.setKey(2, 7, false);
    expect(readPort(m, 0xfbf9, 256)).toBe(0x7f);
    matrix.setKey(2, 7, true);
    input.keyUp(page);
    expect(readPort(m, 0xfbf9, 256)).toBe(0x7f);
    input.releaseAll();
    expect(readPort(m, 0xfbf9, 256)).toBe(0xff);
    m.destroy();
  });
});
