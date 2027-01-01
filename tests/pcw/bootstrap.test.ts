/**
 * PCW bootstrap tests.
 *
 * The checksum rule is the hardware's own, quoted from Jacob Nevins' account of
 * the boot sequence: "Sum 512 bytes F000..F1FF" and the "sum should be 0FFh".
 * John Elliott's page on Amstrad's disc formats adds that it is 1 on a disc for
 * the 9512 (https://seasip.info/Cpm/amsform.html).
 * A disc that fails it is refused, as on real hardware, which "complains"
 * rather than executing the sector.
 */

import { describe, expect, it } from 'vitest';
import type { DskImage, DskSector, DskTrack } from '@/media/floppy/disk-image.ts';
import { bootChecksum, loadBootSector } from '@/machines/pcw/bootstrap.ts';

/** A 512-byte sector whose bytes sum to &FF, as a system disc's must. */
function validSector(): Uint8Array {
  const data = new Uint8Array(512);
  data[0] = 0xC3;        // the boot code's own first bytes are irrelevant here
  data[1] = 0x10;
  data[2] = 0xF0;
  // Sum so far is 0xC3 + 0x10 + 0xF0 = 0x1C3, i.e. 0xC3 in eight bits.
  // Add 0x3C to land on 0xFF.
  data[511] = 0x3C;
  return data;
}

function diskWith(sector: Uint8Array | null, record = 1): DskImage {
  const sectors: DskSector[] = [];
  const sectorMap = new Map<number, number>();
  if (sector) {
    sectors.push({ c: 0, h: 0, r: record, n: 2, st1: 0, st2: 0, data: sector });
    sectorMap.set(record, 0);
  }
  const track: DskTrack = { sectors, sectorMap, gap3: 82, filler: 0xE5 };
  return {
    format: 'standard',
    numTracks: 40,
    numSides: 1,
    tracks: [[track]],
    diskFormat: 'PCW',
    protection: '',
  };
}

describe('boot sector checksum', () => {
  const boots = (data: Uint8Array, printer?: 'matrix' | 'daisywheel') => loadBootSector(diskWith(data), printer);

  it('is the bytes added up in eight bits', () => {
    expect(bootChecksum(validSector())).toBe(0xFF);
    // A freshly formatted data disc is filled with &E5: 512 * &E5 is a multiple
    // of 256.
    expect(bootChecksum(new Uint8Array(512).fill(0xE5))).toBe(0);
  });

  it('rejects a sector one byte away from correct, and an erased one', () => {
    const data = validSector();
    data[511]--;
    for (const printer of ['matrix', 'daisywheel'] as const) {
      expect(boots(data, printer)).toEqual({ ok: false, reason: 'checksum' });
      expect(boots(new Uint8Array(512).fill(0xE5), printer)).toEqual({ ok: false, reason: 'checksum' });
    }
  });

  it('starts a 9512 disc, which adds up to 1, on a 9512 alone', () => {
    const data = validSector();
    data[511] += 2;   // &FF + 2 is 1 in eight bits
    expect(boots(data, 'daisywheel').ok).toBe(true);
    expect(boots(data, 'matrix')).toEqual({ ok: false, reason: 'daisywheel' });
  });

  it('starts an 8256 disc on a 9512 too', () => {
    // A real 9512 refuses it. Most PCW software only came on such discs.
    expect(boots(validSector(), 'daisywheel').ok).toBe(true);
  });
});

describe('locating the boot sector', () => {
  it('reads cylinder 0, head 0, sector 1', () => {
    const result = loadBootSector(diskWith(validSector()));
    expect(result.ok).toBe(true);
  });

  it('reports no disc, an unreadable track and a bad checksum separately', () => {
    expect(loadBootSector(null)).toEqual({ ok: false, reason: 'no-disc' });
    // A disc formatted with CP/M data-disc sector numbering (records from 65)
    // has no sector 1 on track 0.
    expect(loadBootSector(diskWith(validSector(), 65)))
      .toEqual({ ok: false, reason: 'unreadable' });
    expect(loadBootSector(diskWith(new Uint8Array(512))))
      .toEqual({ ok: false, reason: 'checksum' });
  });
});
