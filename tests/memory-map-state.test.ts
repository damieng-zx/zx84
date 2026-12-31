import { describe, expect, it } from 'vitest';
import type { MemoryMapSnapshot } from '@/machines/machine.ts';
import { sameMemoryMap } from '@/state/debug-state.ts';

const map: MemoryMapSnapshot = {
  columns: ['Read', 'Write'],
  slots: [{ range: '0000-3FFF', read: 'ROM', write: 'RAM 0', flags: ['active'] }],
  registers: [{ name: 'Lock', value: 'N' }],
};

describe('Memory Layout refresh', () => {
  it('keeps the displayed rows when every label and flag matches', () => {
    expect(sameMemoryMap(map, structuredClone(map))).toBe(true);
  });

  it.each<[string, MemoryMapSnapshot | null]>([
    ['clear', null],
    ['headers', { ...map, columns: undefined }],
    ['slot count', { ...map, slots: [] }],
    ['range', { ...map, slots: [{ ...map.slots[0], range: '0000-1FFF' }] }],
    ['read bank', { ...map, slots: [{ ...map.slots[0], read: 'RAM 0' }] }],
    ['write bank', { ...map, slots: [{ ...map.slots[0], write: 'RAM 4' }] }],
    ['marker', { ...map, slots: [{ ...map.slots[0], flags: ['screen'] }] }],
    ['register count', { ...map, registers: [] }],
    ['register name', { ...map, registers: [{ name: 'Page', value: 'N' }] }],
    ['latch', { ...map, registers: [{ name: 'Lock', value: 'Y' }] }],
  ])('refreshes on a change to %s', (_, next) => {
    expect(sameMemoryMap(map, next)).toBe(false);
  });
});
