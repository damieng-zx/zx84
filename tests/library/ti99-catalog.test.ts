/** Grouping TOSEC's TI-99/4A set into library entries, one zip a chip or disk. */

import { describe, expect, it } from 'vitest';
import { parseLibraryQuery } from '@/library/catalog.ts';
import {
  buildTi99Catalog, matchesTi99Title, resolveTi99Titles, ti99FileUrl, ti99Items, type Ti99Media, type Ti99SourceFile,
} from '@/library/ti99-catalog.ts';

const cart = (name: string): Ti99SourceFile => ({ media: 'cartridge', name });
const disk = (name: string): Ti99SourceFile => ({ media: 'disk', name });
const build = (sources: Ti99SourceFile[], refuse: (media: Ti99Media, names: readonly string[]) => string | null = () => null) =>
  buildTi99Catalog(sources, refuse);

describe('grouping the set', () => {
  it('puts the parts of a cartridge in order, in one version', () => {
    const { catalog } = build([
      cart('Championship Baseball (1983)(Milton Bradley)(Part 2 of 2)[MBX][PHM 3148]'),
      cart('Championship Baseball (1983)(Milton Bradley)(Part 1 of 2)[MBX][PHM 3148]'),
    ]);
    expect(catalog.games).toEqual([{
      t: 'Championship Baseball', y: 1983, p: [0],
      v: [{
        n: ['Championship Baseball (1983)(Milton Bradley)(Part 1 of 2)[MBX][PHM 3148]',
          'Championship Baseball (1983)(Milton Bradley)(Part 2 of 2)[MBX][PHM 3148]'],
        l: '[MBX]',
      }],
    }]);
    expect(catalog.publishers).toEqual(['Milton Bradley']);
  });

  it('leaves out a cartridge with a part missing, but keeps a disk set', () => {
    const { catalog, skipped } = build([
      cart('Strike Three (1988)(John Phillips)(Part 1 of 2)'), disk('Course (1982)(TI)(Disk 2 of 4)'),
    ]);
    expect(catalog.games.map((g) => g.t)).toEqual(['Course']);
    expect(skipped.map((s) => s.reason)).toEqual(['part of the cartridge is missing from the set']);
  });

  it('puts the clean dump first and drops a bad one beside it', () => {
    const { catalog, skipped } = build([
      cart('Parsec (1982)(TI)[b]'), cart('Parsec (1982)(TI)[a]'), cart('Parsec (1982)(TI)'),
    ]);
    expect(catalog.games[0].v.map((v) => v.l ?? '')).toEqual(['', '[a]']);
    expect(skipped).toEqual([{ name: 'Parsec (1982)(TI)[b]', reason: 'bad dump with a good one beside it' }]);
  });

  it('keeps a bad dump, marked, when it is the only one zx84 can load', () => {
    const { catalog } = build([cart('Parsec (1982)(TI)[b]'), cart('Parsec (1982)(TI)')],
      (_, [name]) => (name.endsWith('[b]') ? null : 'no'));
    expect(catalog.games[0].v).toEqual([{ n: ['Parsec (1982)(TI)[b]'], l: '[b]', b: 1 }]);
  });

  it('keeps a disk apart from a cartridge of the same name', () => {
    const { catalog } = build([cart('Berlin (19xx)(-)'), disk('Berlin (19xx)(-)')]);
    expect(catalog.games.map((g) => g.d ?? 0).sort()).toEqual([0, 1]);
    expect(catalog.games[0].y).toBeUndefined();
  });
});

describe('what a click loads', () => {
  const items = (sources: Ti99SourceFile[]) => ti99Items(resolveTi99Titles(build(sources).catalog)[0]);

  it('a cartridge whole, a disk set one disk at a time', () => {
    expect(items([cart('A (1982)(TI)(Part 1 of 2)'), cart('A (1982)(TI)(Part 2 of 2)')]).map((i) => i.names.length)).toEqual([2]);
    expect(items([disk('B (1982)(TI)(Disk 2 of 2)'), disk('B (1982)(TI)(Disk 1 of 2)')]).map((i) => [i.names, i.label])).toEqual([
      [['B (1982)(TI)(Disk 1 of 2)'], 'Disk 1 of 2'], [['B (1982)(TI)(Disk 2 of 2)'], 'Disk 2 of 2'],
    ]);
  });

  it('says which cartridge a disk needs', () => {
    expect(items([disk('C (1989)(-)[req. PHM 3026]')])[0].label).toBe('needs Extended BASIC');
    expect(items([disk('C (1989)(-)[requires PHM 9999]')])[0].label).toBe('needs PHM 9999');
  });

  it('is one zip inside the set on archive.org', () => {
    expect(ti99FileUrl('disk', 'A & B (19xx)(-)')).toBe(
      'https://archive.org/download/Texas_Instruments_TI-99_4a_TOSEC_2012_04_23/Texas_Instruments_TI-99_4a_TOSEC_2012_04_23.zip/'
      + 'Texas%20Instruments%20TI-99%204A%20%5BTOSEC%5D%2FVarious%2FA%20%26%20B%20(19xx)(-).zip');
  });
});

describe('searching', () => {
  const titles = resolveTi99Titles(build([
    cart('Parsec (1982)(Texas Instruments)'), disk('Parsec Editor (1986)(J. Smith)(PD)'), disk('Old Thing (19xx)(-)'),
  ]).catalog);
  const found = (query: string, media: Ti99Media[] = [], origins: ('commercial' | 'free')[] = []) => titles
    .filter((t) => matchesTi99Title(t, parseLibraryQuery(query), { media: new Set(media), origins: new Set(origins) }))
    .map((t) => t.title);

  it('by title, medium and origin', () => {
    expect(found('')).toHaveLength(3);
    expect(found('parsec')).toEqual(['Parsec', 'Parsec Editor']);
    expect(found('parsec', ['disk'])).toEqual(['Parsec Editor']);
    expect(found('', [], ['free'])).toEqual(['Parsec Editor']);
    expect(found('', ['cartridge', 'disk'], ['commercial'])).toEqual(['Old Thing', 'Parsec']);
  });
});
