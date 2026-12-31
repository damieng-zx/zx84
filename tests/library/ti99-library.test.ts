/**
 * Turning 8bitdb records into the TI-99/4A library. The rules under test: a
 * cartridge keeps all its chips in order under their own names, a file with a
 * chip missing is left out whole, and what was not seen running says so.
 */
import { describe, expect, it } from 'vitest';
import { parseLibraryQuery } from '@/library/catalog.ts';
import type { CatalogueFile, CatalogueTitle } from '@/library/catalogue.ts';
import { libraryShotUrl } from '@/library/library-source.ts';
import { blankTiDisk } from '@/media/floppy/ti-disk.ts';
import { buildTi99Library, diskStart, matchesTi99Title, type DownloadedFile, type Ti99Media, type Ti99Origin, type Ti99Title } from '@/library/ti99-library.ts';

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

  it('names the pictures there are of a title, and says nothing where there are none', () => {
    const { titles } = buildTi99Library([record([{}]), record([{}], { id: 'ti99-alpiner', title: 'Alpiner' })], SOURCES, DOWNLOADS,
      new Map([['ti99-alpiner', ['loading', 'running']]]));
    expect(titles.map(t => [t.id, t.shots])).toEqual([['ti99-alpiner', ['loading', 'running']], ['ti99-parsec', undefined]]);
    expect('shots' in titles[1]).toBe(false);
    expect(libraryShotUrl('ti99', 'running', 'ti99-alpiner')).toBe('https://zx84files.bitsparse.com/library/ti99/screenshots/running/ti99-alpiner.webp');
  });

  it('leaves out a record that has no file', () => {
    expect(build(record([]))).toEqual({ titles: [], skipped: [] });
  });
});

describe('how a disk is started', () => {
  const start = (steps: string) => { const { cartridge, start: typed } = diskStart(steps, 0); return [cartridge, typed]; };

  it('is what was typed to its cartridge until the program ran, and no more', () => {
    expect(start('cart:ti99-editor-assembler wait:60 key:5 wait:60 type:DSK1.UTIL1 key:enter wait:900 film:3:200 key:space'))
      .toEqual(['editor-assembler', '5DSK1.UTIL1\n']);
    // Object code: ENTER for no more files, and then the name to start at.
    expect(start('cart:ti99-editor-assembler key:3 type:DSK1.TOMB key:enter wait:4500 key:enter type:START key:enter film:2:200 key:1'))
      .toEqual(['editor-assembler', '3DSK1.TOMB\n\nSTART\n']);
    expect(start('cart:ti99-adventure wait:120 shot key:enter type:DSK1.PIRATE key:enter wait:300 key:enter type:NO key:enter'))
      .toEqual(['adventure', '\nDSK1.PIRATE\n']);
    expect(start('cart:ti99-tunnels-of-doom wait:60 key:space wait:200 key:2 type:QUEST key:enter wait:1500 key:1'))
      .toEqual(['tunnels-of-doom', ' 2QUEST\n']);
  });
  it('is nothing for PLATO, whose keys after it are the lesson\'s', () => {
    expect(start('cart:ti99-plato-interpreter film:5:240 key:enter film:5:240 key:1')).toEqual(['plato', undefined]);
  });
  it('is RUN in Extended BASIC, also where the program was loaded first', () => {
    expect(start('wait:300 type:RUN key:space type:"DSK1.SORT1" key:enter film:8:240 key:1')).toEqual([undefined, 'RUN "DSK1.SORT1"\n']);
    expect(start('wait:120 type:OLD_DSK1.MARKET key:enter wait:900 type:RUN key:enter shot')).toEqual([undefined, 'RUN "DSK1.MARKET"\n']);
  });
  it('is nothing for keys pressed in a program that started by itself', () => {
    expect(start('wait:4500 shot key:enter wait:300 type:DSK1.ANIMALS key:enter')).toEqual([undefined, undefined]);
  });

  /** A disk that holds one program of this name. */
  function disk(name: string): Uint8Array {
    const data = blankTiDisk(1);
    data.set([0, 2], 256);
    data.set(bytes(name.padEnd(10)), 512);
    return data;
  }
  const disks = new Map<string, DownloadedFile[]>([[at('one'), [{ name: 'one.dsk', data: disk('GAME') }]], [at('two'), [{ name: 'two.dsk', data: disk('LOAD') }]]]);
  const files = (started: ReturnType<typeof diskStart>) => buildTi99Library(
    [record(['one', 'two'].map(name => ({ format: 'ti99-disk', url: at(name), filename: `${name}.dsk` })))],
    SOURCES, disks, new Map(), new Map([['ti99-parsec', started]]),
  ).titles[0].files.map(f => [f.cartridge, f.start]);

  it('goes with the disk that was started, and its cartridge with them all', () => {
    expect(files({ file: 0, cartridge: 'editor-assembler', start: '5DSK1.A\n' })).toEqual([['editor-assembler', '5DSK1.A\n'], ['editor-assembler', undefined]]);
  });
  it('is left out where LOAD starts the disk, but only in Extended BASIC', () => {
    expect([files({ file: 0, start: 'RUN "DSK1.A"\n' })[0][1], files({ file: 1, start: 'RUN "DSK1.A"\n' })[1][1]]).toEqual(['RUN "DSK1.A"\n', undefined]);
    expect(files({ file: 1, cartridge: 'editor-assembler', start: '5DSK1.A\n' })[1][1]).toBe('5DSK1.A\n');
  });
});

describe('browsing', () => {
  const title = (name: string, media: Ti99Media, extra: Partial<Ti99Title> = {}): Ti99Title =>
    ({ id: name, title: name, genre: 'Utility', files: [{ media, dumps: [] }], ...extra });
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
