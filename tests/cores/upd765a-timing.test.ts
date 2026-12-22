/**
 * uPD765A realistic timing.
 *
 * The host clock is set to 1 MHz so one cycle is one microsecond. The
 * expectations come from the datasheet and the disc, not the code:
 *
 *  - Specify 0xAF 0x03 is what the +3 ROM programs. At the 4 MHz the +3 runs
 *    its controller at, Specify's 8 MHz units double: SRT 0xA is
 *    (16 − 10) × 2 = 12 ms per step, HLT 1 is 4 ms, HUT 15 is 480 ms.
 *  - 300 rpm is 200 ms (200,000 µs) a turn; 250 kbit/s MFM is 32 µs a byte.
 *  - The track is a +3 format: nine 512-byte sectors, gap 3 = 0x52. Sector 1's
 *    IDAM is 158 bytes past the index and its data 206 bytes; sector 2's are
 *    656 bytes later (see floppy-drive.test.ts). The controller must be
 *    searching 4 bytes before an IDAM to catch it.
 *  - The motor goes on at t = 0, which puts the index hole at the head then
 *    and every 200,000 µs after.
 */

import { describe, expect, it } from 'vitest';
import { UPD765A } from '@/cores/upd765a.ts';
import type { DriveMechanics } from '@/cores/floppy-drive.ts';
import type { DskImage, DskSector, DskTrack } from '@/media/floppy/disk-image.ts';

/** A drive already up to speed, so the tests see only the controller's waits. */
const TEST_DRIVE: DriveMechanics = {
  name: 'test', rpm: 300, tracks: 82, minStepMs: 12, settleMs: 15, spinUpMs: 0,
};

const REV = 200_000;
const BYTE = 32;
const S1_DATA = 206 * BYTE;
const S2_LOCK = (158 + 656 - 4) * BYTE;
const S2_DATA = (206 + 656) * BYTE;

function disk(tracks = 1): DskImage {
  const rows: (DskTrack | null)[][] = [];
  for (let c = 0; c < tracks; c++) {
    const sectors: DskSector[] = [];
    const sectorMap = new Map<number, number>();
    for (let r = 1; r <= 9; r++) {
      sectors.push({ c, h: 0, r, n: 2, st1: 0, st2: 0, data: new Uint8Array(512).fill(r) });
      sectorMap.set(r, r - 1);
    }
    rows.push([{ sectors, sectorMap, gap3: 0x52, filler: 0xE5 }]);
  }
  return { format: 'standard', numTracks: tracks, numSides: 1, tracks: rows, diskFormat: '+3', protection: '' };
}

function fdc(tracks = 1): UPD765A {
  const f = new UPD765A();
  f.timing = 'real';
  f.clockHz = 1_000_000;
  f.mechanics = [TEST_DRIVE, TEST_DRIVE];
  f.insertDisk(disk(tracks), 0);
  f.setMotor(true, 0);
  send(f, 0, [0x03, 0xAF, 0x03]);           // Specify, the +3 ROM's values
  return f;
}

function send(f: UPD765A, now: number, bytes: number[]): void {
  for (const b of bytes) f.writeData(b, now);
}

/** READ DATA, C0 H0, sectors r..eot. */
function read(f: UPD765A, now: number, r: number, eot = r): void {
  send(f, now, [0x46, 0x00, 0x00, 0x00, r, 0x02, eot, 0x2A, 0xFF]);
}

/** Poll like a fast CPU (every 8 µs) from `now`, taking bytes as they come.
 *  Returns the time the result phase opened and the result bytes. */
function drain(f: UPD765A, now: number): { at: number; bytes: number; result: number[] } {
  let t = now;
  let bytes = 0;
  for (;;) {
    const msr = f.readStatus(t);
    if ((msr & 0xE0) === 0xE0) { f.readData(t); bytes++; }
    else if ((msr & 0xD0) === 0xD0) break;
    t += 8;
  }
  const at = t;
  const result: number[] = [];
  while ((f.readStatus(t) & 0xD0) === 0xD0) result.push(f.readData(t));
  return { at, bytes, result };
}

describe('uPD765A realistic timing: seeks', () => {
  it('steps at Specify\'s rate and holds the seek interrupt until the head arrives', () => {
    const f = fdc(40);
    send(f, 0, [0x0F, 0x00, 10]);           // SEEK unit 0 to cylinder 10
    // Ten steps at 12 ms: busy (MSR D0) until 120,000 µs.
    expect(f.readStatus(119_999) & 0x01).toBe(1);
    send(f, 119_999, [0x08]);               // SENSE INT: nothing yet
    expect(f.readData(119_999)).toBe(0x80);
    expect(f.readStatus(120_000) & 0x01).toBe(0);
    send(f, 120_000, [0x08]);
    expect([f.readData(120_000), f.readData(120_000)]).toEqual([0x20, 10]);
  });

  it('gives up a recalibrate after 77 steps, so an 80-track drive needs two', () => {
    const f = fdc(80);
    send(f, 0, [0x0F, 0x00, 79]);
    send(f, 79 * 12_000, [0x08]);
    f.readData(79 * 12_000); f.readData(79 * 12_000);
    const t0 = 1_000_000;
    send(f, t0, [0x07, 0x00]);              // RECALIBRATE
    send(f, t0 + 77 * 12_000, [0x08]);
    // ST0: seek end + abnormal + equipment check; the head is at 79 − 77 = 2.
    expect([f.readData(t0 + 77 * 12_000), f.readData(t0 + 77 * 12_000)]).toEqual([0x70, 2]);
    const t1 = 2_000_000;
    send(f, t1, [0x07, 0x00]);
    send(f, t1 + 2 * 12_000, [0x08]);
    expect([f.readData(t1 + 2 * 12_000), f.readData(t1 + 2 * 12_000)]).toEqual([0x20, 0]);
  });
});

describe('uPD765A realistic timing: reading', () => {
  it('waits for head load and for the sector to come round', () => {
    const f = fdc();
    const t0 = 5 * REV;                     // the index hole is at the head
    read(f, t0, 1);
    // Head load takes 4 ms, which is still ahead of sector 1's lock-on point
    // (4,928 µs past the index). Its data starts at 6,592 µs and byte 0 is
    // shifted in one byte time later.
    const firstByte = t0 + S1_DATA + BYTE;
    expect(f.readStatus(firstByte - 1) & 0x80).toBe(0);
    expect(f.readStatus(firstByte)).toBe(0xF0);
    const { at, bytes, result } = drain(f, firstByte);
    expect(bytes).toBe(512);
    // The result opens after the data CRC: data start + 514 bytes.
    expect(at - (t0 + S1_DATA + 514 * BYTE)).toBeLessThan(8);
    expect(result[5]).toBe(1);
  });

  it('catches the next sector if the next command comes within the gap', () => {
    const f = fdc();
    const t0 = 5 * REV;
    read(f, t0, 1);
    drain(f, t0 + S1_DATA + BYTE);
    // Issue READ sector 2 at 1,025,000: before its lock-on point, 1,025,920.
    const t1 = t0 + S2_LOCK - 920;
    read(f, t1, 2);
    expect(f.readStatus(t0 + S2_DATA + BYTE)).toBe(0xF0);
    expect(f.profile.misses).toBe(0);
  });

  it('waits a whole turn for a sector it reached 80 µs late, and says so', () => {
    const f = fdc();
    const t0 = 5 * REV;
    read(f, t0, 1);
    drain(f, t0 + S1_DATA + BYTE);
    const t1 = t0 + S2_LOCK + 80;
    read(f, t1, 2);
    expect(f.readStatus(t0 + REV + S2_DATA + BYTE - 1) & 0x80).toBe(0);
    expect(f.readStatus(t0 + REV + S2_DATA + BYTE)).toBe(0xF0);
    const p = f.profile;
    expect(p.misses).toBe(1);
    expect(p.missedBy).toEqual([80]);
  });

  it('streams a multi-sector read across the gap with no lost turn', () => {
    const f = fdc();
    const t0 = 5 * REV;
    read(f, t0, 1, 2);
    const { bytes, at } = drain(f, t0);
    expect(bytes).toBe(1024);
    // Done when sector 2's data CRC has passed.
    expect(at - (t0 + S2_DATA + 514 * BYTE)).toBeLessThan(8);
  });

  it('overruns when the CPU stops taking bytes', () => {
    const f = fdc();
    const t0 = 5 * REV;
    read(f, t0, 1);
    const firstByte = t0 + S1_DATA + BYTE;
    f.readStatus(firstByte);
    f.readData(firstByte);                  // byte 0 taken; byte 1 never is
    // Byte 1 is ready at firstByte + 32 and lost when byte 2 arrives, 32 later.
    const lost = firstByte + 2 * BYTE;
    expect(f.readStatus(lost - 1)).toBe(0xF0);
    expect(f.readStatus(lost)).toBe(0xD0);
    const st0 = f.readData(lost), st1 = f.readData(lost);
    expect(st0 & 0xC0).toBe(0x40);          // abnormal termination
    expect(st1 & 0x10).toBe(0x10);          // OR
  });

  it('reports a sector that is not there at the second index pulse', () => {
    const f = fdc();
    const t0 = 5 * REV;
    read(f, t0, 20);
    // Searching from 4 ms; index pulses at t0 + REV and t0 + 2 REV.
    expect(f.readStatus(t0 + 2 * REV - 1)).toBe(0x10);
    expect(f.readStatus(t0 + 2 * REV)).toBe(0xD0);
    f.readData(t0 + 2 * REV);
    expect(f.readData(t0 + 2 * REV) & 0x04).toBe(0x04);   // ST1 ND
  });

  it('is not ready with the motor off', () => {
    const f = fdc();
    f.setMotor(false, 10);
    read(f, 20, 1);
    expect(f.readStatus(20)).toBe(0xD0);
    expect(f.readData(20) & 0x48).toBe(0x48);              // abnormal + NR
  });
});

describe('uPD765A realistic timing: Read ID', () => {
  it('reports the first ID to come round, not the next in a list', () => {
    const f = fdc();
    // Head loaded at 4 ms past the index: sector 1's ID (lock-on 4,928 µs).
    send(f, 5 * REV, [0x4A, 0x00]);
    const r1 = drain(f, 5 * REV).result;
    expect(r1[5]).toBe(1);
    // 10 ms past the next index (sector 1's ID has gone): sector 2.
    const t = 6 * REV + 10_000;
    send(f, t, [0x4A, 0x00]);
    const { at, result } = drain(f, t);
    expect(result[5]).toBe(2);
    // The result comes when sector 2's ID field (with CRC) has passed: lock-on
    // + 4 sync + 4 IDAM ... = lock-on + (idEnd − lock-on) = 14 bytes.
    expect(at - (6 * REV + S2_LOCK + 14 * BYTE)).toBeLessThan(8);
  });
});

describe('uPD765A realistic timing: Format', () => {
  it('starts at the next index pulse and ends at the one after', () => {
    const f = fdc();
    const t0 = 5 * REV + 10_000;            // just past an index
    send(f, t0, [0x4D, 0x00, 0x02, 0x09, 0x52, 0xE5]);   // FORMAT, 9 × 512
    // The CPU hands over C, H, R, N for each sector as the controller asks.
    let t = t0;
    for (let i = 0; i < 36; i++) {
      while ((f.readStatus(t) & 0x80) === 0) t += 8;
      f.writeData([0, 0, (i >> 2) + 1, 2][i & 3], t);
    }
    // The first ID is wanted at the next index (6 REV) plus the preamble, so
    // nothing was taken before then; the result opens at 7 REV.
    expect(t).toBeGreaterThan(6 * REV);
    expect(f.readStatus(7 * REV - 1) & 0x80).toBe(0);
    expect(f.readStatus(7 * REV)).toBe(0xD0);
  });
});

describe('uPD765A realistic timing is off by default', () => {
  it('answers a read at once without being given the time', () => {
    const f = new UPD765A();
    f.insertDisk(disk(), 0);
    send(f, 0, [0x46, 0x00, 0x00, 0x00, 1, 0x02, 1, 0x2A, 0xFF]);
    expect(f.readStatus()).toBe(0xF0);
  });
});
