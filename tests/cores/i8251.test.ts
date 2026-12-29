/**
 * Intel 8251 / µPD71051 tests, against the 8251A datasheet: mode-then-command
 * sequencing, status bit assignments, the sticky error flags, overrun
 * overwriting the unread byte, and transmitter timing.
 */

import { describe, it, expect } from 'vitest';
import { I8251 } from '@/cores/i8251.ts';

const TXRDY = 0x01, RXRDY = 0x02, TXEMPTY = 0x04, PE = 0x08, OE = 0x10, FE = 0x20, BRK = 0x40, DSR = 0x80;
const BIT = 100;

function frameLevel(t: number, start: number, byte: number, parity: number | null = null, bits = 8): number {
  if (t < start) return 1;
  const i = Math.floor((t - start) / BIT);
  if (i === 0) return 0;
  if (i <= bits) return (byte >> (i - 1)) & 1;
  if (parity !== null && i === bits + 1) return parity;
  return 1;
}

function receive(u: I8251, levels: (t: number) => number, until: number): void {
  let last = 1, since = 0;
  for (let t = 0; t < until; t++) {
    const v = levels(t);
    if (v !== last) { last = v; since = t; }
    u.setRxLine(v, since);
    u.tick(t);
  }
}

// Mode 0x4E = 1 stop bit, no parity, 8 data bits, ×16. Command 0x15 = TxEN | RxE | ER.
function usart(mode = 0x4E, command = 0x15): I8251 {
  const u = new I8251();
  u.rxBitCycles = BIT;
  u.txBitCycles = BIT;
  u.writeControl(mode);
  u.writeControl(command);
  return u;
}

describe('8251 sequencing', () => {
  it('treats the first control write after reset as the mode instruction', () => {
    const u = new I8251();
    u.writeControl(0x4E);                       // mode: ×16, 8 bits, 1 stop
    expect(u.clockDivide).toBe(16);
    expect(u.dataBits).toBe(8);
    u.writeControl(0x04);                       // command: RxE only
    expect(u.clockDivide).toBe(16);             // not re-read as a mode
  });

  it('decodes the baud factor and character length', () => {
    const u = new I8251();
    u.writeControl(0x45);                       // ×1, 6 bits
    expect(u.clockDivide).toBe(1);
    expect(u.dataBits).toBe(6);
    u.writeControl(0x04);                       // command (RxE)
    u.writeControl(0x05);                       // a second command, not another mode
    expect(u.clockDivide).toBe(1);
    expect(u.dataBits).toBe(6);
    const v = new I8251();
    v.writeControl(0x43);                       // ×64, 5 bits
    expect(v.clockDivide).toBe(64);
    expect(v.dataBits).toBe(5);
  });

  it('expects a new mode instruction after command bit 6 (internal reset)', () => {
    const u = usart();
    u.writeControl(0x40);                       // IR
    u.writeControl(0x4D);                       // now a mode: ×1, 8 bits
    expect(u.clockDivide).toBe(1);
    expect(u.dataBits).toBe(8);
  });

  it('consumes two sync characters after a sync-mode instruction, one with bit 7 set', () => {
    const two = new I8251();
    two.writeControl(0x00);                     // sync mode, double sync
    two.writeControl(0x16);                     // sync char 1
    two.writeControl(0x16);                     // sync char 2
    two.writeControl(0x4E);                     // a command now — must not change the mode
    expect(two.clockDivide).toBe(0);
    const one = new I8251();
    one.writeControl(0x80);                     // sync mode, single sync char
    one.writeControl(0x16);
    one.writeControl(0x4E);
    expect(one.clockDivide).toBe(0);
  });
});

describe('8251 status', () => {
  it('reports TxRDY and TxEMPTY with nothing else after setup', () => {
    expect(usart().readStatus()).toBe(TXRDY | TXEMPTY);
  });

  it('reflects /DSR in bit 7', () => {
    const u = usart();
    u.setDsr(true);
    expect(u.readStatus() & DSR).toBe(DSR);
    u.setDsr(false);
    expect(u.readStatus() & DSR).toBe(0);
  });

  it('latches a received byte in RxRDY and clears it on a data read', () => {
    const u = usart();
    receive(u, t => frameLevel(t, 50, 0xA5), 50 + BIT * 10);
    expect(u.readStatus() & RXRDY).toBe(RXRDY);
    expect(u.rxRdyPin).toBe(true);
    expect(u.readData()).toBe(0xA5);
    expect(u.readStatus() & RXRDY).toBe(0);
    expect(u.rxRdyPin).toBe(false);
  });

  it('does not receive while the receiver is disabled', () => {
    const u = usart(0x4E, 0x01);                // TxEN only
    receive(u, t => frameLevel(t, 50, 0x55), 50 + BIT * 10);
    expect(u.readStatus() & RXRDY).toBe(0);
  });

  it('receives a 7-bit character with the high bit of the value clear', () => {
    const u = usart(0x4A, 0x15);                // ×16, 7 bits
    receive(u, t => frameLevel(t, 50, 0x7F, null, 7), 50 + BIT * 9);
    expect(u.readData()).toBe(0x7F);
  });
});

describe('8251 errors', () => {
  it('overwrites the unread byte on overrun and sets OE', () => {
    const u = usart();
    receive(u, t => Math.min(frameLevel(t, 50, 0x11), frameLevel(t, 50 + BIT * 11, 0x22)), 50 + BIT * 22);
    expect(u.readStatus() & OE).toBe(OE);
    expect(u.readData()).toBe(0x22);            // unlike the 6850, the new byte wins
  });

  it('keeps the error flags sticky across data reads until error reset', () => {
    const u = usart();
    receive(u, t => Math.min(frameLevel(t, 50, 0x11), frameLevel(t, 50 + BIT * 11, 0x22)), 50 + BIT * 22);
    u.readData();
    expect(u.readStatus() & OE).toBe(OE);
    u.writeControl(0x15 | 0x10);                // command with ER
    expect(u.readStatus() & OE).toBe(0);
  });

  it('flags a framing error when the stop bit is low', () => {
    const u = usart();
    receive(u, t => t < 50 ? 1 : (Math.floor((t - 50) / BIT) === 3 ? 1 : 0), 50 + BIT * 10 + 5);
    expect(u.readStatus() & FE).toBe(FE);
  });

  it('checks even parity (mode 8E1 = 0x7E)', () => {
    const good = usart(0x7E);
    receive(good, t => frameLevel(t, 50, 0x07, 1), 50 + BIT * 11);   // three ones → parity bit 1
    expect(good.readStatus() & PE).toBe(0);
    const bad = usart(0x7E);
    receive(bad, t => frameLevel(t, 50, 0x07, 0), 50 + BIT * 11);
    expect(bad.readStatus() & PE).toBe(PE);
  });

  it('detects a break (all zeros through the stop bit) and drops it when the line returns to mark', () => {
    const u = usart();
    receive(u, t => t < 50 ? 1 : 0, 50 + BIT * 10 + 5);
    expect(u.readStatus() & BRK).toBe(BRK);
    u.setRxLine(1, 2000);
    expect(u.readStatus() & BRK).toBe(0);
  });
});

describe('8251 transmitter', () => {
  it('takes a byte into the shifter one bit time after an idle write, keeping TxRDY low until then', () => {
    const u = usart();
    const sent: [number, number][] = [];
    u.onTxByte = (v, at) => sent.push([v, at]);
    u.tick(1000);
    u.writeData(0x5A);
    expect(u.readStatus() & TXRDY).toBe(0);
    u.tick(1000 + BIT - 1);
    expect(sent).toEqual([]);
    u.tick(1000 + BIT);
    expect(sent).toEqual([[0x5A, 1000 + BIT]]);
    expect(u.readStatus() & TXRDY).toBe(TXRDY);
    expect(u.readStatus() & TXEMPTY).toBe(0);   // still shifting out
  });

  it('keeps TxEMPTY low for the whole frame (start + 8 data + 1 stop = 10 bits)', () => {
    const u = usart();
    u.tick(0);
    u.writeData(0x01);
    u.tick(BIT);
    u.tick(BIT + 10 * BIT - 1);
    expect(u.readStatus() & TXEMPTY).toBe(0);
    u.tick(BIT + 10 * BIT);
    expect(u.readStatus() & TXEMPTY).toBe(TXEMPTY);
  });

  it('lengthens the frame for parity and two stop bits (1 + 8 + 1 + 2 = 12 bits)', () => {
    const u = usart(0xFE, 0x15);                // 2 stop bits, even parity, 8 bits, ×16
    u.tick(0);
    u.writeData(0x01);
    u.tick(BIT);
    u.tick(BIT + 12 * BIT - 1);
    expect(u.readStatus() & TXEMPTY).toBe(0);
    u.tick(BIT + 12 * BIT);
    expect(u.readStatus() & TXEMPTY).toBe(TXEMPTY);
  });

  it('holds a byte written while the transmitter is disabled until TxEN is set', () => {
    const u = usart(0x4E, 0x04);                // RxE only
    const sent: number[] = [];
    u.onTxByte = v => sent.push(v);
    u.writeData(0x33);
    u.tick(5000);
    expect(sent).toEqual([]);
    u.writeControl(0x05);                       // TxEN | RxE
    u.tick(5000 + BIT);
    expect(sent).toEqual([0x33]);
  });

  it('holds the transmitter while /CTS is de-asserted', () => {
    const u = usart();
    const sent: number[] = [];
    u.onTxByte = v => sent.push(v);
    u.setCts(false);
    u.writeData(0x33);
    u.tick(5000);
    expect(sent).toEqual([]);
    u.setCts(true);
    u.tick(5000 + BIT);
    expect(sent).toEqual([0x33]);
  });

  it('drives the TxRDY pin only with the buffer empty, TxEN set and /CTS asserted', () => {
    const u = usart();
    expect(u.txRdyPin).toBe(true);
    u.setCts(false);
    expect(u.txRdyPin).toBe(false);
    u.setCts(true);
    u.writeControl(0x04);                       // TxEN cleared
    expect(u.txRdyPin).toBe(false);
  });

  it('forces TxD low while send-break is set', () => {
    const u = usart();
    expect(u.txBreak).toBe(false);
    u.writeControl(0x15 | 0x08);
    expect(u.txBreak).toBe(true);
  });

  it('exposes DTR and RTS as the command set them', () => {
    const u = usart(0x4E, 0x02 | 0x20);
    expect(u.dtr).toBe(true);
    expect(u.rts).toBe(true);
    u.writeControl(0x00);
    expect(u.dtr).toBe(false);
    expect(u.rts).toBe(false);
  });
});
