/**
 * Track layout for realistic floppy timing.
 *
 * Expected positions are worked out by hand from the IBM System 34 (MFM)
 * track format the uPD765A's FORMAT TRACK writes:
 *
 *   index | gap 4a 80 | sync 12 | IAM 4 | gap 1 50 |
 *   per sector: sync 12 | IDAM 4 | C H R N 4 | CRC 2 | gap 2 22 |
 *               sync 12 | DAM 4 | data | CRC 2 | gap 3
 *
 * So the first sector's sync starts at byte 146, its IDAM at 158, its first
 * data byte at 146 + 60 = 206; a 512-byte sector with gap 3 = 0x52 (82, the +3
 * ROM's FORMAT gap) spans 60 + 512 + 2 + 82 = 656 bytes.
 */

import { describe, expect, it } from 'vitest';
import {
  MFM_TRACK_BYTES, bitstreamLayout, sectorSpan, standardFormatGap, standardLayout,
} from '@/cores/floppy-drive.ts';
import type { DskSector, DskTrack } from '@/media/floppy/disk-image.ts';

function track(count: number, n: number, gap3: number): DskTrack {
  const sectors: DskSector[] = [];
  const sectorMap = new Map<number, number>();
  for (let i = 0; i < count; i++) {
    sectors.push({ c: 0, h: 0, r: i + 1, n, st1: 0, st2: 0, data: new Uint8Array(128 << n) });
    sectorMap.set(i + 1, i);
  }
  return { sectors, sectorMap, gap3, filler: 0xE5 };
}

describe('standardLayout', () => {
  it('places a +3 track of nine 512-byte sectors where FORMAT writes them', () => {
    const l = standardLayout(track(9, 2, 0x52));
    expect(l.bytes).toBe(6250);
    expect(l.slots[0]).toEqual({ idam: 158, idEnd: 168, data: 206, end: 720 });
    // Sector 2 starts one span (656) later.
    expect(l.slots[1].idam).toBe(158 + 656);
    expect(l.slots[1].data).toBe(206 + 656);
    // Sector 9 ends 146 + 8 × 656 + 60 + 514 = 5968 bytes in, inside the turn.
    expect(l.slots[8].end).toBe(5968);
  });

  it('leaves the CPU 94 bytes (3.0 ms) between one sector and the next ID', () => {
    const l = standardLayout(track(9, 2, 0x52));
    expect(l.slots[1].idam - l.slots[0].end).toBe(94);
  });

  it('uses the standard gap when the image records none', () => {
    const l = standardLayout(track(9, 2, 0));
    expect(l.slots[1].idam).toBe(158 + 656);
  });

  it('shrinks the gaps of a track that would not otherwise fit', () => {
    // Ten 512-byte sectors: fields 10 × 574 = 5740, room 6250 − 146 = 6104,
    // so the gap becomes floor(364 / 10) = 36.
    const l = standardLayout(track(10, 2, 0x52));
    expect(l.slots[1].idam).toBe(146 + 574 + 36 + 12);
  });

  it('scales a track of fields too long for one turn into the turn, in order', () => {
    // One N=6 sector: 8192 bytes of data cannot fit in 6250.
    const l = standardLayout(track(1, 6, 0x52));
    expect(l.slots[0].end).toBeLessThanOrEqual(MFM_TRACK_BYTES);
    expect(l.slots[0].data).toBeGreaterThan(l.slots[0].idam);
  });
});

describe('sectorSpan and standardFormatGap', () => {
  it('spans 656 bytes for a 512-byte sector with the +3 gap', () => {
    expect(sectorSpan(2, 0x52)).toBe(656);
  });
  it('gives 0x52 as the 512-byte format gap', () => {
    expect(standardFormatGap(2)).toBe(0x52);
  });
});

describe('bitstreamLayout', () => {
  it('takes data positions from the stream, at 16 cells per MFM byte', () => {
    const t = track(1, 2, 0x52);
    // A stream exactly one turn long: 6250 bytes × 16 cells.
    const l = bitstreamLayout(t, [{ dataBit: 206 * 16, len: 512, mark: 0xFB }], 6250 * 16);
    expect(l.slots[0].data).toBe(206);
    // The ID field is put the standard 38 bytes (gap 2 + sync + DAM) earlier.
    expect(l.slots[0].idEnd).toBe(206 - 38);
    expect(l.slots[0].idam).toBe(206 - 48);
  });

  it('rescales a capture longer than one turn to the turn', () => {
    const t = track(1, 2, 0x52);
    // 5% slow capture: 6562.5 bytes in the stream map onto 6250.
    const l = bitstreamLayout(t, [{ dataBit: 1000 * 16, len: 512, mark: 0xFB }], 6562.5 * 16);
    expect(l.slots[0].data).toBeCloseTo(1000 * 6250 / 6562.5, 6);
  });
});
