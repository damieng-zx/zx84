/**
 * 6532 RIOT. Expected values are from the Rockwell R6532 data sheet: its
 * interval-timer example (52 written at divide-by-8), its register table, and
 * its notes on the interrupt flags. The timer's return to its slow rate after a
 * read is from the transistor-level study cited in docs/plans/atari-2600.md.
 */

import { describe, expect, it } from 'vitest';
import { M6532 } from '@/cores/m6532.ts';

const TIM1T = 0x14, TIM8T = 0x15, TIM64T = 0x16, T1024T = 0x17;
const INTIM = 0x04, TIMINT = 0x05;
const FLAG = 0x80, PA7 = 0x40;

/** Cycle of the write in every timer test: not zero, so a stray absolute shows. */
const W = 1000;

function timer(reg: number, value: number): M6532 {
  const riot = new M6532();
  riot.powerOn();
  riot.write(reg, value, W);
  return riot;
}

describe('6532 timer', () => {
  it('follows the data sheet example: 52 at divide-by-8', () => {
    const riot = timer(TIM8T, 52);
    // One less than was written on the next cycle, then a step every 8.
    expect(riot.timerAt(W + 1)).toBe(51);
    expect(riot.timerAt(W + 8)).toBe(51);
    expect(riot.timerAt(W + 9)).toBe(50);
    // After 213 cycles 52 - 213/8 - 1 = 25.
    expect(riot.timerAt(W + 213)).toBe(25);
    // Zero for the last 8, then the flag at 52 x 8 + 1 = 417.
    expect(riot.timerAt(W + 409)).toBe(0);
    expect(riot.timerAt(W + 416)).toBe(0);
    expect(riot.peek(TIMINT, W + 416)).toBe(0);
    expect(riot.peek(TIMINT, W + 417)).toBe(FLAG);
    // $FF, and then every cycle.
    expect(riot.timerAt(W + 417)).toBe(0xFF);
    expect(riot.timerAt(W + 418)).toBe(0xFE);
    expect(riot.timerAt(W + 417 + 255)).toBe(0);
    expect(riot.timerAt(W + 417 + 256)).toBe(0xFF);
  });

  it.each([[TIM1T, 1], [TIM8T, 8], [TIM64T, 64], [T1024T, 1024]])('sets the flag N x P + 1 cycles after a write to %i', (reg, rate) => {
    for (const n of [0, 1, 255]) {
      const riot = timer(reg, n);
      expect(riot.peek(TIMINT, W + n * rate)).toBe(0);
      expect(riot.peek(TIMINT, W + n * rate + 1)).toBe(FLAG);
    }
  });

  it('gives the same answer however often it is looked at', () => {
    const often = timer(TIM64T, 3);
    for (let t = W; t < W + 700; t++) often.timerAt(t);
    expect(often.timerAt(W + 700)).toBe(timer(TIM64T, 3).timerAt(W + 700));
    // Flag at 193, so 700 is 507 fast counts from $FF: 255 - 507 mod 256.
    expect(often.timerAt(W + 700)).toBe((255 - 507) & 0xFF);
  });

  it('goes back to the slow rate when read after it expires, in step with the write', () => {
    const riot = timer(TIM64T, 1);              // flag at 65
    expect(riot.read(INTIM, W + 70)).toBe(0xFA); // $FF at 65, five counts on
    expect(riot.peek(TIMINT, W + 70)).toBe(0);
    // Slow steps fall 1, 65, 129 … after the write, whatever was read when.
    expect(riot.timerAt(W + 128)).toBe(0xFA);
    expect(riot.timerAt(W + 129)).toBe(0xF9);
    expect(riot.timerAt(W + 193)).toBe(0xF8);
  });

  it('keeps the flag when read on the cycle that sets it, and clears it on the next', () => {
    const riot = timer(TIM8T, 1);               // flag at 9
    expect(riot.read(INTIM, W + 9)).toBe(0xFF);
    expect(riot.peek(TIMINT, W + 9)).toBe(FLAG);
    expect(riot.read(INTIM, W + 10)).toBe(0xFE);
    expect(riot.peek(TIMINT, W + 10)).toBe(0);
  });

  it('does not clear the timer flag when the flags are read', () => {
    const riot = timer(TIM1T, 0);
    expect(riot.read(TIMINT, W + 5)).toBe(FLAG);
    expect(riot.read(TIMINT, W + 6)).toBe(FLAG);
  });

  it('clears the flag and starts again on a write', () => {
    const riot = timer(TIM1T, 0);
    riot.write(TIM8T, 10, W + 50);
    expect(riot.peek(TIMINT, W + 50)).toBe(0);
    expect(riot.timerAt(W + 51)).toBe(9);
    expect(riot.timerAt(W + 59)).toBe(8);
  });

  it('runs on through a reset', () => {
    const riot = timer(TIM8T, 52);
    riot.reset();
    expect(riot.timerAt(W + 213)).toBe(25);
  });

  it('asks for an interrupt only when A3 of the last timer access allowed it', () => {
    const riot = timer(TIM1T | 0x08, 4);
    expect(riot.irq(W + 4)).toBe(false);
    expect(riot.irq(W + 5)).toBe(true);
    riot.read(INTIM, W + 6);                     // clears the flag, and A3 = 0
    riot.write(TIM1T, 0, W + 7);
    expect(riot.irq(W + 9)).toBe(false);
    expect(riot.peek(TIMINT, W + 9)).toBe(FLAG); // the flag needs no enable
  });
});

describe('6532 ports', () => {
  it('reads port A at the pins: an output pulled low from outside reads low', () => {
    const riot = new M6532();
    riot.write(0, 0xFF, 0);
    riot.write(1, 0xF0, 0);
    riot.portAInput = 0x7E;
    expect(riot.read(0, 0)).toBe(0x7E);
    riot.write(0, 0x0F, 0);                      // outputs low; inputs ignore the register
    expect(riot.read(0, 0)).toBe(0x0E);
  });

  it('reads port B from its register where it is an output, whatever the pins do', () => {
    const riot = new M6532();
    riot.write(2, 0xA5, 0);
    riot.write(3, 0xF0, 0);
    riot.portBInput = 0x03;
    expect(riot.read(2, 0)).toBe(0xA3);
  });

  it('starts, and resets, with every line an input', () => {
    const riot = new M6532();
    riot.write(1, 0xFF, 0);
    riot.write(3, 0xFF, 0);
    riot.reset();
    expect([riot.read(1, 0), riot.read(3, 0)]).toEqual([0, 0]);
    expect([riot.read(0, 0), riot.read(2, 0)]).toEqual([0xFF, 0xFF]);
  });

  it('flags a falling edge on PA7 unless told rising, and clears it when the flags are read', () => {
    const riot = new M6532();
    riot.portAInput = 0x7F;
    expect(riot.read(TIMINT, 0)).toBe(PA7);
    expect(riot.read(TIMINT, 0)).toBe(0);
    riot.portAInput = 0xFF;                      // rising: not watched
    expect(riot.read(TIMINT, 0)).toBe(0);
    riot.write(0x05, 0, 0);                      // watch rising, no interrupt
    riot.portAInput = 0x7F;
    expect(riot.read(TIMINT, 0)).toBe(0);
    riot.portAInput = 0xFF;
    expect(riot.irq(0)).toBe(false);
    expect(riot.read(TIMINT, 0)).toBe(PA7);
  });

  it('sees PA7 edges the program makes itself', () => {
    const riot = new M6532();
    riot.write(0x06, 0, 0);                      // falling, with its interrupt
    riot.write(0, 0x00, 0);
    expect(riot.irq(0)).toBe(false);
    riot.write(1, 0x80, 0);                      // PA7 becomes an output, driven low
    expect(riot.irq(0)).toBe(true);
  });
});
