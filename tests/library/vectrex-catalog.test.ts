/**
 * Grouping a TOSEC Vectrex set into library entries. The rules under test:
 *   - one entry per title/date/publisher (+ demo/dev status);
 *   - dumps best first: clean, then [a], then hacks; bad dumps dropped when a
 *     good sibling exists, kept and marked when they are all there is;
 *   - images without the "g GCE" header the BIOS requires are not carts;
 *   - files are named by CRC32 and stored once.
 */
import { describe, it, expect } from 'vitest';
import { parseLibraryQuery } from '@/library/catalog.ts';
import {
  buildVectrexCatalog, describeVectrexDump, matchesVectrexGame, NO_VECTREX_FILTERS, resolveVectrexGame,
  vectrexCartFileName, vectrexFileUrl, vectrexOrigin, type VectrexFilters, type VectrexGame, type VectrexGameFile,
  type VectrexSourceFile,
} from '@/library/vectrex-catalog.ts';

/** A cartridge image: the BIOS's "g GCE 1982",$80 signature then `fill`. */
function cart(fill: number, size = 32): Uint8Array {
  const d = new Uint8Array(size).fill(fill);
  d.set([0x67, 0x20, 0x47, 0x43, 0x45, 0x20, 0x31, 0x39, 0x38, 0x32, 0x80]);
  return d;
}
const src = (fileName: string, data: Uint8Array, category = 'Games'): VectrexSourceFile => ({ category, fileName, data });

describe('buildVectrexCatalog', () => {
  it('groups the dumps of one title and puts the clean one first', () => {
    const { catalog } = buildVectrexCatalog([
      src('Armor Attack (1982)(GCE)[h][a].bin', cart(3)),
      src('Armor Attack (1982)(GCE).bin', cart(1)),
      src('Armor Attack (1982)(GCE)[a].bin', cart(2)),
    ]);
    expect(catalog.games).toHaveLength(1);
    expect(catalog.games[0].f.map(f => f.l ?? '')).toEqual(['', '[a]', '[h][a]']);
  });

  it('drops a bad dump that has a good sibling, and reports it', () => {
    const { catalog, skipped } = buildVectrexCatalog([
      src('Spinball (1983)(GCE)[b2].bin', cart(9)),
      src('Spinball (1983)(GCE).bin', cart(1)),
    ]);
    expect(catalog.games[0].f).toHaveLength(1);
    expect(catalog.games[0].f[0].b).toBeUndefined();
    expect(skipped).toEqual([{ fileName: 'Spinball (1983)(GCE)[b2].bin', reason: 'bad dump with a good sibling' }]);
  });

  it('keeps a title whose only dump is bad, marked bad', () => {
    const { catalog } = buildVectrexCatalog([src('Mail Plane (1983)(GCE)(proto)[b].bin', cart(4))]);
    expect(catalog.games[0].f[0].b).toBe(1);
    expect(catalog.games[0].v).toBe('proto');
  });

  it('skips images the BIOS would not run as a cart', () => {
    const systemRom = new Uint8Array(8192).fill(0xED); // Mine Storm at E000: no header
    const { catalog, skipped } = buildVectrexCatalog([src('Mine Storm (1982)(GCE).bin', systemRom)]);
    expect(catalog.games).toEqual([]);
    expect(skipped[0].reason).toBe('no "g GCE" cartridge header');
  });

  it('keeps different releases of a title apart', () => {
    const { catalog } = buildVectrexCatalog([
      src('Vecsports Boxing (demo) (2000)(Parssinen, Manu)(PD).bin', cart(1)),
      src('Vecsports Boxing (2002)(Parssinen, Manu).bin', cart(2)),
    ]);
    expect(catalog.games.map(g => [g.y, g.d ?? 0])).toEqual([[2000, 1], [2002, 0]]);
  });

  it('names files by CRC32 and stores an image shared by two names once', () => {
    const same = cart(7);
    const { catalog, files } = buildVectrexCatalog([
      src('Game A (1999)(Someone)(PD).bin', same),
      src('Game B (1999)(Someone)(PD).bin', same.slice()),
    ]);
    // CRC-32 (IEEE) of this 32-byte image, worked out independently with
    // Python's zlib.crc32.
    expect(catalog.games[0].f[0].h).toBe('9f9657bb');
    expect(catalog.games[1].f[0].h).toBe('9f9657bb');
    expect([...files.keys()]).toEqual(['9f9657bb']);
  });

  it('turns hardware notes into tags and leaves them out of the dump label', () => {
    const { catalog } = buildVectrexCatalog([
      src('Art Master (1983)(GCE)[lightpen].bin', cart(1), 'Applications'),
      src('Armor Attack (1982)(GCE)[h][a][spinner controller].bin', cart(2)),
    ]);
    const art = catalog.games.find(g => g.t === 'Art Master')!;
    expect(art.n).toEqual(['lightpen']);
    expect(art.f[0].l).toBeUndefined();
    expect(catalog.categories[art.c]).toBe('Applications');
    const armor = catalog.games.find(g => g.t === 'Armor Attack')!;
    expect(armor.n).toEqual(['spinner']);
    expect(armor.f[0].l).toBe('[h][a]');
  });

  it('strips TOSEC\'s unidentified prefix from the title', () => {
    const { catalog } = buildVectrexCatalog([src('ZZZ-UNK-VecVoice (2002)(Hutchinson, Richard).bin', cart(1))]);
    expect(catalog.games[0].t).toBe('VecVoice');
  });
});

describe('resolveVectrexGame', () => {
  it('expands indices and links each dump to its R2 file', () => {
    const { catalog } = buildVectrexCatalog([src('Abyss (1999)(-)(PD)(preview).bin', cart(5))]);
    const g = resolveVectrexGame(catalog.games[0], catalog);
    expect(g.publishers).toEqual([]);
    expect(g.copyright).toBe('PD');
    expect(g.devStatus).toBe('preview');
    expect(g.files[0].link).toBe(`/vectrex/${catalog.games[0].f[0].h}.bin`);
  });
});

// ── Browsing ──────────────────────────────────────────────────────────────

function game(over: Partial<VectrexGame> = {}): VectrexGame {
  return {
    title: 'Armor Attack', year: 1982, publishers: ['GCE'], category: 'Games', copyright: '',
    devStatus: '', demo: false, hardware: [], files: [{ link: '/vectrex/b7510971.bin', size: 4096, label: '', bad: false }],
    ...over,
  };
}
const dump = (label: string, bad = false): VectrexGameFile => ({ link: '/vectrex/00000000.bin', size: 4096, label, bad });
const only = (over: Partial<VectrexFilters>): VectrexFilters => ({ ...NO_VECTREX_FILTERS, ...over });
const matches = (g: VectrexGame, q: string, f: VectrexFilters = NO_VECTREX_FILTERS) => matchesVectrexGame(g, parseLibraryQuery(q), f);

describe('vectrexOrigin', () => {
  it('counts public-domain and freeware titles as homebrew, anything else as commercial', () => {
    expect(vectrexOrigin(game({ copyright: 'PD' }))).toBe('homebrew');
    expect(vectrexOrigin(game({ copyright: 'FW' }))).toBe('homebrew');
    expect(vectrexOrigin(game())).toBe('commercial');
  });
});

describe('matchesVectrexGame', () => {
  it('lists everything with no search and no filters', () => {
    expect(matches(game(), '')).toBe(true);
  });

  it('searches titles case-blind and excludes -terms', () => {
    expect(matches(game(), 'ARMOR')).toBe(true);
    expect(matches(game(), 'armor -attack')).toBe(false);
    expect(matches(game(), 'berzerk')).toBe(false);
  });

  it('matches a publisher against any of the title publishers', () => {
    const g = game({ publishers: ['GCE', 'Milton Bradley'] });
    expect(matches(g, 'publisher:milton')).toBe(true);
    expect(matches(g, 'publisher:parker')).toBe(false);
  });

  it('leaves out undated titles once a year bound is given', () => {
    expect(matches(game({ year: 1983 }), 'year:1982-1983')).toBe(true);
    expect(matches(game({ year: 1984 }), 'year:1982-1983')).toBe(false);
    expect(matches(game({ year: null }), 'year:1982-1983')).toBe(false);
  });

  it('keeps titles in any chosen category', () => {
    const f = only({ categories: new Set(['Games', 'Applications']) });
    expect(matches(game({ category: 'Applications' }), '', f)).toBe(true);
    expect(matches(game({ category: 'Demos - Music' }), '', f)).toBe(false);
  });

  it('filters by origin and by release status', () => {
    expect(matches(game({ copyright: 'PD' }), '', only({ origins: new Set(['commercial']) }))).toBe(false);
    expect(matches(game({ devStatus: 'proto' }), '', only({ status: new Set(['release']) }))).toBe(false);
    expect(matches(game({ devStatus: 'beta' }), '', only({ status: new Set(['prototype']) }))).toBe(true);
  });

  it('treats a title with no accessory tag as controller-only', () => {
    const controller = only({ hardware: new Set(['controller']) });
    expect(matches(game(), '', controller)).toBe(true);
    expect(matches(game({ hardware: ['lightpen'] }), '', controller)).toBe(false);
    expect(matches(game({ hardware: ['lightpen'] }), '', only({ hardware: new Set(['lightpen']) }))).toBe(true);
  });
});

describe('vectrexCartFileName', () => {
  it('names a dump TOSEC-style, with its brackets', () => {
    expect(vectrexCartFileName(game(), dump('[h]'))).toBe('Armor Attack (1982)(GCE)[h].bin');
  });

  it('fills in an unknown date and publisher, and joins several publishers', () => {
    expect(vectrexCartFileName(game({ year: null, publishers: [] }), dump(''))).toBe('Armor Attack (19xx)(-).bin');
    expect(vectrexCartFileName(game({ publishers: ['GCE', 'MB'] }), dump(''))).toBe('Armor Attack (1982)(GCE - MB).bin');
  });

  it('replaces characters a file name cannot hold', () => {
    expect(vectrexCartFileName(game({ title: 'AC/DC: Live?' }), dump(''))).toBe('AC-DC- Live- (1982)(GCE).bin');
  });
});

describe('describeVectrexDump', () => {
  it('calls an unlabelled dump clean, or bad when it is the only (bad) dump', () => {
    expect(describeVectrexDump(dump(''))).toBe('Clean dump');
    expect(describeVectrexDump(dump('', true))).toBe('Bad dump');
  });

  it('spells out TOSEC flags, numbered or with a note', () => {
    expect(describeVectrexDump(dump('[h][a]'))).toBe('hack, alternate');
    expect(describeVectrexDump(dump('[a2]'))).toBe('alternate');
    expect(describeVectrexDump(dump('[h Fred Taft]'))).toBe('hack (Fred Taft)');
    expect(describeVectrexDump(dump('[!]'))).toBe('verified');
  });

  it('keeps brackets that are not dump flags as written', () => {
    expect(describeVectrexDump(dump('[64k]'))).toBe('64k');
    // Starts with a flag letter but is a word, not a flag.
    expect(describeVectrexDump(dump('[hidden]'))).toBe('hidden');
  });
});

describe('vectrexFileUrl', () => {
  it('points at the R2 copy only', () => {
    expect(vectrexFileUrl(dump(''))).toBe('https://zx84files.bitsparse.com/library/vectrex/00000000.bin');
  });
});
