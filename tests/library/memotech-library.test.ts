/**
 * Turning 8bitdb records into the Memotech library. The rules under test: only
 * verified cassettes with a real MTX program header get in, links to a known
 * collection are shortened, and other copies of an image become fallbacks.
 */
import { describe, expect, it } from 'vitest';
import { linkUrl } from '@/library/library-source.ts';
import { shortenLink, type CatalogueTitle } from '@/library/catalogue.ts';
import { buildMemotechLibrary } from '@/library/memotech-library.ts';

const SOURCES = { all: { name: 'All', url: 'https://example.org/all.zip/' } };

/** FF, a 15-character name, the stack limit, then `fill`. */
function tape(name: string, fill = 0): Uint8Array {
  const data = new Uint8Array(40).fill(fill);
  data[0] = 0xFF;
  data.set(new TextEncoder().encode(name.padEnd(15)), 1);
  return data;
}

function record(files: Partial<CatalogueTitle['files'][number]>[], extra: Partial<CatalogueTitle> = {}): CatalogueTitle {
  return {
    id: 'memotech-kong', title: 'Kong', genre: 'Arcade Game: Platform', ...extra,
    files: files.map(file => ({ format: 'mtx-tape', url: 'https://example.org/all.zip/a.mtx', models: ['mtx500'], verified: true, ...file })),
  };
}

const A = 'https://example.org/all.zip/a.mtx';

describe('buildMemotechLibrary', () => {
  it('describes the image itself, not what the catalogue says of it', () => {
    // CRC-32 of FF, "KONG" padded to 15, 24 zeros: worked out with Python's zlib.
    const { titles } = buildMemotechLibrary([record([{ filename: 'Kong.mtx' }])], SOURCES, new Map([[A, tape('KONG')]]));
    expect(titles[0].files).toEqual([{ name: 'Kong.mtx', models: ['mtx500'], size: 40, crc32: '49e46acf', links: ['all:a.mtx'] }]);
  });

  it('leaves out what was not verified, is a disk, or has no program header', () => {
    const images = new Map([[A, tape('KONG')], ['https://example.org/raw', new Uint8Array(40)]]);
    const { titles, skipped } = buildMemotechLibrary([record([
      { verified: false }, { format: 'mtx-disk' }, { url: 'https://example.org/raw' }, { url: 'https://example.org/gone' },
    ])], SOURCES, images);
    expect(titles).toEqual([]);
    expect(skipped.map(s => s.reason)).toEqual([
      'not verified', 'mtx-disk is not a cassette', 'no MTX program header', 'could not be downloaded',
    ]);
  });

  it('adds other copies as fallbacks after the catalogue\'s own link', () => {
    const image = tape('KONG');
    const alone = 'https://elsewhere.org/kong.mtx';
    const { titles } = buildMemotechLibrary(
      [record([{ url: alone }])], SOURCES, new Map([[alone, image]]), new Map([['49e46acf', [A, alone]]]));
    expect(titles[0].files[0].links).toEqual([alone, 'all:a.mtx']);
  });

  it('sorts titles by name', () => {
    const images = new Map([[A, tape('KONG')]]);
    const { titles } = buildMemotechLibrary([record([{}]), record([{}], { title: 'Agrovator' })], SOURCES, images);
    expect(titles.map(title => title.title)).toEqual(['Agrovator', 'Kong']);
  });
});

it('shortens a link so that it still leads to the same address', () => {
  const link = shortenLink('https://example.org/all.zip/ALL%20MTX%2Fkong.mtx', SOURCES);
  expect(link).toBe('all:ALL%20MTX%2Fkong.mtx');
  expect(linkUrl(link, SOURCES)).toBe('https://example.org/all.zip/ALL%20MTX%2Fkong.mtx');
});
