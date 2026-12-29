import { describe, it, expect } from 'vitest';
import { shiftIntoView } from '@/ui/components/menu-position.ts';

describe('shiftIntoView', () => {
  it('leaves a menu that fits where it is', () => {
    expect(shiftIntoView(100, 400, 768)).toBe(0);
    expect(shiftIntoView(100, 760, 768)).toBe(0);   // exactly at the 8px gap
  });

  it('moves an overflowing menu up to leave an 8px gap', () => {
    // The library's Language flyout in a 768px window: 1031 has to become 760.
    expect(shiftIntoView(615, 1031, 768)).toBe(271);
  });

  it('keeps the top of a menu taller than the window in view', () => {
    expect(shiftIntoView(300, 1300, 768)).toBe(292);   // top lands on 8, not above it
  });

  it('never moves a menu down', () => {
    expect(shiftIntoView(2, 900, 768)).toBe(0);
  });
});
