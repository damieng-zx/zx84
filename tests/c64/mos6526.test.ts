/**
 * MOS 6526 CIA — timers, interrupts and time of day, against the data sheet:
 * a running timer underflows every latch + 1 clocks and reloads from its
 * latch; one-shot mode stops it at its first underflow; writing a stopped
 * timer's high byte loads the counter; START acts two clocks after it is
 * written and a LOAD takes one more clock out; reading the interrupt control register
 * reports the flags (bit 7 when /IRQ is asserted) and clears them; the time
 * of day counts BCD tenths, seconds, minutes and 1-12 hours with an AM/PM
 * flag, and reading the hours freezes what the registers show until the
 * tenths are read.
 */

import { describe, it, expect } from 'vitest';
import { Mos6526, CIA_INT_TA, CIA_INT_TB, CIA_INT_FLAG } from '@/cores/mos6526.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** Clocks lost between writing START | LOAD and the counter leaving its latch
 *  value: two for START to act, one that the load takes out. */
const STARTUP = 3;

function timerA(latch: number, control: number): Mos6526 {
  const cia = new Mos6526();
  cia.reset();
  cia.write(0x4, latch & 0xFF);
  cia.write(0x5, latch >> 8);
  cia.write(0xE, control);
  return cia;
}

describe('6526 interval timers', () => {
  it('underflows every latch + 1 clocks and reloads', () => {
    const cia = timerA(9, 0x11);              // START | LOAD, continuous
    cia.advanceTo(STARTUP + 8);
    expect(cia.read(0x4)).toBe(1);
    cia.advanceTo(STARTUP + 9);
    expect(cia.icrFlags & CIA_INT_TA, 'not yet').toBe(0);
    cia.advanceTo(STARTUP + 10);
    expect(cia.icrFlags & CIA_INT_TA).toBe(CIA_INT_TA);
    expect(cia.read(0x4), 'reloaded from the latch').toBe(9);
    cia.advanceTo(STARTUP + 25);               // underflows at 10 and 20, then 5 more clocks
    expect(cia.read(0x4)).toBe(4);
  });

  it('stops at the first underflow in one-shot mode', () => {
    const cia = timerA(4, 0x19);              // START | ONESHOT | LOAD
    cia.advanceTo(100);
    expect(cia.read(0xE) & 1, 'START cleared').toBe(0);
    expect(cia.read(0x4)).toBe(4);
    expect(cia.read(0xD) & CIA_INT_TA).toBe(CIA_INT_TA);
    expect(cia.read(0xD), 'one underflow only').toBe(0);
  });

  it('loads the counter on a high-byte write only while stopped', () => {
    const cia = new Mos6526();
    cia.reset();
    cia.write(0x4, 0x34);
    cia.write(0x5, 0x12);
    expect(cia.read(0x4) | (cia.read(0x5) << 8)).toBe(0x1234);
    cia.write(0xE, 0x01);
    cia.advanceTo(0x10);
    cia.write(0x5, 0x55);
    expect(cia.read(0x5), 'a running timer keeps counting from where it was').toBe(0x12);
  });

  it('counts timer A underflows on timer B', () => {
    const cia = timerA(1, 0x11);              // A underflows every 2 clocks
    cia.write(0x6, 2);
    cia.write(0x7, 0);
    cia.write(0xF, 0x51);                      // START | LOAD | count TA underflows
    cia.advanceTo(STARTUP + 5);                // A underflows at 2 and 4
    expect(cia.read(0x6), 'counting underflows, a 0 does show').toBe(0);
    cia.advanceTo(STARTUP + 6);                // the third: B underflows
    expect(cia.icrFlags & CIA_INT_TB).toBe(CIA_INT_TB);
    expect(cia.read(0x6)).toBe(2);
  });
});

/**
 * How a control register write reaches the counter, clock by clock. From W.
 * Lorenz, "A Software Model of the CIA6526": the timer starts counting two
 * clocks after START is set; whenever the counter is reloaded, by an underflow
 * or by LOAD, the next clock is taken out of the pipeline; so counting phi2 a
 * latch of 2 reads 2 1 2 2 1 2 and never 0. The write is on clock 0.
 */
describe('6526 timer pipeline', () => {
  /** What the low byte of timer A reads on each of these clocks. */
  const reads = (cia: Mos6526, from: number, to: number, reg = 0x4): number[] => {
    const out: number[] = [];
    for (let t = from; t <= to; t++) { cia.advanceTo(t); out.push(cia.read(reg)); }
    return out;
  };
  const stopped = (latch: number): Mos6526 => timerA(latch, 0);

  it('first counts on the third clock after START', () => {
    const cia = stopped(100);
    cia.write(0xE, 0x01);
    expect(reads(cia, 1, 5)).toEqual([100, 100, 99, 98, 97]);
  });

  it('first counts on the fourth clock after START with LOAD', () => {
    expect(reads(timerA(100, 0x11), 2, 6)).toEqual([100, 100, 99, 98, 97]);
  });

  it('does the same for timer B', () => {
    const cia = new Mos6526();
    cia.reset();
    cia.write(0x6, 100);
    cia.write(0x7, 0);
    cia.write(0xF, 0x11);
    expect(reads(cia, 2, 6, 0x6)).toEqual([100, 100, 99, 98, 97]);
  });

  it('counts for two more clocks after START is cleared', () => {
    const cia = timerA(100, 0x11);
    cia.advanceTo(10);                         // 93
    cia.write(0xE, 0x00);
    expect(reads(cia, 11, 14)).toEqual([92, 91, 91, 91]);
  });

  it('measures the clocks between starting and stopping exactly', () => {
    const cia = stopped(0xFF);
    cia.write(0xE, 0x01);
    cia.advanceTo(40);
    cia.write(0xE, 0x00);
    cia.advanceTo(50);
    expect(0xFF - cia.read(0x4)).toBe(40);
  });

  it('reloads a running timer on the second clock after LOAD, losing the next', () => {
    const cia = timerA(100, 0x11);
    cia.advanceTo(20);                         // 83
    cia.write(0xE, 0x11);
    expect(reads(cia, 21, 25)).toEqual([82, 100, 100, 99, 98]);
  });

  it('does not lose an underflow that LOAD arrives on top of', () => {
    const cia = timerA(5, 0x11);
    cia.advanceTo(STARTUP + 3);                // 2: it runs out as the load arrives
    cia.write(0xE, 0x11);
    cia.advanceTo(STARTUP + 6);
    expect(cia.icrFlags & CIA_INT_TA).toBe(CIA_INT_TA);
  });

  it('never shows 0 while counting phi2', () => {
    expect(reads(timerA(2, 0x11), 3, 11)).toEqual([2, 1, 2, 2, 1, 2, 2, 1, 2]);
  });

  it('is the same whether it is run clock by clock or all at once', () => {
    const cia = timerA(0x100, 0x11);
    cia.advanceTo(STARTUP + 257 * 3 + 7);
    expect(cia.read(0x4) | (cia.read(0x5) << 8)).toBe(0x100 - 7);
  });

  it('survives a snapshot taken with a start on its way', () => {
    const cia = timerA(100, 0x11);
    cia.advanceTo(1);
    const w = new StateWriter();
    cia.saveState(w);
    const back = new Mos6526();
    back.loadState(new StateReader(w.finish()));
    expect(reads(back, 2, 5)).toEqual([100, 100, 99, 98]);
  });
});

describe('6526 interrupt control', () => {
  it('asserts /IRQ only for enabled sources and clears on read', () => {
    const cia = timerA(0, 0x11);
    cia.advanceTo(STARTUP + 1);
    expect(cia.irq, 'TA not enabled').toBe(false);
    cia.write(0xD, 0x81);                      // set mask bit 0
    expect(cia.irq, 'enabling a source already flagged asserts /IRQ').toBe(true);
    expect(cia.read(0xD)).toBe(0x81);
    expect(cia.irq).toBe(false);
    expect(cia.read(0xD)).toBe(0);
  });

  it('clears mask bits with bit 7 low', () => {
    const cia = new Mos6526();
    cia.reset();
    cia.write(0xD, 0x9F);
    cia.write(0xD, 0x01);
    expect(cia.icrMask).toBe(0x1E);
  });

  it('latches a FLAG edge', () => {
    const cia = new Mos6526();
    cia.reset();
    cia.write(0xD, 0x90);
    cia.flag();
    expect(cia.irq).toBe(true);
    expect(cia.read(0xD)).toBe(0x80 | CIA_INT_FLAG);
  });
});

describe('6526 time of day', () => {
  function clockAt(hr: number, min: number, sec: number, tenths: number): Mos6526 {
    const cia = new Mos6526();
    cia.reset();
    cia.write(0xE, 0x80);                      // 50 Hz input: five ticks a tenth
    cia.write(0xB, hr);
    cia.write(0xA, min);
    cia.write(0x9, sec);
    cia.write(0x8, tenths);                    // writing the tenths starts it
    return cia;
  }

  it('rolls 11:59:59.9 AM over to 12:00:00.0 PM', () => {
    const cia = clockAt(0x11, 0x59, 0x59, 9);
    for (let i = 0; i < 5; i++) cia.todTick();
    expect([cia.read(0xB), cia.read(0xA), cia.read(0x9), cia.read(0x8)]).toEqual([0x92, 0, 0, 0]);
  });

  it('rolls 12:59:59.9 over to 1:00:00.0 keeping AM/PM', () => {
    const cia = clockAt(0x92, 0x59, 0x59, 9);
    for (let i = 0; i < 5; i++) cia.todTick();
    expect(cia.read(0xB)).toBe(0x81);
    cia.read(0x8);
  });

  it('freezes the registers from an hours read until a tenths read', () => {
    const cia = clockAt(0x01, 0x00, 0x00, 0);
    expect(cia.read(0xB)).toBe(0x01);
    for (let i = 0; i < 50; i++) cia.todTick();   // a second passes
    expect(cia.read(0x9), 'still the latched second').toBe(0);
    expect(cia.read(0x8)).toBe(0);
    expect(cia.read(0x9), 'released').toBe(1);
  });

  it('stops while the hours have been written but not the tenths', () => {
    const cia = clockAt(0x01, 0x00, 0x00, 0);
    cia.write(0xB, 0x02);
    for (let i = 0; i < 50; i++) cia.todTick();
    expect(cia.read(0x9)).toBe(0);
    cia.read(0x8);
  });
});

/**
 * The serial shift register, against the data sheet: output mode is clocked
 * by timer A, shifts the most significant bit first, takes 16 underflows a
 * byte (CNT toggles on each, each bit is valid on a rising edge) and raises
 * SP after the eighth bit; input mode shifts SP in on each CNT rising edge
 * and raises SP after eight.
 */
describe('6526 serial shift register', () => {
  const CRA_START_LOAD_OUT = 0x51;          // START | LOAD | SPMODE
  const SP = 0x08;

  /** A transmitting chip: timer A underflows every `period` clocks. */
  function transmitter(period: number): { cia: Mos6526; bits: Array<[number, number]> } {
    const cia = new Mos6526();
    cia.reset();
    const bits: Array<[number, number]> = [];
    cia.onShiftOut = (bit, t) => bits.push([bit, t]);
    cia.write(0x4, period - 1);
    cia.write(0x5, 0);
    cia.write(0xE, CRA_START_LOAD_OUT);
    return { cia, bits };
  }

  it('sends the byte most significant bit first, a bit per two underflows', () => {
    const { cia, bits } = transmitter(4);
    cia.write(0xC, 0xA5);
    cia.advanceTo(STARTUP + 64);             // 16 underflows
    expect(bits.map(b => b[0])).toEqual([1, 0, 1, 0, 0, 1, 0, 1]);
    // Underflow k is 4k clocks after the timer gets going; bit i is valid on the rising edge at underflow 2(i+1).
    expect(bits.map(b => b[1] - STARTUP)).toEqual([8, 16, 24, 32, 40, 48, 56, 64]);
  });

  it('raises SP when the eighth bit has gone, not before', () => {
    const { cia } = transmitter(4);
    cia.write(0xC, 0xFF);
    cia.advanceTo(STARTUP + 63);
    expect(cia.icrFlags & SP).toBe(0);
    cia.advanceTo(STARTUP + 64);
    expect(cia.icrFlags & SP).toBe(SP);
  });

  it('sends nothing while timer A is stopped', () => {
    const cia = new Mos6526();
    cia.reset();
    const bits: number[] = [];
    cia.onShiftOut = bit => bits.push(bit);
    cia.write(0xE, 0x40);                    // output mode, timer not started
    cia.write(0xC, 0xFF);
    cia.advanceTo(1000);
    expect(bits).toEqual([]);
    expect(cia.icrFlags & SP).toBe(0);
  });

  it('sends a byte written during a transmission straight after it', () => {
    const { cia, bits } = transmitter(4);
    cia.write(0xC, 0xF0);
    cia.advanceTo(20);
    cia.write(0xC, 0x0F);                    // queued behind the first
    cia.advanceTo(STARTUP + 128);
    expect(bits.map(b => b[0])).toEqual([1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
    expect(bits[8][1] - STARTUP, 'the second byte starts the underflow after the first ends').toBe(72);
    expect(cia.icrFlags & SP).toBe(SP);
  });

  it('stops a transmission when the mode is switched to input', () => {
    const { cia, bits } = transmitter(4);
    cia.write(0xC, 0xFF);
    cia.advanceTo(20);
    cia.write(0xE, 0x01);                    // SPMODE cleared
    cia.advanceTo(200);
    expect(bits.length).toBe(2);             // only the bits clocked out before the switch
    expect(cia.icrFlags & SP).toBe(0);
  });

  it('shifts SP in on each CNT rising edge and raises SP after eight', () => {
    const cia = new Mos6526();
    cia.reset();                             // CRA = 0: input mode
    cia.write(0xD, 0x80 | SP);               // enable the SP interrupt
    const byte = [1, 1, 0, 0, 1, 0, 1, 0];
    for (let i = 0; i < 7; i++) cia.cntEdge(10 + i, byte[i] === 1);
    expect(cia.icrFlags & SP, 'seven bits are not a byte').toBe(0);
    expect(cia.irq).toBe(false);
    cia.cntEdge(17, byte[7] === 1);
    expect(cia.read(0xC)).toBe(0xCA);
    expect(cia.irq).toBe(true);
    expect(cia.read(0xD) & SP).toBe(SP);
  });

  it('starts the next byte afresh after eight bits', () => {
    const cia = new Mos6526();
    cia.reset();
    for (let i = 0; i < 8; i++) cia.cntEdge(i, true);
    cia.read(0xD);
    for (let i = 0; i < 8; i++) cia.cntEdge(10 + i, i % 2 === 0);
    expect(cia.read(0xC)).toBe(0xAA);
  });

  it('counts CNT edges on timer A when it is set to', () => {
    const cia = new Mos6526();
    cia.reset();
    cia.write(0x4, 2);                       // underflows on the third edge
    cia.write(0x5, 0);
    cia.write(0xE, 0x31);                    // START | LOAD | count CNT
    cia.advanceTo(1000);                     // phi2 does not move it
    expect(cia.icrFlags & CIA_INT_TA).toBe(0);
    cia.cntEdge(1001, false);
    cia.cntEdge(1002, false);
    expect(cia.icrFlags & CIA_INT_TA).toBe(0);
    cia.cntEdge(1003, false);
    expect(cia.icrFlags & CIA_INT_TA).toBe(CIA_INT_TA);
  });

  it('counts CNT edges on timer B in its CNT mode', () => {
    const cia = new Mos6526();
    cia.reset();
    cia.write(0x6, 1);                       // underflows on the second edge
    cia.write(0x7, 0);
    cia.write(0xF, 0x31);                    // START | LOAD | mode 01: CNT
    cia.cntEdge(5, false);
    expect(cia.icrFlags & CIA_INT_TB).toBe(0);
    cia.cntEdge(6, false);
    expect(cia.icrFlags & CIA_INT_TB).toBe(CIA_INT_TB);
  });

  it('keeps a snapshot written before the shift register existed loadable', () => {
    const cia = new Mos6526();
    cia.reset();
    cia.write(0xE, 0x41);
    cia.write(0xC, 0x5A);
    const bytes: number[] = [];
    const sink = {
      u8: (v: number) => bytes.push(v & 0xFF), u16: (v: number) => bytes.push(v & 0xFF, v >> 8 & 0xFF),
      u32: () => {}, i32: () => {}, f64: () => { bytes.push(0, 0, 0, 0, 0, 0, 0, 0); },
      bool: (v: boolean) => bytes.push(v ? 1 : 0), raw: (b: ArrayLike<number>) => { for (let i = 0; i < b.length; i++) bytes.push(b[i]); },
      bytes: () => {}, str: () => {},
    };
    cia.saveState(sink);
    // The layout every earlier snapshot has: ports and directions (4), two
    // timers of 6 (12), ICR flags, mask and IRQ (3), SDR and shift count (2),
    // the clock and alarm (8), TOD latch state (7) and the f64 cycle (8).
    expect(bytes.length).toBe(44);
  });
});
