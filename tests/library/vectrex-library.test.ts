/**
 * Grouping a TOSEC Vectrex set into library entries. The rules under test:
 *   - one entry per title/date/publisher (+ demo/dev status);
 *   - dumps best first: clean, then [a], then hacks; bad dumps dropped when a
 *     good sibling exists, kept and marked when they are all there is;
 *   - images without the "g GCE" header the BIOS requires are not carts;
 *   - each dump carries its CRC32 and the link it is downloaded from.
 */
import { describe, it, expect } from 'vitest';
import { parseLibraryQuery } from '@/library/catalog.ts';
import {
  vectrexTitleIds,
  buildVectrexTitles, describeVectrexDump, matchesVectrexGame, NO_VECTREX_FILTERS, vectrexCartFileName, vectrexOrigin,
  type VectrexFile, type VectrexFilters, type VectrexSourceFile, type VectrexTitle,
} from '@/library/vectrex-library.ts';

/** A cartridge image: the BIOS's "g GCE 1982",$80 signature then `fill`. */
function cart(fill: number, size = 32): Uint8Array {
  const d = new Uint8Array(size).fill(fill);
  d.set([0x67, 0x20, 0x47, 0x43, 0x45, 0x20, 0x31, 0x39, 0x38, 0x32, 0x80]);
  return d;
}
const src = (fileName: string, data: Uint8Array, category = 'Games'): VectrexSourceFile => ({ category, fileName, link: `tosec:${fileName}`, data });

describe('buildVectrexTitles', () => {
  it('groups the dumps of one title and puts the clean one first', () => {
    const { titles } = buildVectrexTitles([
      src('Armor Attack (1982)(GCE)[h][a].bin', cart(3)),
      src('Armor Attack (1982)(GCE).bin', cart(1)),
      src('Armor Attack (1982)(GCE)[a].bin', cart(2)),
    ]);
    expect(titles).toHaveLength(1);
    expect(titles[0].files.map(f => f.label ?? '')).toEqual(['', '[a]', '[h][a]']);
  });

  it('drops a bad dump that has a good sibling, and reports it', () => {
    const { titles, skipped } = buildVectrexTitles([
      src('Spinball (1983)(GCE)[b2].bin', cart(9)),
      src('Spinball (1983)(GCE).bin', cart(1)),
    ]);
    expect(titles[0].files).toHaveLength(1);
    expect(titles[0].files[0].bad).toBeUndefined();
    expect(skipped).toEqual([{ fileName: 'Spinball (1983)(GCE)[b2].bin', reason: 'bad dump with a good sibling' }]);
  });

  it('keeps a title whose only dump is bad, marked bad', () => {
    const { titles } = buildVectrexTitles([src('Mail Plane (1983)(GCE)(proto)[b].bin', cart(4))]);
    expect(titles[0].files[0].bad).toBe(true);
    expect(titles[0].status).toBe('proto');
  });

  it('skips images the BIOS would not run as a cart', () => {
    const systemRom = new Uint8Array(8192).fill(0xED); // Mine Storm at E000: no header
    const { titles, skipped } = buildVectrexTitles([src('Mine Storm (1982)(GCE).bin', systemRom)]);
    expect(titles).toEqual([]);
    expect(skipped[0].reason).toBe('no "g GCE" cartridge header');
  });

  it('keeps different releases of a title apart', () => {
    const { titles } = buildVectrexTitles([
      src('Vecsports Boxing (demo) (2000)(Parssinen, Manu)(PD).bin', cart(1)),
      src('Vecsports Boxing (2002)(Parssinen, Manu).bin', cart(2)),
    ]);
    expect(titles.map(t => [t.year, t.demo ?? false])).toEqual([[2000, true], [2002, false]]);
  });

  it('gives each dump its size, checksum and link, even an image shared by two titles', () => {
    const { titles } = buildVectrexTitles([
      src('Game A (1999)(Someone)(PD).bin', cart(7)),
      src('Game B (1999)(Someone)(PD).bin', cart(7)),
    ]);
    // CRC-32 (IEEE) of this 32-byte image, worked out independently with
    // Python's zlib.crc32.
    expect(titles.map(t => t.files)).toEqual([
      [{ size: 32, crc32: '9f9657bb', links: ['tosec:Game A (1999)(Someone)(PD).bin'] }],
      [{ size: 32, crc32: '9f9657bb', links: ['tosec:Game B (1999)(Someone)(PD).bin'] }],
    ]);
  });

  it('records an unknown publisher and year as none, and the release details TOSEC gives', () => {
    const { titles } = buildVectrexTitles([src('Abyss (19xx)(-)(PD)(preview).bin', cart(5))]);
    expect(titles[0].publishers).toEqual([]);
    expect(titles[0].year).toBeUndefined();
    expect(titles[0].copyright).toBe('PD');
    expect(titles[0].status).toBe('preview');
  });

  it('turns hardware notes into tags and leaves them out of the dump label', () => {
    const { titles } = buildVectrexTitles([
      src('Art Master (1983)(GCE)[lightpen].bin', cart(1), 'Applications'),
      src('Armor Attack (1982)(GCE)[h][a][spinner controller].bin', cart(2)),
    ]);
    const art = titles.find(t => t.title === 'Art Master')!;
    expect(art.hardware).toEqual(['lightpen']);
    expect(art.files[0].label).toBeUndefined();
    expect(art.category).toBe('Applications');
    const armor = titles.find(t => t.title === 'Armor Attack')!;
    expect(armor.hardware).toEqual(['spinner']);
    expect(armor.files[0].label).toBe('[h][a]');
  });

  it('strips TOSEC\'s unidentified prefix from the title', () => {
    const { titles } = buildVectrexTitles([src('ZZZ-UNK-VecVoice (2002)(Hutchinson, Richard).bin', cart(1))]);
    expect(titles[0].title).toBe('VecVoice');
  });

  it('gives each title an id, which its pictures are named after', () => {
    const { titles } = buildVectrexTitles([src('ZZZ-UNK-VecVoice (2002)(Hutchinson, Richard).bin', cart(1))]);
    expect(titles[0].id).toBe('vectrex-vecvoice-2002');
  });

  it('tells two titles of one name and year apart', () => {
    const titles = [{ title: 'Star Trek - The Motion Picture', year: 1982 }, { title: 'Star Trek: The Motion Picture', year: 1982 }, { title: 'Star Trek' }];
    expect(vectrexTitleIds(titles)).toEqual(['vectrex-star-trek-the-motion-picture-1982', 'vectrex-star-trek-the-motion-picture-1982-2', 'vectrex-star-trek']);
  });
});

// ── Browsing ──────────────────────────────────────────────────────────────

function game(over: Partial<VectrexTitle> = {}): VectrexTitle {
  return { id: 'vectrex-armor-attack-1982', title: 'Armor Attack', year: 1982, publishers: ['GCE'], category: 'Games', files: [dump()], ...over };
}
const dump = (label?: string, bad?: true): VectrexFile => ({ links: ['tosec:x.zip'], size: 4096, crc32: 'b7510971', label, bad });
const only = (over: Partial<VectrexFilters>): VectrexFilters => ({ ...NO_VECTREX_FILTERS, ...over });
const matches = (g: VectrexTitle, q: string, f: VectrexFilters = NO_VECTREX_FILTERS) => matchesVectrexGame(g, parseLibraryQuery(q), f);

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
    expect(matches(game({ year: undefined }), 'year:1982-1983')).toBe(false);
  });

  it('keeps titles in any chosen category', () => {
    const f = only({ categories: new Set(['Games', 'Applications']) });
    expect(matches(game({ category: 'Applications' }), '', f)).toBe(true);
    expect(matches(game({ category: 'Demos - Music' }), '', f)).toBe(false);
  });

  it('filters by origin and by release status', () => {
    expect(matches(game({ copyright: 'PD' }), '', only({ origins: new Set(['commercial']) }))).toBe(false);
    expect(matches(game({ status: 'proto' }), '', only({ status: new Set(['release']) }))).toBe(false);
    expect(matches(game({ status: 'beta' }), '', only({ status: new Set(['prototype']) }))).toBe(true);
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
    expect(vectrexCartFileName(game({ year: undefined, publishers: [] }), dump())).toBe('Armor Attack (19xx)(-).bin');
    expect(vectrexCartFileName(game({ publishers: ['GCE', 'MB'] }), dump())).toBe('Armor Attack (1982)(GCE - MB).bin');
  });

  it('replaces characters a file name cannot hold', () => {
    expect(vectrexCartFileName(game({ title: 'AC/DC: Live?' }), dump())).toBe('AC-DC- Live- (1982)(GCE).bin');
  });
});

describe('describeVectrexDump', () => {
  it('calls an unlabelled dump clean, or bad when it is the only (bad) dump', () => {
    expect(describeVectrexDump(dump())).toBe('Clean dump');
    expect(describeVectrexDump(dump(undefined, true))).toBe('Bad dump');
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
