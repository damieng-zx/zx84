/**
 * MOS 6522 VIA: the shift register, CA2/CB2 output pins, PB7 on port-B reads,
 * the datasheet timer model and the per-cycle `tick()` path.
 *
 * Expected values are worked out by hand from the Rockwell R6522 / Synertek
 * SY6522 data sheets, at the whole-cycle grain `tick()` documents: a tick ends
 * a φ2 cycle, the caller does that cycle's register access first, so the
 * access cycle's own tick is tick 1. Where the sheet leaves a sub-cycle choice
 * open the core documents the choice (marked UNVERIFIED there) and these tests
 * pin it so it cannot drift silently. Two values come from real hardware
 * instead: Vectrex_EMU's CPU timing cart, photographed on a Vectrex, reads
 * T1 and the SR flag at known cycle offsets after starting them (the
 * 'measured on a Vectrex' tests).
 */

import { describe, it, expect } from 'vitest';
import {
  M6522, VIA_IFR_SR, VIA_IFR_T1, VIA_IFR_T2, VIA_IFR_ANY,
} from '@/cores/m6522.ts';
import { StateWriter, StateReader } from '@/machines/shared/state-io.ts';

function ticks(via: M6522, n: number): void {
  for (let i = 0; i < n; i++) via.tick();
}

/** CB2 level after each of `n` ticks, as 0/1. */
function cb2Trace(via: M6522, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) { via.tick(); out.push(via.cb2Out ? 1 : 0); }
  return out;
}

/** The tick numbers (1-based) on which `mask` became set in IFR, clearing it
 *  after each so the next time-out shows. */
function flagTicks(via: M6522, mask: number, n: number): number[] {
  const out: number[] = [];
  for (let t = 1; t <= n; t++) {
    via.tick();
    if (via.ifr & mask) { out.push(t); via.write(13, mask); }
  }
  return out;
}

// ACR shift-register modes (bits 4-2).
const ACR_SR_IN_T2 = 1 << 2;
const ACR_SR_IN_PHI2 = 2 << 2;
const ACR_SR_IN_CB1 = 3 << 2;
const ACR_SR_FREE_T2 = 4 << 2;
const ACR_SR_OUT_T2 = 5 << 2;
const ACR_SR_OUT_PHI2 = 6 << 2;
const ACR_SR_OUT_CB1 = 7 << 2;

describe('m6522 SR - shift out under φ2 (110, the Vectrex BLANK)', () => {
  it('shifts MSB first, one bit every 2 cycles, starting the cycle after the write', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0x5A);                 // 0101 1010
    // Bit k appears at tick 2k; tick 1 (the write cycle) still shows the idle
    // high level. Each bit lasts 2 ticks; after bit 8 the line holds.
    expect(cb2Trace(via, 20)).toEqual([
      1,
      0, 0, 1, 1, 0, 0, 1, 1,
      1, 1, 0, 0, 1, 1, 0, 0,
      0, 0, 0,
    ]);
  });

  it('sets the SR flag two cycles after the 8th bit appears, not before', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0xFF);
    ticks(via, 17);                      // 8th bit at tick 16, 8th CB1 rise at 17
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    via.tick();                          // tick 18
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it("'datasheet': the SR flag comes with the 8th CB1 rise, tick 17 (measured on a Vectrex)", () => {
    // The cart writes $FF to SR in mode 110 and reads IFR 13..18 cycles after
    // the write: bit 2 is clear at 16 and set at 17. A read k cycles after
    // the write sees ticks 1..k.
    const via = new M6522({ timerModel: 'datasheet' });
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0xFF);
    ticks(via, 16);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    via.tick();                          // tick 17
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it('rotates: after 8 shifts out the register holds its original value', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0x5A);
    ticks(via, 18);
    expect(via.peek(10)).toBe(0x5A);
  });

  it('holds the last bit on CB2 with no further edges once the 8 bits are out', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0x01);                 // bit 8 = 1, bits 1-7 = 0
    ticks(via, 18);
    expect(via.cb2Out).toBe(true);
    let edges = 0;
    via.onCb2Change = () => { edges++; };
    ticks(via, 200);
    expect(edges).toBe(0);
    expect(via.cb2Out).toBe(true);
  });

  it('a write mid-shift restarts the 8-bit count and clears the flag', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0x00);
    ticks(via, 5);
    via.write(10, 0x00);                 // restart
    ticks(via, 17);                      // the first write's tick 18 has passed
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    via.tick();                          // tick 18 after the second write
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it('reading or writing SR clears the SR flag', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0xAA);
    ticks(via, 18);
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
    via.read(10);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    ticks(via, 18);                      // the read restarted a full byte
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
    via.write(10, 0x00);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
  });

  it('raises IRQ through IER bit 2', () => {
    const via = new M6522();
    via.write(14, VIA_IFR_ANY | VIA_IFR_SR);
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0x00);
    ticks(via, 17);
    expect(via.irq).toBe(false);
    via.tick();
    expect(via.irq).toBe(true);
  });

  it('the batched addCycles path reaches the same state at the same count', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(10, 0x5A);
    via.addCycles(17);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    expect(via.cb2Out).toBe(false);      // bit 8 of 0x5A
    via.addCycles(1);
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it('owns CB2: a PCR manual-low does not pull the line while the SR drives it', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_PHI2);
    via.write(12, 0xC0);                 // CB2 manual low
    expect(via.cb2Out).toBe(true);
    via.write(0, 0x00);                  // ORB write: no handshake either
    expect(via.cb2Out).toBe(true);
  });
});

describe('m6522 SR - the other modes', () => {
  it('000 disabled: SR is a plain register, nothing shifts, no flag', () => {
    const via = new M6522();
    via.write(10, 0x00);
    ticks(via, 100);
    expect(via.peek(10)).toBe(0x00);
    expect(via.cb2Out).toBe(true);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
  });

  it('010 shift in under φ2: samples CB2 on each rising CB1 (odd ticks 3..17)', () => {
    const via = new M6522();
    via.write(11, ACR_SR_IN_PHI2);
    via.read(10);                        // start (SR = 0)
    const bits = [1, 0, 1, 1, 0, 1, 0, 0]; // 0xB4, first bit lands in bit 7
    for (let t = 1; t <= 17; t++) {
      if (t >= 3 && (t & 1)) via.setCB2(bits[(t - 3) >> 1] === 1);
      via.tick();
      if (t === 15) expect(via.peek(10)).toBe(0x5A); // 7 bits in: 1011010
    }
    expect(via.peek(10)).toBe(0xB4);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    via.tick();
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it('101 shift out at T2 rate: N+2 cycles per CB1 half, so a bit every 2(N+2)', () => {
    const via = new M6522();
    via.write(8, 0x00);                  // T2L-L = 0: half period 2
    via.write(11, ACR_SR_OUT_T2);
    via.write(10, 0x7F);                 // bit 1 = 0, bit 2 = 1
    ticks(via, 2);
    expect(via.cb2Out).toBe(true);
    via.tick();                          // tick 3: first falling edge
    expect(via.cb2Out).toBe(false);
    ticks(via, 3);                       // tick 6
    expect(via.cb2Out).toBe(false);
    via.tick();                          // tick 7: bit 2
    expect(via.cb2Out).toBe(true);
    ticks(via, 26);                      // tick 33: 8th rising edge
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    via.tick();                          // tick 34
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it('001 shift in at T2 rate: 8 bits take 8 x 2(N+2) cycles', () => {
    const via = new M6522();
    via.write(8, 0x02);                  // T2L-L = 2: half period 4
    via.write(11, ACR_SR_IN_T2);
    via.setCB2(true);
    via.read(10);
    ticks(via, 64);                      // rising edges at 9, 17, ..., 57: 7 bits
    expect(via.peek(10)).toBe(0x7F);
    via.tick();                          // tick 65: 8th
    expect(via.peek(10)).toBe(0xFF);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    via.tick();
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it('100 free-runs at the T2 rate, recirculating, and never sets the flag', () => {
    const via = new M6522();
    via.write(14, VIA_IFR_ANY | VIA_IFR_SR);
    via.write(8, 0x01);                  // T2L-L = 1: a bit every 6 cycles
    via.write(10, 0x0F);                 // 0000 1111
    via.write(11, ACR_SR_FREE_T2);
    const edges: Array<[number, boolean]> = [];
    let t = 0;
    via.onCb2Change = (level) => { edges.push([t, level]); };
    for (t = 1; t <= 80; t++) via.tick();
    // Four 0s then four 1s, repeating: an edge every 4 bits = 24 cycles. The
    // first bit at tick 4 is the documented start (selection + N+2).
    expect(edges).toEqual([[4, false], [28, true], [52, false], [76, true]]);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    expect(via.irq).toBe(false);
  });

  it('111 shift out on external CB1: a bit per falling edge, flag per 8, keeps shifting', () => {
    const via = new M6522();
    via.setCB1(true);                    // clock idles high
    via.write(11, ACR_SR_OUT_CB1);
    via.write(10, 0xC0);                 // 1100 0000
    const out: number[] = [];
    const pulse = (): void => { via.setCB1(false); out.push(via.cb2Out ? 1 : 0); via.setCB1(true); };
    for (let i = 0; i < 7; i++) pulse();
    expect(via.ifr & VIA_IFR_SR).toBe(0);
    pulse();
    expect(out).toEqual([1, 1, 0, 0, 0, 0, 0, 0]);
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
    via.write(13, VIA_IFR_SR);
    pulse();                             // the 9th bit is bit 1 again
    expect(out[8]).toBe(1);
    for (let i = 0; i < 7; i++) pulse();
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it('011 shift in on external CB1: CB2 sampled on each rising edge', () => {
    const via = new M6522();
    via.setCB1(true);
    via.write(11, ACR_SR_IN_CB1);
    via.read(10);
    const bits = [0, 0, 1, 1, 1, 1, 0, 0]; // 0x3C
    for (const b of bits) {
      via.setCB1(false);
      via.setCB2(b === 1);
      via.setCB1(true);
    }
    expect(via.peek(10)).toBe(0x3C);
    expect(via.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
  });

  it('timers ignore an external-clock mode: nothing shifts on ticks alone', () => {
    const via = new M6522();
    via.write(11, ACR_SR_OUT_CB1);
    via.write(10, 0x00);
    ticks(via, 100);
    expect(via.cb2Out).toBe(true);
    expect(via.ifr & VIA_IFR_SR).toBe(0);
  });
});

describe('m6522 CA2/CB2 output pins', () => {
  it('input modes leave the lines undriven (reported high)', () => {
    const via = new M6522();
    expect(via.ca2Out).toBe(true);
    expect(via.cb2Out).toBe(true);
  });

  it('manual modes: 110 drives low, 111 drives high', () => {
    const via = new M6522();
    via.write(12, 0xCC);                 // CA2 110, CB2 110
    expect(via.ca2Out).toBe(false);
    expect(via.cb2Out).toBe(false);
    via.write(12, 0xEE);                 // CA2 111, CB2 111
    expect(via.ca2Out).toBe(true);
    expect(via.cb2Out).toBe(true);
    via.write(12, 0xCE);                 // CA2 111, CB2 110
    expect(via.ca2Out).toBe(true);
    expect(via.cb2Out).toBe(false);
  });

  it('reports each manual edge once through the change callbacks', () => {
    const via = new M6522();
    const ca2: boolean[] = [];
    const cb2: boolean[] = [];
    via.onCa2Change = (l) => ca2.push(l);
    via.onCb2Change = (l) => cb2.push(l);
    via.write(12, 0xCC);
    via.write(12, 0xCC);                 // no change, no callback
    via.write(12, 0xEE);
    expect(ca2).toEqual([false, true]);
    expect(cb2).toEqual([false, true]);
  });

  it('CA2 pulse (101): low for the one cycle following an ORA write', () => {
    const via = new M6522();
    via.write(12, 0x0A);
    via.write(1, 0x55);
    expect(via.ca2Out).toBe(false);
    via.tick();                          // end of the access cycle
    expect(via.ca2Out).toBe(false);
    via.tick();                          // end of the following cycle
    expect(via.ca2Out).toBe(true);
  });

  it('CA2 pulse also follows an ORA read, but not reg 15 (no handshake)', () => {
    const via = new M6522();
    via.write(12, 0x0A);
    via.read(1);
    expect(via.ca2Out).toBe(false);
    ticks(via, 2);
    expect(via.ca2Out).toBe(true);
    via.write(15, 0x00);
    via.read(15);
    expect(via.ca2Out).toBe(true);
  });

  it('CB2 pulse (101) follows an ORB write but not an ORB read', () => {
    const via = new M6522();
    via.write(12, 0xA0);
    via.read(0);
    expect(via.cb2Out).toBe(true);
    via.write(0, 0x12);
    expect(via.cb2Out).toBe(false);
    via.tick();
    expect(via.cb2Out).toBe(false);
    via.tick();
    expect(via.cb2Out).toBe(true);
  });

  it('a pulse inside one addCycles batch still reports both edges', () => {
    const via = new M6522();
    const seen: boolean[] = [];
    via.onCb2Change = (l) => seen.push(l);
    via.write(12, 0xA0);
    via.write(0, 0x00);
    via.addCycles(4);
    expect(seen).toEqual([false, true]);
  });

  it('CA2 handshake (100): low on an ORA read, high on the active CA1 edge only', () => {
    const via = new M6522();
    via.write(12, 0x08);                 // CA2 100, CA1 active on the negative edge
    via.read(1);
    expect(via.ca2Out).toBe(false);
    ticks(via, 50);
    expect(via.ca2Out).toBe(false);      // no timeout: waits for CA1
    via.setCA1(true);                    // positive: not the active edge
    expect(via.ca2Out).toBe(false);
    via.setCA1(false);                   // negative: data taken
    expect(via.ca2Out).toBe(true);
  });

  it('CB2 handshake (100): low on an ORB write, high on the active CB1 edge', () => {
    const via = new M6522();
    via.write(12, 0x90);                 // CB2 100, CB1 active on the positive edge
    via.write(0, 0xFF);
    expect(via.cb2Out).toBe(false);
    via.setCB1(true);
    expect(via.cb2Out).toBe(true);
  });
});

describe('m6522 PB7', () => {
  it('pb7OnRead: a port-B read shows T1 output, not ORB bit 7, while ACR7 is set', () => {
    const via = new M6522({ pb7OnRead: true });
    via.write(2, 0xFF);                  // DDRB all out
    via.write(0, 0x80);                  // ORB bit 7 = 1
    via.write(11, 0x80);                 // T1 one-shot, PB7 output
    via.write(4, 0x03);
    via.write(5, 0x00);                  // load: PB7 low
    expect(via.read(0) & 0x80).toBe(0);
    via.addCycles(4);                    // legacy time-out at N+1
    expect(via.read(0) & 0x80).toBe(0x80);
    via.write(0, 0x00);                  // ORB bit 7 no longer reaches the pin
    expect(via.read(0) & 0x80).toBe(0x80);
    via.write(11, 0x00);                 // ACR7 off: ORB owns PB7 again
    expect(via.read(0) & 0x80).toBe(0);
  });

  it('default construction keeps the old read (ORB bit 7) for existing machines', () => {
    const via = new M6522();
    via.write(2, 0xFF);
    via.write(0, 0x80);
    via.write(11, 0x80);
    via.write(4, 0x03);
    via.write(5, 0x00);                  // PB7 (T1) low
    expect(via.read(0) & 0x80).toBe(0x80);
  });

  it('portBOut is the driven pins with PB7 from T1 under ACR7', () => {
    const via = new M6522();
    via.write(2, 0x0F);                  // low nibble out
    via.write(0, 0x05);
    expect(via.portBOut).toBe(0xF5);     // inputs undriven: high
    via.write(11, 0x80);
    via.write(4, 0x03);
    via.write(5, 0x00);                  // PB7 low
    expect(via.portBOut).toBe(0x75);
  });

  it('reports PB7 edges through onPb7Change', () => {
    const via = new M6522({ timerModel: 'datasheet' });
    const seen: Array<[number, boolean]> = [];
    let t = 0;
    via.onPb7Change = (l) => seen.push([t, l]);
    via.write(11, 0xC0);                 // free-run + PB7
    via.write(4, 0x03);
    via.write(5, 0x00);                  // pb7 already low at reset: no edge
    for (t = 1; t <= 15; t++) via.tick();
    // Free-run time-outs at N+2 = 5, then every N+2 = 5.
    expect(seen).toEqual([[5, true], [10, false], [15, true]]);
  });
});

describe('m6522 T1 timer models', () => {
  it("'legacy' (default) is unchanged: counter N-k after k ticks, flag at N+1", () => {
    const via = new M6522();
    via.write(4, 0x05);
    via.write(5, 0x00);
    via.tick();
    expect(via.t1Counter).toBe(4);
    ticks(via, 4);
    expect(via.t1Counter).toBe(0);
    expect(via.ifr & VIA_IFR_T1).toBe(0);
    via.tick();                          // tick 6 = N+1
    expect(via.ifr & VIA_IFR_T1).toBe(VIA_IFR_T1);
  });

  it("'datasheet' one-shot: holds N, counts to 0, $FFFF with the flag at N+2, then the latch", () => {
    const via = new M6522({ timerModel: 'datasheet' });
    via.write(4, 0x05);
    via.write(5, 0x00);
    const seen: number[] = [];
    for (let k = 1; k <= 6; k++) { via.tick(); seen.push(via.t1Counter); }
    expect(seen).toEqual([5, 4, 3, 2, 1, 0]);
    expect(via.ifr & VIA_IFR_T1).toBe(0);
    via.tick();                          // tick 7 = N+2
    expect(via.t1Counter).toBe(0xFFFF);
    expect(via.ifr & VIA_IFR_T1).toBe(VIA_IFR_T1);
    via.tick();                          // tick 8: reloads the latch
    expect(via.t1Counter).toBe(5);
    via.tick();
    expect(via.t1Counter).toBe(4);
  });

  it("'datasheet' T1 matches a Vectrex: $10 shows flag and PB7 18 cycles after the write, not 17", () => {
    // Vectrex_EMU's CPU timing cart: T1 loaded with $10 (ACR7 set, PB7 low),
    // IFR read 16..19 cycles after the T1C-H write: 00 00 40 40; port B read
    // 17..19 cycles after: PB7 0, 1, 1. A read k cycles after sees ticks 1..k.
    const via = new M6522({ timerModel: 'datasheet', pb7OnRead: true });
    via.write(11, 0x80);
    via.write(4, 0x10);
    via.write(5, 0x00);
    ticks(via, 17);
    expect(via.ifr & VIA_IFR_T1).toBe(0);
    expect(via.read(0) & 0x80).toBe(0);
    via.tick();                          // tick 18 = N+2
    expect(via.ifr & VIA_IFR_T1).toBe(VIA_IFR_T1);
    expect(via.read(0) & 0x80).toBe(0x80);
  });

  it('a one-shot times out once: the reloaded count sets no second flag', () => {
    const via = new M6522({ timerModel: 'datasheet' });
    via.write(4, 0x02);
    via.write(5, 0x00);
    expect(flagTicks(via, VIA_IFR_T1, 40)).toEqual([4]);
  });

  it('N = 0 edge: the flag comes 2 ticks after the load', () => {
    const ds = new M6522({ timerModel: 'datasheet' });
    ds.write(4, 0x00);
    ds.write(5, 0x00);
    ds.tick();
    expect(ds.t1Counter).toBe(0);
    expect(ds.ifr & VIA_IFR_T1).toBe(0);
    ds.tick();
    expect(ds.t1Counter).toBe(0xFFFF);
    expect(ds.ifr & VIA_IFR_T1).toBe(VIA_IFR_T1);
  });

  it('free-run period is N+2', () => {
    const ds = new M6522({ timerModel: 'datasheet' });
    ds.write(11, 0x40);
    ds.write(4, 0x03);
    ds.write(5, 0x00);
    expect(flagTicks(ds, VIA_IFR_T1, 16)).toEqual([5, 10, 15]);
  });

  it('PB7 one-shot: low on the load, high on the time-out tick', () => {
    const ds = new M6522({ timerModel: 'datasheet' });
    ds.write(11, 0x80);
    ds.write(4, 0x05);
    ds.write(5, 0x00);
    ticks(ds, 6);
    expect(ds.pb7).toBe(false);
    ds.tick();                           // tick 7
    expect(ds.pb7).toBe(true);
  });

  it('reloading T1C-H while the counter shows $FFFF restarts cleanly', () => {
    const via = new M6522({ timerModel: 'datasheet' });
    via.write(4, 0x01);
    via.write(5, 0x00);
    ticks(via, 3);                       // tick 3 = N+2: $FFFF + flag
    expect(via.t1Counter).toBe(0xFFFF);
    via.write(4, 0x04);
    via.write(5, 0x00);                  // clears the flag, holds 4
    expect(via.ifr & VIA_IFR_T1).toBe(0);
    via.tick();
    expect(via.t1Counter).toBe(4);       // the pending latch reload was dropped
  });

  it('the batched path matches tick() in the exact models', () => {
    const via = new M6522({ timerModel: 'datasheet' });
    via.write(4, 0x05);
    via.write(5, 0x00);
    via.addCycles(6);
    expect(via.t1Counter).toBe(0);
    expect(via.ifr & VIA_IFR_T1).toBe(0);
    via.addCycles(1);
    expect(via.ifr & VIA_IFR_T1).toBe(VIA_IFR_T1);
  });
});

describe('m6522 T2 in the exact models', () => {
  it('holds N, counts to 0, $FFFF with the flag at N+2, then carries on down', () => {
    {
      const via = new M6522({ timerModel: 'datasheet' });
      via.write(8, 0x04);
      via.write(9, 0x00);
      const seen: number[] = [];
      for (let k = 1; k <= 5; k++) { via.tick(); seen.push(via.t2Counter); }
      expect(seen).toEqual([4, 3, 2, 1, 0]);
      expect(via.ifr & VIA_IFR_T2).toBe(0);
      via.tick();
      expect(via.t2Counter).toBe(0xFFFF);
      expect(via.ifr & VIA_IFR_T2).toBe(VIA_IFR_T2);
      via.tick();
      expect(via.t2Counter).toBe(0xFFFE);
    }
  });
});

describe('m6522 snapshot state', () => {
  it('the base block layout is unchanged: 26 bytes, nothing more read back', () => {
    const via = new M6522();
    const w = new StateWriter();
    via.saveState(w);
    w.u8(0xAB);                          // what a machine writes next
    const bytes = w.finish();
    expect(bytes.length).toBe(27);
    const r = new StateReader(bytes);
    new M6522().loadState(r);
    expect(r.u8()).toBe(0xAB);
  });

  it('base + extended round-trips a VIA mid-shift and mid-timer', () => {
    const a = new M6522({ timerModel: 'datasheet' });
    a.write(11, 0x80 | ACR_SR_OUT_PHI2);   // PB7 one-shot + SR mode 110
    a.write(4, 0x0A);
    a.write(5, 0x00);
    a.write(10, 0x5A);
    ticks(a, 7);                         // bits 1-3 out, CB1 mid-cycle
    const w = new StateWriter();
    a.saveState(w);
    a.saveExtendedState(w);
    const b = new M6522({ timerModel: 'datasheet' });
    const r = new StateReader(w.finish());
    b.loadState(r);
    b.loadExtendedState(r);
    // From tick 8 on, the hand-worked 0x5A trace (see the first SR test).
    expect(cb2Trace(b, 13)).toEqual([1, 1, 1, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0]);
    // The SR flag is up by tick 17 overall; T1 (N=10) times out on tick N+2 = 12.
    expect(b.ifr & VIA_IFR_SR).toBe(VIA_IFR_SR);
    expect(b.ifr & VIA_IFR_T1).toBe(VIA_IFR_T1);
    expect(b.pb7).toBe(true);
  });

  it('rejects an unknown extended-state version', () => {
    const w = new StateWriter();
    w.u8(99);
    expect(() => new M6522().loadExtendedState(new StateReader(w.finish()))).toThrow();
  });
});

describe('m6522 — pulse counting on PB6', () => {
  const counting = (): M6522 => {
    const via = new M6522({ pb6Counting: true });
    via.write(11, 0x20);
    via.write(8, 2);
    via.write(9, 0);
    return via;
  };

  it('counts edges and not cycles, and flags the one that passes zero, once', () => {
    const via = counting();
    via.addCycles(1000);
    expect(via.t2Counter).toBe(2);
    via.pulsePB6();
    via.pulsePB6();
    expect([via.t2Counter, via.ifr & 0x20]).toEqual([0, 0]);
    via.pulsePB6();
    expect([via.t2Counter, via.ifr & 0x20]).toEqual([0xFFFF, 0x20]);
    via.write(13, 0x20);
    for (let i = 0; i < 0x10001; i++) via.pulsePB6();
    expect(via.ifr & 0x20).toBe(0);
  });

  it('counts cycles again when ACR bit 5 is cleared, and ignores the pin', () => {
    const via = counting();
    via.write(11, 0);
    via.pulsePB6();
    via.addCycles(1);
    expect(via.t2Counter).toBe(1);
  });
});
