/** The 8243 against Intel's data sheet: ports 4 to 7, and write, OR, AND and read. */

import { describe, expect, it } from 'vitest';
import { I8243 } from '@/cores/i8243.ts';
import { Mcs48Expander } from '@/cores/mcs48.ts';

describe('Intel 8243', () => {
  it('leaves every port to the circuit until it is written', () => {
    const e = new I8243();
    e.readPins = port => port;
    expect([4, 5, 6, 7].map(p => e.pins(p))).toEqual([4, 5, 6, 7]);
    e.transfer(Mcs48Expander.Write, 6, 0x9);
    expect([4, 5, 6, 7].map(p => e.pins(p))).toEqual([4, 5, 9, 7]);
  });

  it('ORs and ANDs with what the port was last sent', () => {
    const e = new I8243();
    e.transfer(Mcs48Expander.Write, 5, 0b0101);
    e.transfer(Mcs48Expander.Or, 5, 0b0010);
    expect(e.pins(5)).toBe(0b0111);
    e.transfer(Mcs48Expander.And, 5, 0b1100);
    expect(e.pins(5)).toBe(0b0100);
  });

  it('lets go of a port that is read, and remembers its latch', () => {
    const e = new I8243();
    e.readPins = () => 0b0011;
    e.transfer(Mcs48Expander.Write, 7, 0b1000);
    expect(e.transfer(Mcs48Expander.Read, 7, 0)).toBe(0b0011);
    expect(e.pins(7)).toBe(0b0011);
    e.transfer(Mcs48Expander.Or, 7, 0b0001);
    expect(e.pins(7)).toBe(0b1001);
  });
});
