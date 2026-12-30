/**
 * Intel 8253 against its datasheet: the six modes' OUT timing, counts of zero,
 * BCD, the read/write formats and the latch.
 *
 * Expected counts come from the datasheet's timing diagrams, where a count of
 * N written before clock 1 is loaded on clock 1 and first decremented on 2.
 */

import { describe, expect, it } from 'vitest';
import { I8253 } from '@/cores/i8253.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** Control word for counter `n`: both bytes, binary unless `bcd`. */
const control = (n: number, mode: number, bcd = false, rw = 3): number => (n << 6) | (rw << 4) | (mode << 1) | (bcd ? 1 : 0);

function programmed(mode: number, count: number, bcd = false): I8253 {
  const pit = new I8253();
  pit.write(3, control(0, mode, bcd));
  pit.write(0, count & 0xFF);
  pit.write(0, count >> 8);
  return pit;
}

/** OUT after each of the next `clocks` clocks, as a string of 1s and 0s. */
function trace(pit: I8253, clocks: number): string {
  let s = '';
  for (let i = 0; i < clocks; i++) { pit.clock(0, 1); s += pit.out(0) ? '1' : '0'; }
  return s;
}

const read16 = (pit: I8253, n = 0): number => pit.read(n) | (pit.read(n) << 8);

describe('8253 mode 0, interrupt on terminal count', () => {
  it('raises OUT N + 1 clocks after the count is written, and leaves it up', () => {
    expect(trace(programmed(0, 4), 8)).toBe('00001111');
  });

  it('takes a count of 0 as 65,536', () => {
    const pit = programmed(0, 0);
    pit.clock(0, 65_536);
    expect(pit.out(0)).toBe(false);
    pit.clock(0, 1);
    expect(pit.out(0)).toBe(true);
  });

  it('takes a count of 0 as 10,000 in BCD', () => {
    const pit = programmed(0, 0, true);
    pit.clock(0, 10_000);
    expect(pit.out(0)).toBe(false);
    pit.clock(0, 1);
    expect(pit.out(0)).toBe(true);
  });

  it('counts on past zero: FFFF in binary, 9999 in BCD', () => {
    const binary = programmed(0, 2);
    binary.clock(0, 4);
    expect(read16(binary)).toBe(0xFFFF);
    const bcd = programmed(0, 2, true);
    bcd.clock(0, 4);
    expect(read16(bcd)).toBe(0x9999);
  });

  it('stops while GATE is low and carries on where it was', () => {
    const pit = programmed(0, 3);
    pit.clock(0, 2);
    pit.setGate(0, false);
    pit.clock(0, 50);
    expect([pit.out(0), read16(pit)]).toEqual([false, 2]);
    pit.setGate(0, true);
    expect(trace(pit, 2)).toBe('01');
  });

  it('drops OUT and stops as soon as half of a new count is written', () => {
    const pit = programmed(0, 1);
    pit.clock(0, 2);
    expect(pit.out(0)).toBe(true);
    pit.write(0, 5);
    expect(pit.out(0)).toBe(false);
    const stopped = pit.peek(0);
    pit.clock(0, 3);
    expect(pit.peek(0)).toBe(stopped);
    pit.write(0, 0);
    expect(trace(pit, 6)).toBe('000001');
  });
});

describe('8253 modes 1 to 5', () => {
  it('mode 1 is a one-shot of N clocks from GATE, retriggerable', () => {
    const pit = programmed(1, 3);
    pit.setGate(0, false);
    expect(trace(pit, 3)).toBe('111');
    pit.setGate(0, true);
    expect(trace(pit, 5)).toBe('00011');
    pit.setGate(0, false); pit.setGate(0, true);
    pit.clock(0, 2);
    pit.setGate(0, false); pit.setGate(0, true);
    expect(trace(pit, 4)).toBe('0001');
  });

  it('mode 2 is low for the last clock of every N', () => {
    expect(trace(programmed(2, 3), 10)).toBe('1101101101');
  });

  it('mode 2 picks up a new count at the end of the current period', () => {
    // The count is 4 when 2 is written: 3, 2, 1 (low), then 2, 1 (low), 2, 1.
    const pit = programmed(2, 5);
    pit.clock(0, 2);
    pit.write(0, 2); pit.write(0, 0);
    expect(trace(pit, 7)).toBe('1101010');
  });

  it('mode 2 forces OUT high while GATE is low, and starts a whole period after it', () => {
    const pit = programmed(2, 3);
    pit.clock(0, 3);
    expect(pit.out(0)).toBe(false);
    pit.setGate(0, false);
    expect(pit.out(0)).toBe(true);
    pit.clock(0, 7);
    pit.setGate(0, true);
    expect(trace(pit, 4)).toBe('1101');
  });

  it('mode 3 is a square wave, an odd count spending its extra clock high', () => {
    expect(trace(programmed(3, 4), 9)).toBe('110011001');
    expect(trace(programmed(3, 5), 11)).toBe('11100111001');
  });

  it('mode 4 strobes low for one clock, once', () => {
    expect(trace(programmed(4, 3), 7)).toBe('1110111');
    const pit = programmed(4, 3);
    pit.clock(0, 5);
    let low = 0;
    pit.onOut = (_n, level) => { if (!level) low++; };
    pit.clock(0, 200_000);
    expect(low).toBe(0);
  });

  it('mode 5 strobes N + 1 clocks after GATE rises', () => {
    const pit = programmed(5, 2);
    expect(trace(pit, 4)).toBe('1111');
    pit.setGate(0, false); pit.setGate(0, true);
    expect(trace(pit, 5)).toBe('11011');
  });

  it('decodes modes 6 and 7 as 2 and 3', () => {
    expect(trace(programmed(6, 3), 6)).toBe('110110');
    expect(trace(programmed(7, 4), 8)).toBe('11001100');
  });
});

describe('8253 bus', () => {
  it('holds a latched count while the counter runs, until both bytes are read', () => {
    const pit = programmed(2, 0x1234);
    pit.clock(0, 1);
    pit.write(3, 0x00);
    pit.clock(0, 0x35);
    pit.write(3, 0x00); // ignored: the first is still unread
    expect(read16(pit)).toBe(0x1234);
    expect(read16(pit)).toBe(0x11FF);
  });

  it('keeps a latch taken before a reload', () => {
    const pit = programmed(2, 3);
    pit.clock(0, 2);
    pit.write(3, 0x00);
    pit.clock(0, 2);
    expect(read16(pit)).toBe(2);
    expect(read16(pit)).toBe(3);
  });

  it('writes and reads one byte when told to', () => {
    const pit = new I8253();
    pit.write(3, control(1, 2, false, 2));
    pit.write(1, 0x40);
    pit.clock(1, 2);
    expect(pit.read(1)).toBe(0x3F);
    pit.write(3, control(1, 0, false, 1));
    pit.write(1, 0x05);
    pit.clock(1, 1);
    expect(pit.read(1)).toBe(0x05);
  });

  it('reads BCD counts as BCD', () => {
    const pit = programmed(2, 0x1000, true);
    pit.clock(0, 2);
    expect(read16(pit)).toBe(0x0999);
  });

  it('ignores the read-back command, which only the 8254 has', () => {
    const pit = programmed(2, 9);
    pit.clock(0, 1);
    pit.write(3, 0xC2);
    pit.clock(0, 2);
    expect(read16(pit)).toBe(7);
  });

  it('gives the same result for one long clock run as for single clocks', () => {
    for (let mode = 0; mode < 6; mode++) {
      const a = programmed(mode, 7), b = programmed(mode, 7);
      for (const pit of [a, b]) { pit.setGate(0, false); pit.setGate(0, true); }
      let edgesA = 0, edgesB = 0;
      a.onOut = () => { edgesA++; };
      b.onOut = () => { edgesB++; };
      a.clock(0, 1000);
      for (let i = 0; i < 1000; i++) b.clock(0, 1);
      expect([mode, a.debugState(0), edgesA]).toEqual([mode, b.debugState(0), edgesB]);
    }
  });

  it('names the clock of the next OUT change', () => {
    const pit = programmed(2, 10);
    expect(pit.clocksToEvent(0)).toBe(1);
    pit.clock(0, 1);
    expect(pit.clocksToEvent(0)).toBe(9);
    pit.clock(0, 9);
    expect([pit.out(0), pit.clocksToEvent(0)]).toEqual([false, 1]);
    pit.setGate(0, false);
    expect(pit.clocksToEvent(0)).toBe(Infinity);
  });

  it('restores mid-count, with half a count written and a latch held', () => {
    const pit = programmed(3, 9);
    pit.clock(0, 4);
    pit.write(3, 0x00);
    pit.write(0, 0x20);
    const w = new StateWriter();
    pit.saveState(w);
    const copy = new I8253();
    copy.loadState(new StateReader(w.finish()));
    for (const p of [pit, copy]) p.write(0, 0);
    expect(read16(copy)).toBe(read16(pit));
    expect(trace(copy, 100)).toBe(trace(pit, 100));
  });
});
