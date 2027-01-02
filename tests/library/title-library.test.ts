/**
 * Turning 8bitdb records into a library of one image to a file, as the
 * Einstein's and the ColecoVision's are. The rules under test: only
 * verified files of the right format get in, what starts a disk goes with it, and another copy of
 * an image becomes a fallback.
 */
import { describe, expect, it } from 'vitest';
import type { CatalogueTitle } from '@/library/catalogue.ts';
import { buildTitleLibrary, joinTapes } from '@/library/title-library.ts';

const SOURCES = { games: { name: 'Games', url: 'https://example.org/Games.rar/' } };
const A = 'https://example.org/Games.rar/Games%2FCOM%2FELITE.zip';
/** "123456789", whose CRC-32 is the algorithm's published check value. */
const IMAGE = new TextEncoder().encode('123456789');

const record = (files: Partial<CatalogueTitle['files'][number]>[], extra: Partial<CatalogueTitle> = {}): CatalogueTitle => ({
  id: 'einstein-elite', title: 'Elite', genre: 'Simulation', ...extra,
  files: files.map(file => ({ format: 'einstein-disk', url: A, filename: 'ELITE.DSK', models: ['einstein-tc01'], verified: true, ...file })),
});

describe('buildTitleLibrary', () => {
  it('says what to type and what to know, with the image\'s own size and checksum', () => {
    const { titles } = buildTitleLibrary('einstein-disk',
      [record([{ label: 'Side 1', start: 'XBAS ELITE', notes: 'Keys: S and X.' }])], SOURCES, new Map([[A, IMAGE]]));
    expect(titles[0].files).toEqual([{
      name: 'ELITE.DSK', label: 'Side 1', models: ['einstein-tc01'], start: 'XBAS ELITE', note: 'Keys: S and X.',
      size: 9, crc32: 'cbf43926', links: ['games:Games%2FCOM%2FELITE.zip'],
    }]);
  });

  it('keeps the parts of a program in order, and leaves it out when one is missing', () => {
    const part = 'https://example.org/Games.rar/part2.uef';
    const split = record([{ parts: [{ url: part }] }]);
    const images = new Map([[A, IMAGE]]);
    expect(buildTitleLibrary('einstein-disk', [split], SOURCES, images).skipped.map(s => s.reason)).toEqual(['could not be downloaded']);
    images.set(part, new Uint8Array([0]));
    // D202EF8D is the CRC-32 of one zero byte.
    expect(buildTitleLibrary('einstein-disk', [split], SOURCES, images).titles[0].files[0].parts)
      .toEqual([{ size: 1, crc32: 'd202ef8d', links: ['games:part2.uef'] }]);
  });

  it('marks a side the running program asks for', () => {
    const { titles } = buildTitleLibrary('einstein-disk', [record([{ boot: 'direct' }, { boot: 'swap' }])], SOURCES, new Map([[A, IMAGE]]));
    expect(titles[0].files.map(file => file.swap)).toEqual([undefined, true]);
  });

  it('leaves out a disk that was not seen running or cannot be had, and a title with no disk', () => {
    const { titles, skipped } = buildTitleLibrary('einstein-disk',
      [record([{ verified: false }, { models: [] }, { format: 'mtx-disk' }, { url: 'https://example.org/gone' }]), record([])],
      SOURCES, new Map([[A, IMAGE]]));
    expect(titles).toEqual([]);
    expect(skipped.map(s => s.reason)).toEqual(['not verified', 'no models', 'mtx-disk is not einstein-disk', 'could not be downloaded']);
  });

  it('takes files of any of several formats', () => {
    const { titles, skipped } = buildTitleLibrary(['lynx-tape', 'lynx-disk'],
      [record([{ format: 'lynx-tape' }, { format: 'lynx-disk' }, { format: 'mtx-disk' }])], SOURCES, new Map([[A, IMAGE]]));
    expect(titles[0].files).toHaveLength(2);
    expect(skipped.map(s => s.reason)).toEqual(['mtx-disk is not lynx-tape or lynx-disk']);
  });

  it('adds another copy of the image after the catalogue\'s own link', () => {
    const other = 'https://elsewhere.org/elite.zip';
    const { titles } = buildTitleLibrary('einstein-disk', [record([{}])], SOURCES, new Map([[A, IMAGE]]), new Map([['cbf43926', [other, A]]]));
    expect(titles[0].files[0].links).toEqual(['games:Games%2FCOM%2FELITE.zip', other]);
  });
});

describe('joinTapes', () => {
  it('puts the tapes end to end, in order', () =>
    expect([...joinTapes([Uint8Array.of(1, 2), new Uint8Array(0), Uint8Array.of(3)])]).toEqual([1, 2, 3]));
  it('puts the gap asked for between them, and none round a single image', () => {
    expect([...joinTapes([Uint8Array.of(1, 2), Uint8Array.of(3)], 2)]).toEqual([1, 2, 0, 0, 3]);
    expect([...joinTapes([Uint8Array.of(1, 2)], 2)]).toEqual([1, 2]);
  });
});
