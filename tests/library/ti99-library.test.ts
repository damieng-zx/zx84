/**
 * Turning 8bitdb records into the TI-99/4A library. The rules under test: a
 * cartridge keeps all its chips in order under their own names, a file with a
 * chip missing is left out whole, and what was not seen running says so.
 */
import { describe, expect, it } from 'vitest';
import { parseLibraryQuery } from '@/library/catalog.ts';
import type { CatalogueFile, CatalogueTitle } from '@/library/catalogue.ts';
import { buildTi99Library, matchesTi99Title, type DownloadedFile, type Ti99Media, type Ti99Origin, type Ti99Title } from '@/library/ti99-library.ts';

const SOURCES = { cart: { name: 'Cartridges', url: 'https://example.org/set.zip/Modules%2F' } };
const at = (name: string) => `https://example.org/set.zip/Modules%2F${name}.zip`;
const bytes = (text: string) => new TextEncoder().encode(text);

function record(files: Partial<CatalogueFile>[], extra: Partial<CatalogueTitle> = {}): CatalogueTitle {
  return {
    id: 'ti99-parsec', title: 'Parsec', genre: "Arcade Game: Shoot 'em up", ...extra,
    files: files.map(file => ({ format: 'ti99-cartridge', url: at('a'), filename: 'a.g', models: ['ti99-4a'], ...file })),
  };
}

const DOWNLOADS = new Map<string, DownloadedFile[]>([
  [at('a'), [{ name: 'a.c', data: bytes('other') }, { name: 'a.g', data: bytes('123456789') }]],
  [at('b'), [{ name: 'b.c', data: bytes('123456789') }]],
]);
const build = (...records: CatalogueTitle[]) => buildTi99Library(records, SOURCES, DOWNLOADS);

describe('buildTi99Library', () => {
  it('keeps the chips of a cartridge in order, each with its own name', () => {
    const { titles } = build(record([{ parts: [{ url: at('b'), filename: 'b.c' }], verified: true }]));
    // cbf43926 is the published CRC-32 check value, for "123456789".
    expect(titles[0].files).toEqual([{
      media: 'cartridge', tested: true, dumps: [
        { name: 'a.g', size: 9, crc32: 'cbf43926', links: ['cart:a.zip'] },
        { name: 'b.c', size: 9, crc32: 'cbf43926', links: ['cart:b.zip'] },
      ],
    }]);
  });

  it('leaves out a whole cartridge when one of its chips is missing', () => {
    const { titles, skipped } = build(record([
      { parts: [{ url: at('b'), filename: 'c.c' }] }, { parts: [{ url: at('gone'), filename: 'x.c' }] },
    ]));
    expect(titles).toEqual([]);
    expect(skipped.map(s => s.reason)).toEqual(['"c.c" is not in the download', 'could not be downloaded']);
  });

  it('keeps what was not seen running, unmarked, with its note and label', () => {
    const { titles } = build(record([{ format: 'ti99-disk', verified: false, label: 'Disk 1 of 2', notes: 'Needs TI BASIC.' }]));
    expect(titles[0].files[0]).toMatchObject({ media: 'disk', label: 'Disk 1 of 2', note: 'Needs TI BASIC.' });
    expect(titles[0].files[0].tested).toBeUndefined();
  });

  it('leaves out a record that has no file', () => {
    expect(build(record([]))).toEqual({ titles: [], skipped: [] });
  });
});

describe('browsing', () => {
  const title = (name: string, media: Ti99Media, extra: Partial<Ti99Title> = {}): Ti99Title =>
    ({ title: name, genre: 'Utility', files: [{ media, dumps: [] }], ...extra });
  const titles = [title('Parsec', 'cartridge', { year: 1982, publisher: 'Texas Instruments' }), title('Parsec Editor', 'disk', { genre: 'Puzzle Game', tags: ['public-domain'] })];
  const found = (query: string, media: Ti99Media[] = [], genres: string[] = [], origins: Ti99Origin[] = []) => titles
    .filter(t => matchesTi99Title(t, parseLibraryQuery(query), { media: new Set(media), genres: new Set(genres), origins: new Set(origins) })).map(t => t.title);

  it('by name, publisher and year', () => {
    expect(found('parsec -editor')).toEqual(['Parsec']);
    expect(found('publisher:texas')).toEqual(['Parsec']);
    expect(found('year:1982')).toEqual(['Parsec']);
  });

  it('by medium, genre and origin', () => {
    expect(found('', ['disk'])).toEqual(['Parsec Editor']);
    expect(found('', ['cartridge'], ['Puzzle Game'])).toEqual([]);
    expect(found('', [], [], ['free'])).toEqual(['Parsec Editor']);
    expect(found('', [], [], ['commercial'])).toEqual(['Parsec']);
  });
});
