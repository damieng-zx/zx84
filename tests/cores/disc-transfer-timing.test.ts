/**
 * Transfer timing of the Intel 8271 and the WD177x on a 1 MHz clock, where one
 * tick is one microsecond.
 *
 * Intel 8271/8271-6 data sheet (AFN-00223B), page 30: a full bit cell is 16
 * clocks and a mini-floppy clock is 500 ns, so a bit is 8 µs and a byte 64 µs.
 * WD177X-00 data sheet, page 1-1: 125 kbit/s in single density and 250 kbit/s
 * in double, so a byte is 64 µs or 32 µs. In both, two CRC bytes follow the data.
 */

import { describe, it, expect } from 'vitest';
import { I8271 } from '@/cores/i8271.ts';
import { WD179x } from '@/cores/wd179x.ts';
import type { DskImage, DskSector, DskTrack } from '@/media/floppy/disk-image.ts';

const LEN = 128;

function image(): DskImage {
  const sectors: DskSector[] = [{ c: 0, h: 0, r: 1, n: 0, st1: 0, st2: 0, data: new Uint8Array(LEN).fill(0x5A) }];
  const track: DskTrack = { sectors, sectorMap: new Map([[1, 0]]), gap3: 0x2A, filler: 0 };
  return { format: 'standard', numTracks: 1, numSides: 1, tracks: [[track]], diskFormat: 'DFS', protection: '' };
}

/** Microseconds until `ready` holds, one tick at a time. */
function wait(tick: () => void, ready: () => boolean): number {
  let us = 0;
  while (!ready()) {
    if (us++ > 5000) throw new Error('nothing happened');
    tick();
  }
  return us;
}

describe('Intel 8271 transfer timing', () => {
  const DRQ = 0x04, INT = 0x08, BUSY = 0x80;

  function chip(): I8271 {
    const fdc = new I8271();
    fdc.insertDisk(image(), 0);
    send(fdc, 0x3A, 0x17, 0xC1);                 // non-DMA mode
    send(fdc, 0x3A, 0x23, 0x48);                 // drive 0, side 0
    return fdc;
  }
  function send(fdc: I8271, cmd: number, ...params: number[]): void {
    fdc.write(0, cmd);
    for (const p of params) fdc.write(1, p);
  }
  const next = (fdc: I8271) => wait(() => fdc.tick(1), () => (fdc.read(0) & DRQ) !== 0);
  const end = (fdc: I8271) => wait(() => fdc.tick(1), () => (fdc.read(0) & (BUSY | INT)) === INT);

  it('asks for a byte every 64 µs and ends a read two CRC bytes after the last', () => {
    const fdc = chip();
    send(fdc, 0x12, 0, 1, 0x01);                 // READ DATA, one 128-byte sector
    next(fdc);
    for (let i = 1; i < LEN; i++) {
      fdc.readData();
      expect(next(fdc)).toBe(64);
    }
    fdc.readData();
    expect(end(fdc)).toBe(128);
  });

  it('ends a write once the byte in hand, the last byte and two CRC bytes are down', () => {
    const fdc = chip();
    send(fdc, 0x0A, 0, 1, 0x01);                 // WRITE DATA
    next(fdc);
    for (let i = 1; i < LEN; i++) {
      fdc.writeData(i);
      expect(next(fdc)).toBe(64);
    }
    fdc.writeData(0xFF);
    expect(end(fdc)).toBe(256);
  });
});

describe.each([
  { density: 'single', fm: true, byte: 64, write: 304 },    // (1 + 1 + 2) × 64 + 48
  { density: 'double', fm: false, byte: 32, write: 152 },   // (1 + 1 + 2) × 32 + 24
])('WD177x transfer timing in $density density', ({ fm, byte, write }) => {
  function chip(tickHz?: number): { fdc: WD179x; irq: () => boolean } {
    let line = false;
    const fdc = new WD179x({
      statusBit7: 'motor-on', formatSectorsPerTrack: 10, tickHz,
      onInterrupt: high => { line = high; },
    });
    fdc.insertDisk(image(), 0);
    fdc.setDensity(fm);
    fdc.writeSectorReg(1);
    return { fdc, irq: () => line };
  }
  const next = (fdc: WD179x) => wait(() => fdc.tick(1), () => fdc.drq);
  const end = (fdc: WD179x) => wait(() => fdc.tick(1), () => fdc.interruptRequest);

  it('asks for a byte every byte time and ends a read two CRC bytes after the last', () => {
    const { fdc } = chip();
    fdc.writeCommand(0x80);
    fdc.tick(byte);
    for (let i = 1; i < LEN; i++) {
      expect(fdc.readData()).toBe(0x5A);
      fdc.tick(byte - 1);
      expect(fdc.drq, 'not yet').toBe(false);
      fdc.tick(1);
      expect(fdc.drq).toBe(true);
    }
    fdc.readData();
    expect(end(fdc)).toBe(2 * byte);
  });

  it('ends a write once the last byte, the CRC and the 24 µs MFM tail are down', () => {
    const { fdc } = chip();
    fdc.writeCommand(0xA0);
    fdc.tick(byte);
    for (let i = 0; i < LEN; i++) {
      fdc.writeData(i);
      if (i < LEN - 1) fdc.tick(byte);
    }
    expect(end(fdc)).toBe(write);
  });

  it('ends READ ADDRESS one byte time after its own second CRC byte', () => {
    const { fdc } = chip();
    fdc.writeCommand(0xC0);
    fdc.tick(byte);
    for (let i = 0; i < 6; i++) {
      fdc.readData();
      if (i < 5) expect(next(fdc)).toBe(byte);
    }
    expect(end(fdc)).toBe(byte);
  });

  it('reports a seek a byte time after the command', () => {
    const { fdc } = chip();
    fdc.writeCommand(0x00);
    expect(end(fdc)).toBe(byte);
  });

  it('keeps the same time on a host that ticks in its own clock', () => {
    const { fdc } = chip(2_000_000);
    fdc.writeCommand(0x80);
    fdc.tick(byte * 2);
    fdc.readData();
    expect(next(fdc)).toBe(byte * 2);
  });
});
