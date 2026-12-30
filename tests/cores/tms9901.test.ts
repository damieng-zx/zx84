/**
 * TMS9901 against the TMS 9901 Programmable Systems Interface data manual
 * (July 1978): the CRU bit table, section 2.2 (interrupts), 2.3 (ports) and
 * 2.5 (the interval timer).
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { Tms9901 } from '@/cores/tms9901.ts';

let psi: Tms9901;
let low: number;

/** Load the clock register through CRU bits 1-14, as LDCR would. */
function loadClock(value: number): void {
  psi.write(0, 1);
  for (let bit = 0; bit < 14; bit++) psi.write(bit + 1, value >> bit);
}
function readClock(): number {
  let value = 0;
  for (let bit = 0; bit < 14; bit++) value |= psi.read(bit + 1) << bit;
  return value;
}

beforeEach(() => {
  psi = new Tms9901();
  low = 0;
  psi.lowPins = () => low;
  psi.reset();
});

describe('interrupts', () => {
  it('asks only for a low pin whose mask bit is 1', () => {
    low = 1 << 2;
    expect(psi.interruptRequested).toBe(false);
    psi.write(1, 1);
    expect(psi.interruptRequested).toBe(false);
    psi.write(2, 1);
    expect(psi.requests()).toBe(1 << 2);
    psi.write(2, 0);
    expect(psi.interruptRequested).toBe(false);
  });

  it('reads a pin whatever its mask, as the level on it', () => {
    low = (1 << 4) | (1 << 15);
    expect([3, 4, 5, 14, 15].map(bit => psi.read(bit))).toEqual([1, 0, 1, 1, 0]);
  });

  it('is all masked by a reset', () => {
    for (let bit = 1; bit < 16; bit++) psi.write(bit, 1);
    low = 0xFFFE;
    expect(psi.requests()).toBe(0xFFFE);
    psi.reset();
    expect(psi.interruptRequested).toBe(false);
  });
});

describe('ports', () => {
  it('are inputs until written, and outputs until a reset', () => {
    psi.portInput = () => 1;
    expect(psi.read(16)).toBe(1);
    psi.write(16, 0);
    expect(psi.read(16)).toBe(0);
    psi.write(16, 1);
    psi.portInput = () => 0;
    expect(psi.read(16)).toBe(1);
    psi.reset();
    expect(psi.read(16)).toBe(0);
  });

  it('go back to inputs when 0 is written to bit 15 in clock mode, and only then', () => {
    psi.portInput = () => 1;
    psi.write(18, 0);
    psi.write(15, 0);
    expect(psi.read(18)).toBe(0);
    psi.write(0, 1);
    psi.write(15, 1);
    expect(psi.read(18)).toBe(0);
    psi.write(15, 0);
    expect(psi.read(18)).toBe(1);
  });

  it('P7 to P15 are the pins of INT15 to INT7', () => {
    low = 1 << 7;
    expect(psi.read(31)).toBe(0);   // P15
    expect(psi.read(23)).toBe(1);   // P7
    psi.write(23, 0);               // drive P7 low
    expect(psi.read(15)).toBe(0);
    psi.write(31, 1);               // drive P15 high over the input
    expect(psi.read(7)).toBe(1);
  });

  it('tell the machine when a level may have changed', () => {
    let calls = 0;
    psi.onPorts = () => { calls++; };
    psi.write(20, 1);
    psi.write(2, 1);
    expect(calls).toBe(1);
  });
});

describe('the interval timer', () => {
  it('interrupts on level 3 every N × 64 clocks: 15,625 counts are 333.33 ms at 3 MHz', () => {
    loadClock(0x3D09);
    psi.write(0, 0);
    psi.write(3, 1);
    psi.tick(1_000_000 - 1);
    expect(psi.interruptRequested).toBe(false);
    psi.tick(1);
    expect(psi.requests()).toBe(1 << 3);
    psi.write(3, 1);
    psi.tick(1_000_000 - 1);
    expect(psi.interruptRequested).toBe(false);
    psi.tick(1);
    expect(psi.interruptRequested).toBe(true);
  });

  it('is cleared by writing mask 3 with either value; a 0 stops further ones as well', () => {
    loadClock(1);
    psi.write(0, 0);
    psi.write(3, 1);
    psi.tick(64);
    expect(psi.interruptRequested).toBe(true);
    psi.write(3, 0);
    psi.write(3, 1);
    expect(psi.interruptRequested).toBe(false);
    psi.write(3, 0);
    psi.tick(640);
    expect(psi.interruptRequested).toBe(false);
  });

  it('takes level 3 over from the INT3 pin while it runs', () => {
    psi.write(3, 1);
    low = 1 << 3;
    expect(psi.interruptRequested).toBe(true);
    loadClock(100);
    expect(psi.interruptRequested).toBe(false);
    loadClock(0);
    expect(psi.interruptRequested).toBe(true);
  });

  it('never asks when loaded with zero', () => {
    loadClock(0);
    psi.write(0, 0);
    psi.write(3, 1);
    psi.tick(64 * 0x4000 * 3);
    expect(psi.interruptRequested).toBe(false);
  });

  it('starts again from the register at every bit written', () => {
    loadClock(10);
    psi.write(0, 0);
    psi.write(3, 1);
    psi.tick(64 * 9);
    psi.write(0, 1);
    psi.write(1, 0);
    psi.write(0, 0);
    psi.tick(64 * 9);
    expect(psi.interruptRequested).toBe(false);
    psi.tick(64);
    expect(psi.interruptRequested).toBe(true);
  });

  it('is read as it stood when clock mode was entered', () => {
    loadClock(1000);
    psi.write(0, 0);
    psi.tick(64 * 10);
    psi.write(0, 1);
    psi.tick(64 * 10);
    expect(readClock()).toBe(990);
    psi.write(0, 0);
    psi.tick(64);
    psi.write(0, 1);
    expect(readClock()).toBe(979);
  });

  it('is left alone by RST2', () => {
    loadClock(5);
    psi.write(15, 0);
    psi.write(0, 0);
    psi.write(3, 1);
    psi.tick(64 * 5);
    expect(psi.interruptRequested).toBe(true);
  });
});

it('bit 0 reads the mode, and bit 15 in clock mode whether an interrupt is asked for', () => {
  expect(psi.read(0)).toBe(0);
  psi.write(2, 1);
  psi.write(0, 1);
  expect(psi.read(0)).toBe(1);
  expect(psi.read(15)).toBe(0);
  low = 1 << 2;
  expect(psi.read(15)).toBe(1);
});
