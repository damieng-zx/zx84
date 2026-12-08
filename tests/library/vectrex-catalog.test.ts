/**
 * Grouping a TOSEC Vectrex set into library entries. The rules under test:
 *   - one entry per title/date/publisher (+ demo/dev status);
 *   - dumps best first: clean, then [a], then hacks; bad dumps dropped when a
 *     good sibling exists, kept and marked when they are all there is;
 *   - images without the "g GCE" header the BIOS requires are not carts;
 *   - files are named by CRC32 and stored once.
 */
import { describe, it, expect } from 'vitest';
import { buildVectrexCatalog, resolveVectrexGame, type VectrexSourceFile } from '@/library/vectrex-catalog.ts';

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
