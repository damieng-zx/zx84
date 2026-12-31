/**
 * MC6846 tests. Every expectation is worked out from Motorola's data sheet
 * (Microprocessors Data Manual, 1981): tables 1 to 8 and the text around them.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { MC6846 } from '@/cores/mc6846.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const CSR = 0, PCR = 1, DDR = 2, PDR = 3, TCR = 5, MSB = 6, LSB = 7;
let c: MC6846;

const setLatch = (n: number) => { c.write(MSB, n >> 8); c.write(LSB, n & 0xFF); };
/** Start the timer from reset with latch `n` and control `tcr`. */
function start(n: number, tcr: number): void { c.write(TCR, 1); setLatch(n); c.write(TCR, tcr); }
const flag = () => c.peek(CSR) & 1;
const counter = () => (c.peek(MSB) << 8) | c.peek(LSB);
/** The output after each of `n` clocks. */
function wave(n: number, step = () => c.advance(1)): string {
  let s = '';
  for (let i = 0; i < n; i++) { step(); s += c.cto ? 'H' : '_'; }
  return s;
}

beforeEach(() => { c = new MC6846(); c.reset(); });

describe('MC6846 reset', () => {
  it('leaves the port and the timer held, and the latch at its maximum', () => {
    expect([CSR, PCR, DDR, PDR, 4, TCR, MSB, LSB].map((r) => c.peek(r)))
      .toEqual([0, 0x80, 0, 0xFF, 0, 0x01, 0xFF, 0xFF]);
    c.advance(100_000);
    expect(counter()).toBe(0xFFFF);
  });

  it('ignores the direction and data registers until PCR bit 7 is cleared', () => {
    c.portInput = 0x00;
    c.write(DDR, 0xFF); c.write(PDR, 0x55);
    expect(c.pins).toBe(0);
    c.write(PCR, 0); c.write(DDR, 0xFF); c.write(PDR, 0x55);
    expect(c.pins).toBe(0x55);
  });

  it('PCR bit 7 clears the port and its two flags but not the timer flag', () => {
    c.write(PCR, 0x02); c.write(DDR, 0xFF); c.write(PDR, 0x55);
    c.setCP1(true);
    start(0, 0x02); c.advance(1);
    expect(c.peek(CSR)).toBe(3);
    c.write(PCR, 0x82);
    expect([c.peek(CSR), c.ddr, c.pdr, c.peek(PCR)]).toEqual([1, 0, 0, 0x82]);
  });
});

describe('MC6846 port', () => {
  beforeEach(() => c.write(PCR, 0));

  it('reads outputs from the register and inputs from the pins', () => {
    c.write(DDR, 0x0F); c.write(PDR, 0xA5); c.portInput = 0x3C;
    expect(c.read(PDR)).toBe(0x35);
  });

  it.each([['falling', 0x00, true], ['rising', 0x02, false]])('CP1 sets its flag on the %s edge only', (_n, pcr, idle) => {
    c.setCP1(idle);
    c.write(PCR, 0x80); c.write(PCR, pcr);
    c.setCP1(!idle);
    expect(c.peek(CSR)).toBe(2);
    c.write(PCR, 0x80); c.write(PCR, pcr);
    c.setCP1(idle);
    expect(c.peek(CSR)).toBe(0);
  });

  it('shows a flag whose interrupt is masked, and interrupts as soon as it is enabled', () => {
    c.write(PCR, 0x02);
    c.setCP1(true);
    expect([c.peek(CSR), c.irq]).toEqual([0x02, false]);
    c.write(PCR, 0x03);
    expect([c.peek(CSR), c.irq]).toEqual([0x82, true]);
  });

  it('clears CP1 on a port read only after the status was read with the flag set', () => {
    c.write(PCR, 0x03);
    c.read(CSR);           // seen clear: does not count
    c.setCP1(true);
    c.read(PDR);
    expect(c.irq).toBe(true);
    c.read(CSR); c.read(PDR);
    expect(c.irq).toBe(false);
  });

  it('clears CP2 on a port write as well, and keeps an edge that comes after the status read', () => {
    c.write(PCR, 0x18);    // CP2 input, rising, enabled
    c.setCP2(true);
    c.read(CSR);
    c.setCP2(false); c.setCP2(true);
    c.write(PDR, 0);
    expect(c.irq).toBe(true);
    c.read(CSR); c.write(PDR, 0);
    expect(c.irq).toBe(false);
  });

  it('latches the inputs on the first CP1 edge until the port is read', () => {
    c.write(PCR, 0x06);
    c.portInput = 0x11; c.setCP1(true);
    c.portInput = 0x22; c.setCP1(false); c.setCP1(true);
    expect(c.read(PDR)).toBe(0x11);
    expect(c.read(PDR)).toBe(0x22);
  });

  it('drives CP2 from PCR bit 3 as a programmable output', () => {
    c.write(PCR, 0x38); expect(c.cp2Level).toBe(true);
    c.write(PCR, 0x30); expect(c.cp2Level).toBe(false);
  });

  it('pulses CP2 low for a cycle after a port access in input/output acknowledge', () => {
    c.write(PCR, 0x28);
    expect(c.cp2Level).toBe(true);
    c.read(PDR); expect(c.cp2Level).toBe(false);
    c.advance(1); expect(c.cp2Level).toBe(true);
  });

  it('holds CP2 high while CP1 is waiting in interrupt acknowledge', () => {
    c.write(PCR, 0x22);
    expect(c.cp2Level).toBe(false);
    c.setCP1(true); expect(c.cp2Level).toBe(true);
    c.read(CSR); c.read(PDR); expect(c.cp2Level).toBe(false);
  });
});

describe('MC6846 timer', () => {
  it('times out every N + 1 clocks', () => {
    start(4, 0x02);
    const at: number[] = [];
    for (let t = 1; t <= 15; t++) {
      c.advance(1);
      if (flag()) { at.push(t); c.read(CSR); c.read(MSB); }
    }
    expect(at).toEqual([5, 10, 15]);
  });

  it('counts N, N - 1 ... 0 and then N again', () => {
    start(2, 0x02);
    const seen = [counter()];
    for (let i = 0; i < 4; i++) { c.advance(1); seen.push(counter()); }
    expect(seen).toEqual([2, 1, 0, 2, 1]);
  });

  it('gives the same count however the cycles are divided up', () => {
    start(6, 0x06); c.advance(1000);
    const whole = [counter(), c.peek(CSR)];
    start(6, 0x06); for (let i = 0; i < 125; i++) { c.advance(3); c.advance(5); }
    // 1000 / 8 = 125 clocks, 125 mod 7 = 6 of the way from 6: 0.
    expect([counter(), c.peek(CSR)]).toEqual(whole);
    expect(whole).toEqual([0, 1]);
  });

  it('divides by 8 with TCR bit 2', () => {
    start(12499, 0x46);
    c.advance(99_999); expect(c.irq).toBe(false);
    c.advance(1); expect(c.irq).toBe(true);
  });

  it('takes the high byte with the low one, not before', () => {
    start(0x1234, 0x02);
    c.write(MSB, 0x99);
    expect([c.latch, counter()]).toEqual([0x1234, 0x1234]);
    c.write(LSB, 0x01);
    expect([c.latch, counter()]).toEqual([0x9901, 0x9901]);
  });

  it.each([
    ['continuous, TCR4 clear', 0x02, 9], ['continuous, TCR4 set', 0x12, 95],
    ['cascaded single-shot', 0x22, 95], ['single-shot', 0x32, 95],
  ])('a latch write in %s mode leaves the counter at %#', (_n, tcr, expected) => {
    start(100, tcr); c.advance(5);
    setLatch(9);
    expect(counter()).toBe(expected);
  });

  it('uses a new latch at the next time-out in the modes that do not restart', () => {
    start(3, 0x12); c.advance(1);
    setLatch(9);
    c.advance(3);
    expect(counter()).toBe(9);
  });

  it('clears its flag on a counter read only after the status was read with it set', () => {
    start(9, 0x42); c.read(CSR);
    c.advance(10);
    c.read(MSB); expect(c.irq).toBe(true);
    c.read(CSR); c.read(LSB); expect(c.irq).toBe(true);
    c.read(MSB); expect(c.irq).toBe(false);
  });

  it('keeps a time-out that comes between the status read and the counter read', () => {
    start(9, 0x42);
    c.advance(10); c.read(CSR); c.advance(10); c.read(MSB);
    expect(c.irq).toBe(true);
  });

  it('is preset by TCR bit 0, which clears the flag and the output but not the latch', () => {
    start(2, 0x82); c.advance(4);
    expect([flag(), c.cto]).toEqual([1, true]);
    c.write(TCR, 0x83);
    expect([flag(), c.cto, counter(), c.latch]).toEqual([0, false, 2, 2]);
  });

  it('counts pulses on CTC, not E, with TCR bit 1 clear', () => {
    start(2, 0x00);
    c.advance(50); expect(counter()).toBe(2);
    c.pulseCTC(); expect(counter()).toBe(1);
    c.write(TCR, 0x02); c.pulseCTC(); expect(counter()).toBe(1);
  });
});

describe('MC6846 timer output', () => {
  it('starts low and toggles every N + 1 clocks in the continuous modes', () => {
    start(2, 0x92);
    expect(wave(10)).toBe('__HHH___HH');
  });

  it('is low with TCR bit 7 clear', () => {
    start(0, 0x12);
    expect(wave(4)).toBe('____');
  });

  it('is low for one clock, high for N, then low for good in single-shot mode', () => {
    // N = 3: the first clock ends the low T, the fourth is the time-out.
    start(3, 0xB2);
    expect(c.cto).toBe(false);
    expect(wave(12)).toBe('HHH_________');
  });

  it('takes TCR bit 7 at each time-out in cascaded single-shot mode', () => {
    start(1, 0xA2);
    expect(wave(4)).toBe('_HHH');
    c.write(TCR, 0x22);
    expect(wave(3)).toBe('H__');
  });
});

describe('MC6846 gate', () => {
  it('stops the continuous modes while high and restarts them when it falls', () => {
    start(9, 0x02); c.advance(3);
    c.setGate(true); c.advance(5); expect(counter()).toBe(6);
    c.setGate(false); expect(counter()).toBe(9);
  });

  it('does not stop a single-shot', () => {
    start(9, 0x32); c.setGate(true); c.advance(3);
    expect(counter()).toBe(6);
  });

  /** Fall, `low` cycles, rise, `high` cycles, fall. */
  function pulse(low: number, high: number): void {
    c.setGate(true); c.setGate(false); c.advance(low); c.setGate(true); c.advance(high);
  }

  // N = 9: a time-out after 10 clocks.
  it.each([
    ['period 9, looking for short ones', 0x0A, 4, 5, 1], ['period 10, looking for short ones', 0x0A, 4, 6, 0],
    ['period 9, looking for long ones', 0x2A, 4, 5, 0], ['period 10, looking for long ones', 0x2A, 4, 6, 1],
    ['pulse of 9, looking for short ones', 0x1A, 9, 20, 1], ['pulse of 10, looking for short ones', 0x1A, 10, 20, 0],
    ['pulse of 9, looking for long ones', 0x3A, 9, 20, 0], ['pulse of 10, looking for long ones', 0x3A, 10, 20, 1],
  ])('compares: %s', (_n, tcr, low, high, expected) => {
    start(9, tcr);
    pulse(low, high);
    c.setGate(false);
    expect(flag()).toBe(expected);
  });

  it('holds the counter in a pulse width comparison once the pulse is over', () => {
    start(9, 0x1A); pulse(4, 20);
    expect(counter()).toBe(5);
  });
});

it('goes on the same from a saved state', () => {
  c.write(PCR, 0x1F); c.write(DDR, 0x0F); c.write(PDR, 0xA5);
  c.portInput = 0x30; c.setCP1(true); c.portInput = 0x00;
  start(6, 0xC6); c.advance(60); c.read(CSR);
  const w = new StateWriter();
  w.section('CHIP', () => c.saveState(w));
  const copy = new MC6846();
  copy.loadState(new StateReader(w.finish()).section('CHIP'));
  const run = (x: MC6846) => {
    const out: unknown[] = [];
    for (let i = 0; i < 90; i++) { x.advance(3); out.push(x.cto, x.irq, x.peek(MSB), x.peek(LSB)); }
    out.push(x.read(PDR), x.read(PDR), x.read(MSB), x.read(CSR));
    return out;
  };
  expect(run(copy)).toEqual(run(c));
});
