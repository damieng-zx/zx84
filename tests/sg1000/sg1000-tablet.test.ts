/**
 * Terebi Oekaki's drawing tablet, used in the order the program uses it: choose the
 * axis at 6000, start with a write to A000, wait for bit 7 of 8000, read A000.
 */

import { describe, expect, it } from 'vitest';
import type { Sg1000Machine } from '@/machines/sg1000/sg1000-machine.ts';
import { IDLE, machineWith, rom } from './helpers.ts';

const TEREBI = rom(0x2000, { 0: IDLE, 0x13B3: 'annakmn' });

function measure(m: Sg1000Machine, axis: number): number {
  m.memory.writeByte(0x6000, axis);
  m.memory.writeByte(0xA000, 0);
  expect(m.memory.readByte(0x8000) & 0x80).toBe(0);
  return m.memory.readByte(0xA000);
}

describe('Terebi Oekaki tablet', () => {
  it('measures across and down, with the margins the program takes off', () => {
    const m = machineWith(TEREBI);
    m.memory.tablet!.moveTo(100, 50);
    expect(measure(m, 1)).toBe(97);
    expect(measure(m, 0)).toBe(78);
    m.memory.tablet!.moveTo(-5, 500);
    expect(measure(m, 1)).toBe(0);
    expect(measure(m, 0)).toBe(191 + 28);
  });

  it('has bit 0 low while the pen presses, and only for the first mouse button', () => {
    const m = machineWith(TEREBI);
    const mice = m.services.input.mice!;
    expect(m.memory.readByte(0x8000) & 1).toBe(1);
    mice.button(2, true, 'tablet');
    expect(m.memory.readByte(0x8000) & 1).toBe(1);
    mice.button(0, true, 'tablet');
    expect(m.memory.readByte(0x8000) & 1).toBe(0);
    mice.setMode(null);                             // the mouse is let go
    expect(m.memory.readByte(0x8000) & 1).toBe(1);
  });

  it('moves with the mouse, adding up movements of less than a pixel', () => {
    const m = machineWith(TEREBI);
    const start = measure(m, 1);
    for (let i = 0; i < 10; i++) m.services.input.mice!.motion(1, 0, 'tablet');
    expect(measure(m, 1)).toBe(start + 5);
  });

  it('is in that cartridge alone, and leaves its ROM where it was', () => {
    const m = machineWith(TEREBI);
    expect(m.memory.readByte(0x33B3)).toBe('a'.charCodeAt(0));
    const plain = machineWith(rom(0x2000, { 0: IDLE }));
    expect(plain.memory.tablet).toBeNull();
    plain.services.input.mice!.motion(9, 9, 'tablet');
    expect(plain.memory.readByte(0x8000)).toBe(IDLE[0]);
    m.ejectCartridge();
    expect(m.memory.tablet).toBeNull();
  });

  it('remembers the axis in a snapshot', async () => {
    const a = machineWith(TEREBI);
    a.memory.writeByte(0x6000, 1);
    const b = machineWith(null);
    b.start = async () => {};
    expect((await b.services.snapshots.apply(await a.services.snapshots.save('.sgstate'), 'x.sgstate')).ok).toBe(true);
    expect(b.memory.tablet!.measuresAcross).toBe(true);
  });
});
