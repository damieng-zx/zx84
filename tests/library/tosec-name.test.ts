/**
 * TOSEC name parsing, against the TOSEC Naming Convention (tosecdev.org):
 * title, optional demo marker, mandatory date and publisher, value-recognised
 * optional fields, then dump flags and "more info" in square brackets. The
 * names are real ones from the GCE Vectrex TOSEC set.
 */
import { describe, it, expect } from 'vitest';
import { parseTosecName, hasDumpFlag } from '@/library/tosec-name.ts';

describe('parseTosecName', () => {
  it('reads the two mandatory fields', () => {
    const n = parseTosecName('Spinball (1983)(GCE).bin')!;
    expect(n.title).toBe('Spinball');
    expect(n.date).toBe('1983');
    expect(n.year).toBe(1983);
    expect(n.publishers).toEqual(['GCE']);
    expect(n.flags).toEqual([]);
    expect(n.moreInfo).toEqual([]);
  });

  it('keeps a version inside the title', () => {
    expect(parseTosecName('Mine Storm v2.00 (1998)(Salomon, Christopher)(PD).bin')!.title).toBe('Mine Storm v2.00');
  });

  it('takes the demo marker before the date', () => {
    const n = parseTosecName("Vecsports Boxing (demo) (2000)(Parssinen, Manu)(PD)[a].bin")!;
    expect(n.title).toBe('Vecsports Boxing');
    expect(n.demo).toBe('demo');
    expect(n.year).toBe(2000);
    expect(n.copyright).toBe('PD');
    expect(n.flags).toEqual([{ code: 'a' }]);
  });

  it('treats "-" as an unknown publisher, not a publisher called "-"', () => {
    expect(parseTosecName('Abyss (1999)(-)(PD)(preview).bin')!.publishers).toEqual([]);
  });

  it('splits several publishers on " - "', () => {
    expect(parseTosecName('Vector Vaders (2001)(Salomon, Christopher - Woloch, Kurt)(PD).bin')!.publishers)
      .toEqual(['Salomon, Christopher', 'Woloch, Kurt']);
  });

  it('recognises the optional fields by value, whatever their order of presence', () => {
    const n = parseTosecName('Abyss (1999)(-)(PD)(preview).bin')!;
    expect(n.copyright).toBe('PD');
    expect(n.devStatus).toBe('preview');
    expect(n.other).toEqual([]);
    expect(parseTosecName('Test rev4 (1982)(GCE)(proto).bin')!.devStatus).toBe('proto');
  });

  it('gives no year for an unknown decade or year', () => {
    expect(parseTosecName('Spectrum I+ (198x)(RA+A)(proto).bin')!.year).toBeNull();
    expect(parseTosecName('Something (19xx)(-).bin')!.year).toBeNull();
  });

  it('takes the year from a full date', () => {
    const n = parseTosecName('Thing (2003-05-12)(Someone).bin')!;
    expect(n.date).toBe('2003-05-12');
    expect(n.year).toBe(2003);
  });

  it('reads numbered flags and flags with a note', () => {
    const n = parseTosecName('Mine Storm (1982)(GCE)[h RLB][o2][b].bin')!;
    expect(n.flags).toEqual([{ code: 'h', note: 'RLB' }, { code: 'o', n: 2 }, { code: 'b' }]);
    expect(hasDumpFlag(n, 'b')).toBe(true);
    expect(hasDumpFlag(n, 'a')).toBe(false);
  });

  it('does not mistake more-info words that start with a flag letter for flags', () => {
    // "analog…" starts with a, "final" with f, "vaboom!" with v, "Req…" is
    // capitalised: none is a dump flag.
    expect(parseTosecName('Game (1983)(GCE)[analog version].bin')!.flags).toEqual([]);
    expect(parseTosecName('Game (1983)(GCE)[final].bin')!.moreInfo).toEqual(['final']);
    expect(parseTosecName('Game (1983)(GCE)[vaboom!].bin')!.moreInfo).toEqual(['vaboom!']);
    const n = parseTosecName('Dark Tower (1983)(GCE)(proto)[b][Req 32k].bin')!;
    expect(n.flags).toEqual([{ code: 'b' }]);
    expect(n.moreInfo).toEqual(['Req 32k']);
  });

  it('tells "tr" (translation) from "t" (trainer)', () => {
    expect(parseTosecName('Game (1983)(GCE)[tr de].bin')!.flags).toEqual([{ code: 'tr', note: 'de' }]);
    expect(parseTosecName('Game (1983)(GCE)[t +2].bin')!.flags).toEqual([{ code: 't', note: '+2' }]);
  });

  it('keeps more info that follows the flags', () => {
    const n = parseTosecName('Art Master (1983)(GCE)[b][lightpen].bin')!;
    expect(n.flags).toEqual([{ code: 'b' }]);
    expect(n.moreInfo).toEqual(['lightpen']);
  });

  it('rejects names that are not TOSEC names', () => {
    expect(parseTosecName('ZZZ-UNK-PDM.bin')).toBeNull();
    expect(parseTosecName('Title (GCE)(1983).bin')).toBeNull(); // date must come first
    expect(parseTosecName('Title (1983).bin')).toBeNull();      // publisher is mandatory
    expect(parseTosecName('Title (1983)(GCE)[a](PD).bin')).toBeNull(); // round after square
  });
});
