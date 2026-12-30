/**
 * Game library catalog helpers.
 *
 * Game files are tried CDN-first (the R2 public domain), then the zxfileserver
 * Worker; fileUrls returns those candidates in order. Absolute http(s) links are
 * the sole candidate. The bases are hard-coded here independently of the
 * implementation so a wrong base in the code is caught.
 */

import { describe, it, expect } from 'vitest';
import { fileUrls, basename, shortPublisher, resolveGame, planLoad, pickScreen, hasFormat, availableFormats, supportsMachine, parseLibraryQuery, inLanguage, applyFilters, languageCounts, UNKNOWN_LANGUAGE, type LibraryFormat, type LibraryMachine, CLONE_PENTAGON, CLONE_SCORPION, type RawCatalog, peripheralMenu } from '@/library/catalog.ts';

const CDN = 'https://zx84files.bitsparse.com/library';
const PROXY = 'https://zxfileserver.envytech.workers.dev';

describe('fileUrls', () => {
  it('tries the CDN first, then the worker, for /pub/ links', () => {
    expect(fileUrls('/pub/sinclair/games/m/ManicMiner.tzx.zip')).toEqual([
      `${CDN}/pub/sinclair/games/m/ManicMiner.tzx.zip`,
      `${PROXY}/pub/sinclair/games/m/ManicMiner.tzx.zip`,
    ]);
  });

  it('tries the CDN first, then the worker, for /zxdb/ links', () => {
    expect(fileUrls('/zxdb/sinclair/entries/0000001/Thing.tap.zip')).toEqual([
      `${CDN}/zxdb/sinclair/entries/0000001/Thing.tap.zip`,
      `${PROXY}/zxdb/sinclair/entries/0000001/Thing.tap.zip`,
    ]);
  });

  it('returns an absolute http(s) link as the sole candidate', () => {
    expect(fileUrls('https://example.com/Game.tzx.zip')).toEqual(['https://example.com/Game.tzx.zip']);
  });

  it('returns no candidates for an empty/missing link', () => {
    expect(fileUrls('')).toEqual([]);
    expect(fileUrls(undefined)).toEqual([]);
    expect(fileUrls(null)).toEqual([]);
  });

  it('handles a link without a leading slash without doubling it', () => {
    expect(fileUrls('other/x.zip')).toEqual([`${CDN}/other/x.zip`, `${PROXY}/other/x.zip`]);
  });
});

describe('parseLibraryQuery', () => {
  it('separates free title text from year: and publisher: tokens', () => {
    expect(parseLibraryQuery('manic year:1983 publisher:ocean'))
      .toEqual({ text: 'manic', negTerms: [], yearMin: 1983, yearMax: 1983, publisher: 'ocean' });
  });

  it('joins multiple free words and lower-cases everything', () => {
    expect(parseLibraryQuery('Jet Set Willy'))
      .toEqual({ text: 'jet set willy', negTerms: [], yearMin: null, yearMax: null, publisher: '' });
  });

  it('returns empty for a blank query', () => {
    expect(parseLibraryQuery('   ')).toEqual({ text: '', negTerms: [], yearMin: null, yearMax: null, publisher: '' });
  });

  it('ignores a non-numeric year token', () => {
    expect(parseLibraryQuery('year:abc thing').yearMin).toBeNull();
    expect(parseLibraryQuery('year:abc thing').yearMax).toBeNull();
    expect(parseLibraryQuery('year:abc thing').text).toBe('thing');
  });

  it('collects -word tokens as negative terms, keeping positive words', () => {
    expect(parseLibraryQuery('manic -demo -editor'))
      .toEqual({ text: 'manic', negTerms: ['demo', 'editor'], yearMin: null, yearMax: null, publisher: '' });
  });

  it('a bare "-" is not a negative term', () => {
    expect(parseLibraryQuery('- thing'))
      .toEqual({ text: '- thing', negTerms: [], yearMin: null, yearMax: null, publisher: '' });
  });

  it('parses a year range and normalises a reversed one', () => {
    expect(parseLibraryQuery('year:1983-1989'))
      .toEqual({ text: '', negTerms: [], yearMin: 1983, yearMax: 1989, publisher: '' });
    expect(parseLibraryQuery('year:1989-1983'))
      .toEqual({ text: '', negTerms: [], yearMin: 1983, yearMax: 1989, publisher: '' });
  });

  it('ignores open-ended year ranges (both bounds required)', () => {
    expect(parseLibraryQuery('year:1985-'))
      .toEqual({ text: '', negTerms: [], yearMin: null, yearMax: null, publisher: '' });
    expect(parseLibraryQuery('year:-1985'))
      .toEqual({ text: '', negTerms: [], yearMin: null, yearMax: null, publisher: '' });
  });
});

describe('shortPublisher', () => {
  it('strips trailing legal suffixes', () => {
    expect(shortPublisher('Mastertronic Ltd')).toBe('Mastertronic');
    expect(shortPublisher('Ocean Software Ltd')).toBe('Ocean Software');
    expect(shortPublisher('Domark Ltd')).toBe('Domark');
    expect(shortPublisher('CRL Group PLC')).toBe('CRL Group');
    expect(shortPublisher('Erbe Software, S.A.')).toBe('Erbe Software');
  });

  it('leaves brand-internal words and short names intact', () => {
    expect(shortPublisher('U.S. Gold Ltd')).toBe('U.S. Gold');   // "Gold" is not a suffix
    expect(shortPublisher('Virgin Games Ltd')).toBe('Virgin Games');
    expect(shortPublisher('CCS')).toBe('CCS');
    expect(shortPublisher('The Guild')).toBe('The Guild');
  });

  it('never returns empty', () => {
    expect(shortPublisher('Ltd')).toBe('Ltd');
  });
});

describe('basename', () => {
  it('extracts the filename from a deep path', () => {
    expect(basename('/pub/sinclair/games/m/ManicMiner.tzx.zip')).toBe('ManicMiner.tzx.zip');
  });

  it('returns the input when there is no slash', () => {
    expect(basename('JetPac.tap.zip')).toBe('JetPac.tap.zip');
  });
});

describe('resolveGame', () => {
  const cat: RawCatalog = {
    genres: ['Arcade: Action', 'Utility'],
    publishers: ['Ultimate', 'Ocean'],
    games: [],
  };

  it('expands genre/publisher indices and exposes every retained media slot', () => {
    const g = resolveGame({ i: 7, t: 'Jetpac', y: 1983, g: 0, p: 0, a: '/pub/a16.tzx.zip', f: '/pub/a.tzx.zip', k: '/pub/a128.tzx.zip', d: '/pub/a.dsk.zip', m: '/pub/a.mgt.zip', mk: '/pub/a128.mgt.zip', u: '/pub/a.mdr.zip', uk: '/pub/a128.mdr.zip', n16: '/pub/a16.szx.zip', n: '/pub/a.z80.zip', nk: '/pub/a128.szx.zip', s: '/pub/a.scr' }, cat);
    expect(g).toEqual({
      id: 7, title: 'Jetpac', year: 1983, genre: 'Arcade: Action', publisher: 'Ultimate',
      tape16: '/pub/a16.tzx.zip', tape48: '/pub/a.tzx.zip', tape128: '/pub/a128.tzx.zip', plus3Disk: '/pub/a.dsk.zip',
      diskSides: [], betaDisk: '', clones: 0, mgt48: '/pub/a.mgt.zip', mgt128: '/pub/a128.mgt.zip', microdrive48: '/pub/a.mdr.zip', microdrive128: '/pub/a128.mdr.zip',
      tapeTimex: '', snapTimex: '', tape2068: '', snap2068: '', dock: '',
      snap16: '/pub/a16.szx.zip', snap48: '/pub/a.z80.zip', snap128: '/pub/a128.szx.zip', screen: '/pub/a.scr', screenMlt: '', rom: '', denied: 0,
      languages: [],
      peripherals: [], variants: undefined,
    });
  });

  it('exposes the Timex TC2048 tape and snapshot slots', () => {
    const g = resolveGame({ i: 11, t: 'Hi-Color Hero', tf: '/pub/h.tzx.zip', tn: '/pub/h.szx.zip' }, cat);
    expect(g.tapeTimex).toBe('/pub/h.tzx.zip');
    expect(g.snapTimex).toBe('/pub/h.szx.zip');
    expect(g.tape48).toBe('');
    expect(g.snap48).toBe('');
  });

  it('exposes the Timex 2068 tape and snapshot slots, apart from the TC2048 ones', () => {
    const g = resolveGame({ i: 12, t: 'Crazybugs', tx: '/pub/c.tzx.zip', txn: '/pub/c.szx.zip' }, cat);
    expect(g.tape2068).toBe('/pub/c.tzx.zip');
    expect(g.snap2068).toBe('/pub/c.szx.zip');
    expect(g.tapeTimex).toBe('');
    expect(g.snapTimex).toBe('');
    expect(g.tape48).toBe('');
  });

  it('exposes the ROM cartridge slot', () => {
    const g = resolveGame({ i: 8, t: 'Chess', r: '/pub/chess.rom.zip' }, cat);
    expect(g.rom).toBe('/pub/chess.rom.zip');
  });

  it('exposes the Beta Disk slot and the clone tags', () => {
    const g = resolveGame({ i: 10, t: 'Demo', b: '/pub/d.trd.zip', c: CLONE_PENTAGON | CLONE_SCORPION }, cat);
    expect(g.betaDisk).toBe('/pub/d.trd.zip');
    expect(g.clones).toBe(3);
  });

  it('exposes snapshot slots', () => {
    const g = resolveGame({ i: 9, t: 'Snap', n: '/pub/s.z80.zip', nk: '/pub/s128.szx.zip' }, cat);
    expect(g.snap48).toBe('/pub/s.z80.zip');
    expect(g.snap128).toBe('/pub/s128.szx.zip');
    expect(g.snap16).toBe('');
  });

  it('defaults empty slots and tolerates missing year/genre/publisher', () => {
    const g = resolveGame({ i: 3, t: 'Homebrew', f: '/pub/h.tzx.zip' }, cat);
    expect(g.tape16).toBe('');
    expect(g.tape128).toBe('');
    expect(g.plus3Disk).toBe('');
    expect(g.mgt48).toBe('');
    expect(g.microdrive48).toBe('');
    expect(g.screen).toBe('');
    expect(g.year).toBeNull();
    expect(g.genre).toBe('');
    expect(g.publisher).toBe('');
  });
});

describe('library media selection', () => {
  const cat: RawCatalog = { genres: [], publishers: [], games: [] };
  const mk = (raw: Omit<RawCatalog['games'][number], 'i'>) => resolveGame({ i: 1, ...raw }, cat);
  const tape16 = mk({ t: 'T16', a: '/pub/16.tzx.zip' });
  const tape48 = mk({ t: 'T48', f: '/pub/48.tzx.zip' });
  const tape128 = mk({ t: 'T128', k: '/pub/128.tzx.zip' });
  const bothTapes = mk({ t: 'BT', f: '/pub/48.tzx.zip', k: '/pub/128.tzx.zip' });
  const diskOnly = mk({ t: 'D', d: '/pub/x.dsk.zip' });
  const mgt = mk({ t: 'MGT', m: '/pub/x.mgt.zip' });
  const microdrive = mk({ t: 'MDR', uk: '/pub/x.mdv.zip' });
  const everyFormat = mk({ t: 'All', a: '/pub/16.tzx.zip', d: '/pub/x.dsk.zip', m: '/pub/x.mgt.zip', n: '/pub/x.z80.zip', r: '/pub/x.rom.zip', u: '/pub/x.mdr.zip' });
  const tapeAndDisk = mk({ t: 'TD', f: '/pub/48.tzx.zip', d: '/pub/x.dsk.zip' });
  const snap16Only = mk({ t: 'S16', n16: '/pub/s16.szx.zip' });
  const snap48Only = mk({ t: 'S48', n: '/pub/s.z80.zip' });
  const snap128Only = mk({ t: 'S128', nk: '/pub/s128.szx.zip' });
  const romOnly = mk({ t: 'R', r: '/pub/x.rom.zip' });
  const romAndTapeAndDisk = mk({ t: 'RTD', f: '/pub/48.tzx.zip', d: '/pub/x.dsk.zip', r: '/pub/x.rom.zip' });

  it('16K: a 16K tape stays on 16K and a 48K tape upgrades', () => {
    expect(planLoad(tape16, 'zx16k')).toEqual({ target: 'zx16k', link: '/pub/16.tzx.zip', kind: 'tape', boot: 'rom48k' });
    expect(planLoad(tape48, 'zx16k')).toEqual({ target: 'zx48k', link: '/pub/48.tzx.zip', kind: 'tape', boot: 'rom48k' });
  });

  it('48K: a 48 tape jumps the ROM loader, staying on 48K', () => {
    expect(planLoad(tape48, 'zx48k')).toEqual({ target: 'zx48k', link: '/pub/48.tzx.zip', kind: 'tape', boot: 'rom48k' });
  });

  it('48K: a 128-only tape upgrades to 128K and a +3 disk upgrades to +3', () => {
    expect(planLoad(tape128, 'zx48k')).toEqual({ target: 'zx128k', link: '/pub/128.tzx.zip', kind: 'tape', boot: 'menu' });
    expect(planLoad(diskOnly, 'zx48k')).toEqual({ target: 'zx128kplus3', link: '/pub/x.dsk.zip', kind: 'plus3-disk', boot: 'menu' });
  });

  it('128K: a tape stays on the current machine, preferring the 128K tape', () => {
    expect(planLoad(bothTapes, 'zx128kplus2a')).toEqual({ target: 'zx128kplus2a', link: '/pub/128.tzx.zip', kind: 'tape', boot: 'menu' });
  });

  it('128K: a disk-only game upgrades to +3', () => {
    expect(planLoad(diskOnly, 'zx128k')).toEqual({ target: 'zx128kplus3', link: '/pub/x.dsk.zip', kind: 'plus3-disk', boot: 'menu' });
  });

  it('+3: prefers the disk over the tape', () => {
    expect(planLoad(tapeAndDisk, 'zx128kplus3')).toEqual({ target: 'zx128kplus3', link: '/pub/x.dsk.zip', kind: 'plus3-disk', boot: 'menu' });
  });

  it('+3: a tape-only game still loads via the menu', () => {
    expect(planLoad(tape48, 'zx128kplus3')).toEqual({ target: 'zx128kplus3', link: '/pub/48.tzx.zip', kind: 'tape', boot: 'menu' });
  });

  it('returns null when the game has no playable file at all', () => {
    expect(planLoad(mk({ t: 'None' }), 'zx48k')).toBeNull();
  });

  it('snapshot-only: falls back to the snapshot on its native model, boot snapshot', () => {
    expect(planLoad(snap16Only, 'zx16k')).toEqual({ target: 'zx16k', link: '/pub/s16.szx.zip', kind: 'snapshot', boot: 'snapshot' });
    expect(planLoad(snap48Only, 'zx48k')).toEqual({ target: 'zx48k', link: '/pub/s.z80.zip', kind: 'snapshot', boot: 'snapshot' });
    expect(planLoad(snap128Only, 'zx48k')).toEqual({ target: 'zx128k', link: '/pub/s128.szx.zip', kind: 'snapshot', boot: 'snapshot' });
    // Even on a +3, a snapshot-only game loads its snapshot directly.
    expect(planLoad(snap48Only, 'zx128kplus3')).toEqual({ target: 'zx48k', link: '/pub/s.z80.zip', kind: 'snapshot', boot: 'snapshot' });
  });

  it('selects MGT +D and microdrive media with their required peripheral', () => {
    expect(planLoad(mgt, 'zx48k')).toEqual({ target: 'zx48k', link: '/pub/x.mgt.zip', kind: 'mgt-disk', peripheral: 'plusd', boot: 'plusd' });
    expect(planLoad(microdrive, 'zx128k')).toEqual({ target: 'zx128k', link: '/pub/x.mdv.zip', kind: 'microdrive', peripheral: 'interface1', boot: 'peripheral' });
    expect(planLoad(mgt, 'zx128kplus2a')).toEqual({ target: 'zx128k', link: '/pub/x.mgt.zip', kind: 'mgt-disk', peripheral: 'plusd', boot: 'plusd' });
  });

  it('honours the selected format over the default current-machine preference', () => {
    const tapeAndMicrodrive = mk({ t: 'TMD', f: '/pub/tape.tzx.zip', u: '/pub/cart.mdr.zip' });
    expect(planLoad(tapeAndMicrodrive, 'zx48k')).toEqual({ target: 'zx48k', link: '/pub/tape.tzx.zip', kind: 'tape', boot: 'rom48k' });
    expect(planLoad(tapeAndMicrodrive, 'zx48k', ['microdrive'])).toEqual({ target: 'zx48k', link: '/pub/cart.mdr.zip', kind: 'microdrive', peripheral: 'interface1', boot: 'peripheral' });
  });

  it('a ROM cartridge always wins — switches down to 48K even from a +3', () => {
    expect(planLoad(romOnly, 'zx16k')).toEqual({ target: 'zx16k', link: '/pub/x.rom.zip', kind: 'rom', boot: 'rom' });
    expect(planLoad(romOnly, 'zx128kplus3')).toEqual({ target: 'zx48k', link: '/pub/x.rom.zip', kind: 'rom', boot: 'rom' });
    expect(planLoad(romOnly, 'zx128k')).toEqual({ target: 'zx48k', link: '/pub/x.rom.zip', kind: 'rom', boot: 'rom' });
  });

  it('a ROM cartridge takes priority over a tape/disk on the same entry', () => {
    expect(planLoad(romAndTapeAndDisk, 'zx128kplus3')).toEqual({ target: 'zx48k', link: '/pub/x.rom.zip', kind: 'rom', boot: 'rom' });
  });

  describe('Beta Disk (Pentagon / Scorpion)', () => {
    const beta = mk({ t: 'Demo', b: '/pub/d.trd.zip', c: CLONE_PENTAGON });
    const betaScorpion = mk({ t: 'Scorp', b: '/pub/s.trd.zip', c: CLONE_SCORPION });
    const tapeAndBeta = mk({ t: 'TB', k: '/pub/128.tzx.zip', b: '/pub/d.trd.zip', c: CLONE_PENTAGON });
    const plan = (link: string, target: string) => ({ target, link, kind: 'beta-disk', boot: 'trdos' });

    it('stays on the current clone', () => {
      expect(planLoad(beta, 'pentagon512')).toEqual(plan('/pub/d.trd.zip', 'pentagon512'));
      expect(planLoad(beta, 'scorpion256')).toEqual(plan('/pub/d.trd.zip', 'scorpion256'));
    });

    it('switches a Sinclair model to the clone ZXDB tags it for', () => {
      expect(planLoad(beta, 'zx48k')).toEqual(plan('/pub/d.trd.zip', 'pentagon128'));
      expect(planLoad(beta, 'zx128kplus3')).toEqual(plan('/pub/d.trd.zip', 'pentagon128'));
      expect(planLoad(betaScorpion, 'zx48k')).toEqual(plan('/pub/s.trd.zip', 'scorpion256'));
    });

    it('prefers a tape on a clone (it auto-loads) and the disk when asked for the format', () => {
      expect(planLoad(tapeAndBeta, 'pentagon128')).toEqual({ target: 'pentagon128', link: '/pub/128.tzx.zip', kind: 'tape', boot: 'menu' });
      expect(planLoad(tapeAndBeta, 'pentagon128', ['beta-disk'])).toEqual(plan('/pub/d.trd.zip', 'pentagon128'));
    });

    it('a clone prefers its own TR-DOS disk over a +3 disk or peripheral media', () => {
      const betaAndMgt = mk({ t: 'BM', b: '/pub/d.trd.zip', m: '/pub/x.mgt.zip', c: CLONE_PENTAGON });
      expect(planLoad(betaAndMgt, 'pentagon128')).toEqual(plan('/pub/d.trd.zip', 'pentagon128'));
    });

    it('filters: Pentagon/Scorpion match their tags and every TR-DOS image', () => {
      const pentagonTape = mk({ t: 'PT', k: '/pub/p.tzx.zip', c: CLONE_PENTAGON });
      expect(supportsMachine(pentagonTape, 'pentagon')).toBe(true);
      expect(supportsMachine(pentagonTape, 'scorpion')).toBe(false);
      expect(supportsMachine(beta, 'pentagon')).toBe(true);
      expect(supportsMachine(beta, 'scorpion')).toBe(true);
      expect(supportsMachine(tape128, 'pentagon')).toBe(false);
      expect(supportsMachine(tape128, 'scorpion')).toBe(false);
      expect(hasFormat(beta, 'beta-disk')).toBe(true);
      expect(hasFormat(tape128, 'beta-disk')).toBe(false);
    });
  });

  it('keeps formats independent and expands each one to compatible machines', () => {
    expect(availableFormats(everyFormat)).toEqual(['tape', 'plus3-disk', 'mgt-disk', 'snapshot', 'rom', 'microdrive']);
    expect(hasFormat(everyFormat, 'mgt-disk')).toBe(true);
    expect(hasFormat(tape48, 'snapshot')).toBe(false);
    expect(supportsMachine(tape16, '16')).toBe(true);
    expect(supportsMachine(tape16, '+3')).toBe(true);
    expect(supportsMachine(tape128, '48')).toBe(false);
    expect(supportsMachine(diskOnly, '+3')).toBe(true);
    expect(supportsMachine(diskOnly, '128')).toBe(false);
    expect(supportsMachine(mgt, '48')).toBe(true);
    expect(supportsMachine(mgt, '+3')).toBe(false);
    expect(supportsMachine(microdrive, '128')).toBe(true);
    expect(supportsMachine(romOnly, '16')).toBe(true);
    expect(supportsMachine(romOnly, '128')).toBe(false);
  });
});

describe('Timex TC2048 titles', () => {
  const cat: RawCatalog = { genres: [], publishers: [], games: [] };
  const mk = (raw: Omit<RawCatalog['games'][number], 'i'>) => resolveGame({ i: 1, ...raw }, cat);
  const timexTape = mk({ t: 'TX', tf: '/pub/tx.tzx.zip' });
  const timexSnap = mk({ t: 'TXS', tn: '/pub/tx.szx.zip' });
  const both = mk({ t: 'Both', f: '/pub/48.tzx.zip', tf: '/pub/tx.tzx.zip', n: '/pub/48.z80.zip', tn: '/pub/tx.szx.zip' });
  const plain48 = mk({ t: 'P48', f: '/pub/48.tzx.zip' });
  const plain48Snap = mk({ t: 'P48S', n: '/pub/48.z80.zip' });
  const tape128 = mk({ t: 'T128', k: '/pub/128.tzx.zip' });
  const romOnly = mk({ t: 'R', r: '/pub/x.rom.zip' });
  const romAndTape = mk({ t: 'RT', f: '/pub/48.tzx.zip', r: '/pub/x.rom.zip' });
  const diskOnly = mk({ t: 'D', d: '/pub/x.dsk.zip' });

  describe('on a TC2048', () => {
    it('plays its own tape on the TC2048, jumping the ROM loader', () => {
      expect(planLoad(timexTape, 'tc2048')).toEqual({ target: 'tc2048', link: '/pub/tx.tzx.zip', kind: 'tape', boot: 'rom48k' });
    });

    it('prefers the Timex tape and snapshot over the plain 48K ones', () => {
      expect(planLoad(both, 'tc2048')).toEqual({ target: 'tc2048', link: '/pub/tx.tzx.zip', kind: 'tape', boot: 'rom48k' });
      expect(planLoad(both, 'tc2048', ['snapshot'])).toEqual({ target: 'tc2048', link: '/pub/tx.szx.zip', kind: 'snapshot', boot: 'snapshot' });
    });

    it('stays a TC2048 for a plain 48K tape or snapshot rather than becoming a 48K', () => {
      expect(planLoad(plain48, 'tc2048')).toEqual({ target: 'tc2048', link: '/pub/48.tzx.zip', kind: 'tape', boot: 'rom48k' });
      expect(planLoad(plain48Snap, 'tc2048')).toEqual({ target: 'tc2048', link: '/pub/48.z80.zip', kind: 'snapshot', boot: 'snapshot' });
    });

    it('plays a Timex snapshot when there is no tape', () => {
      expect(planLoad(timexSnap, 'tc2048')).toEqual({ target: 'tc2048', link: '/pub/tx.szx.zip', kind: 'snapshot', boot: 'snapshot' });
    });

    it('does not use an Interface 2 cartridge, which it has no slot for', () => {
      expect(planLoad(romAndTape, 'tc2048')).toEqual({ target: 'tc2048', link: '/pub/48.tzx.zip', kind: 'tape', boot: 'rom48k' });
      expect(planLoad(romOnly, 'tc2048')!.target).toBe('zx48k');
    });

    it('leaves a TC2048 for a title it cannot run (a 128K tape, a +3 disk)', () => {
      expect(planLoad(tape128, 'tc2048')).toEqual({ target: 'zx128k', link: '/pub/128.tzx.zip', kind: 'tape', boot: 'menu' });
      expect(planLoad(diskOnly, 'tc2048')!.target).toBe('zx128kplus3');
    });
  });

  describe('on another machine', () => {
    it('never plays the Timex file when there is a plain 48K one', () => {
      expect(planLoad(both, 'zx48k')).toEqual({ target: 'zx48k', link: '/pub/48.tzx.zip', kind: 'tape', boot: 'rom48k' });
      expect(planLoad(both, 'zx128k')!.link).toBe('/pub/48.tzx.zip');
    });

    it('moves to a TC2048 for a title that has only a Timex file', () => {
      for (const current of ['zx48k', 'zx128k', 'zx128kplus3', 'zx16k'] as const) {
        expect(planLoad(timexTape, current)).toEqual({ target: 'tc2048', link: '/pub/tx.tzx.zip', kind: 'tape', boot: 'rom48k' });
        expect(planLoad(timexSnap, current)).toEqual({ target: 'tc2048', link: '/pub/tx.szx.zip', kind: 'snapshot', boot: 'snapshot' });
      }
    });

    it('honours the Format filter for a Timex-only title', () => {
      expect(planLoad(timexTape, 'zx48k', ['tape'])!.target).toBe('tc2048');
      expect(planLoad(timexSnap, 'zx48k', ['snapshot'])!.target).toBe('tc2048');
    });
  });

  it('counts as having a tape or snapshot format, but is not a 48K title', () => {
    expect(hasFormat(timexTape, 'tape')).toBe(true);
    expect(hasFormat(timexSnap, 'snapshot')).toBe(true);
    expect(availableFormats(both)).toEqual(['tape', 'snapshot']);
    expect(supportsMachine(timexTape, '48')).toBe(false);
    expect(supportsMachine(timexTape, '128')).toBe(false);
    expect(supportsMachine(timexSnap, '+3')).toBe(false);
  });

  it('is offered by the TC2048 filter along with plain 48K software, but not 128K, ROM or disk titles', () => {
    expect(supportsMachine(timexTape, 'tc2048')).toBe(true);
    expect(supportsMachine(timexSnap, 'tc2048')).toBe(true);
    expect(supportsMachine(plain48, 'tc2048')).toBe(true);
    expect(supportsMachine(plain48Snap, 'tc2048')).toBe(true);
    expect(supportsMachine(mk({ t: 'T16', a: '/pub/16.tzx.zip' }), 'tc2048')).toBe(true);
    expect(supportsMachine(tape128, 'tc2048')).toBe(false);
    expect(supportsMachine(romOnly, 'tc2048')).toBe(false);
    expect(supportsMachine(diskOnly, 'tc2048')).toBe(false);
  });
});

describe('Timex 2068 titles', () => {
  const cat: RawCatalog = { genres: [], publishers: [], games: [] };
  const mk = (raw: Omit<RawCatalog['games'][number], 'i'>) => resolveGame({ i: 1, ...raw }, cat);
  const only2068 = mk({ t: 'A', tx: '/pub/68.tzx.zip' });
  const snap2068 = mk({ t: 'S', txn: '/pub/68.szx.zip' });
  const only2048 = mk({ t: 'B', tf: '/pub/48tx.tzx.zip' });
  const runsOnBoth = mk({ t: 'C', tf: '/pub/dual.tzx.zip', tx: '/pub/dual.tzx.zip' });
  const twoVersions = mk({ t: 'D', tf: '/pub/pt.tzx.zip', tx: '/pub/en.tzx.zip' });
  const plain48 = mk({ t: 'E', f: '/pub/48.tzx.zip' });
  const spectrumAnd2068 = mk({ t: 'F', f: '/pub/48.tzx.zip', tx: '/pub/68.tzx.zip' });
  const tape = (target: string, link: string) => ({ target, link, kind: 'tape', boot: 'rom48k' });

  it('play on a 2068 from every machine, never on a TC2048 or a Spectrum', () => {
    for (const current of ['ts2068', 'tc2048', 'zx16k', 'zx48k', 'zx128k', 'zx128kplus3', 'pentagon128'] as const) {
      expect(planLoad(only2068, current)).toEqual(tape('ts2068', '/pub/68.tzx.zip'));
      expect(planLoad(only2068, current, ['tape'])).toEqual(tape('ts2068', '/pub/68.tzx.zip'));
      const snap = { target: 'ts2068', link: '/pub/68.szx.zip', kind: 'snapshot', boot: 'snapshot' };
      expect(planLoad(snap2068, current)).toEqual(snap);
      expect(planLoad(snap2068, current, ['snapshot'])).toEqual(snap);
    }
  });

  it('stay on whichever Timex is running when the tape runs on both', () => {
    expect(planLoad(runsOnBoth, 'ts2068')).toEqual(tape('ts2068', '/pub/dual.tzx.zip'));
    expect(planLoad(runsOnBoth, 'tc2048')).toEqual(tape('tc2048', '/pub/dual.tzx.zip'));
    expect(planLoad(runsOnBoth, 'zx48k')).toEqual(tape('tc2048', '/pub/dual.tzx.zip'));
  });

  it('take the version made for the machine when there are two', () => {
    expect(planLoad(twoVersions, 'ts2068')).toEqual(tape('ts2068', '/pub/en.tzx.zip'));
    expect(planLoad(twoVersions, 'tc2048')).toEqual(tape('tc2048', '/pub/pt.tzx.zip'));
  });

  it('leave the 2068 for a TC2048 when the title does not run on it', () => {
    expect(planLoad(only2048, 'ts2068')).toEqual(tape('tc2048', '/pub/48tx.tzx.zip'));
    expect(planLoad(plain48, 'ts2068')).toEqual(tape('tc2048', '/pub/48.tzx.zip'));
    expect(planLoad(plain48, 'ts2068', ['tape'])).toEqual(tape('tc2048', '/pub/48.tzx.zip'));
  });

  it('leave a TC2048 or a Spectrum on the plain 48K tape when there is one', () => {
    expect(planLoad(spectrumAnd2068, 'tc2048')).toEqual(tape('tc2048', '/pub/48.tzx.zip'));
    expect(planLoad(spectrumAnd2068, 'zx48k')).toEqual(tape('zx48k', '/pub/48.tzx.zip'));
    expect(planLoad(spectrumAnd2068, 'ts2068')).toEqual(tape('ts2068', '/pub/68.tzx.zip'));
  });

  it('are offered by the 2068 filter alone', () => {
    expect(supportsMachine(only2068, 'ts2068')).toBe(true);
    expect(supportsMachine(snap2068, 'ts2068')).toBe(true);
    expect(supportsMachine(only2068, 'tc2048')).toBe(false);
    expect(supportsMachine(only2068, '48')).toBe(false);
    expect(supportsMachine(only2048, 'ts2068')).toBe(false);
    expect(supportsMachine(plain48, 'ts2068')).toBe(false);
    expect(supportsMachine(mk({ t: 'X', x: 48 }), 'ts2068')).toBe(false);
  });

  it('start a dock cartridge on a 2068 from every machine: nothing else has a dock', () => {
    const dock = mk({ t: 'G', dk: '/pub/g.dck.zip' });
    const plan = { target: 'ts2068', link: '/pub/g.dck.zip', kind: 'rom', boot: 'rom' };
    for (const current of ['ts2068', 'tc2048', 'zx16k', 'zx48k', 'zx128k', 'zx128kplus3', 'pentagon128'] as const) {
      expect(planLoad(dock, current)).toEqual(plan);
      expect(planLoad(dock, current, ['rom'])).toEqual(plan);
    }
    expect(availableFormats(dock)).toEqual(['rom']);
    expect(supportsMachine(dock, 'ts2068')).toBe(true);
    expect(supportsMachine(dock, 'tc2048')).toBe(false);
    expect(supportsMachine(dock, '48')).toBe(false);
  });

  it('prefer the cartridge to a tape on a 2068 only', () => {
    const both = mk({ t: 'H', dk: '/pub/h.dck.zip', f: '/pub/48.tzx.zip', tx: '/pub/68.tzx.zip' });
    const dock = { target: 'ts2068', link: '/pub/h.dck.zip', kind: 'rom', boot: 'rom' };
    expect(planLoad(both, 'ts2068')).toEqual(dock);
    expect(planLoad(both, 'ts2068', ['tape'])).toEqual(tape('ts2068', '/pub/68.tzx.zip'));
    expect(planLoad(both, 'tc2048')).toEqual(tape('tc2048', '/pub/48.tzx.zip'));
    expect(planLoad(both, 'zx48k')).toEqual(tape('zx48k', '/pub/48.tzx.zip'));
    expect(planLoad(both, 'zx48k', ['rom'])).toEqual(dock);
  });

  it('take the dock cartridge on a 2068 and the Interface 2 one on a Spectrum', () => {
    const two = mk({ t: 'I', dk: '/pub/i.dck.zip', r: '/pub/i.rom.zip' });
    for (const formats of [undefined, ['rom'] as const]) {
      expect(planLoad(two, 'ts2068', formats)?.link).toBe('/pub/i.dck.zip');
      expect(planLoad(two, 'zx48k', formats)?.link).toBe('/pub/i.rom.zip');
    }
  });

  it('count as having a tape or snapshot format', () => {
    expect(availableFormats(only2068)).toEqual(['tape']);
    expect(availableFormats(snap2068)).toEqual(['snapshot']);
  });
});

describe('distribution-denied titles', () => {
  const cat: RawCatalog = { genres: ['Arcade Game: Action'], publishers: ['Ultimate Play The Game'], games: [] };
  const denied = (x: number, extra: Partial<RawCatalog['games'][number]> = {}) =>
    resolveGame({ i: 9326, t: 'Cookie', y: 1983, g: 0, p: 0, x, ...extra }, cat);

  it('keeps the publisher, year, genre and screen', () => {
    const g = denied(16, { s: '/cookie.scr' });
    expect(g).toMatchObject({ id: 9326, year: 1983, publisher: 'Ultimate Play The Game', genre: 'Arcade Game: Action', denied: 16 });
    expect(pickScreen(g)).toEqual({ link: '/cookie.scr', kind: 'scr' });
  });

  it('has no format and nothing to load, whatever the current machine or Format filter', () => {
    expect(availableFormats(denied(48))).toEqual([]);
    for (const model of ['zx16k', 'zx48k', 'zx128k', 'zx128kplus3', 'pentagon128', 'tc2048'] as const) {
      expect(planLoad(denied(48), model), model).toBeNull();
      expect(planLoad(denied(48), model, ['tape', 'snapshot']), model).toBeNull();
    }
  });

  it('leaves an ordinary title playable', () => {
    expect(resolveGame({ i: 1, t: 'Free', f: '/f.tzx.zip' }, cat).denied).toBe(0);
  });

  it('matches the Machine filter for every machine that could run it', () => {
    const machines = ['16', '48', '128', '+3', 'tc2048', 'pentagon', 'scorpion'] as const;
    const matching = (g: ReturnType<typeof denied>) => machines.filter(m => supportsMachine(g, m));
    expect(matching(denied(16))).toEqual(['16', '48', '128', '+3', 'tc2048']);
    expect(matching(denied(48))).toEqual(['48', '128', '+3', 'tc2048']);
    expect(matching(denied(128))).toEqual(['128', '+3']);
    expect(matching(denied(3))).toEqual(['+3']);
    expect(matching(denied(128, { c: CLONE_PENTAGON }))).toEqual(['128', '+3', 'pentagon']);
  });
});

describe('which screen a title shows', () => {
  const cat: RawCatalog = { genres: [], publishers: [], games: [] };
  const mk = (raw: Omit<RawCatalog['games'][number], 'i'>) => resolveGame({ i: 1, ...raw }, cat);

  it('exposes the multicolour screen slot', () => {
    expect(mk({ t: 'Uridium', sm: '/zxdb/u.mlt' }).screenMlt).toBe('/zxdb/u.mlt');
    expect(mk({ t: 'Plain' }).screenMlt).toBe('');
  });

  it('prefers a native .scr, then a multicolour .mlt, then a raster', () => {
    expect(pickScreen(mk({ t: 'A', s: '/z/a.scr', sm: '/z/a.mlt' }))).toEqual({ link: '/z/a.scr', kind: 'scr' });
    expect(pickScreen(mk({ t: 'B', s: '/z/b.png', sm: '/z/b.mlt' }))).toEqual({ link: '/z/b.mlt', kind: 'mlt' });
    expect(pickScreen(mk({ t: 'C', sm: '/z/c.mlt' }))).toEqual({ link: '/z/c.mlt', kind: 'mlt' });
    expect(pickScreen(mk({ t: 'D', s: '/z/d.gif' }))).toEqual({ link: '/z/d.gif', kind: 'image' });
    expect(pickScreen(mk({ t: 'E', s: '/z/E.SCR' }))).toEqual({ link: '/z/E.SCR', kind: 'scr' });
  });

  it('has none for a title without a screen', () => {
    expect(pickScreen(mk({ t: 'F', f: '/z/f.tzx.zip' }))).toBeNull();
  });
});

describe('language filter', () => {
  const cat: RawCatalog = { genres: [], publishers: [], languages: ['English', 'Spanish', 'Polish'], games: [] };
  // English by default (tape + disk); the Spanish release is a different tape and no disk.
  const both = resolveGame({
    i: 1, t: 'Both', f: '/en.tzx.zip', d: '/en.dsk.zip', l: [0, 1], v: [{ l: 1, f: '/es.tzx.zip' }],
  }, cat);
  // One bilingual tape: no variant is stored, the default file serves both.
  const bilingual = resolveGame({ i: 2, t: 'Bilingual', f: '/enes.tzx.zip', l: [0, 1] }, cat);
  const polish = resolveGame({ i: 3, t: 'Polish', k: '/pl.tzx.zip', l: [2] }, cat);
  const unknown = resolveGame({ i: 4, t: 'Unknown', f: '/x.tzx.zip' }, cat);
  const filters = (languages: string[], formats: LibraryFormat[] = [], machines: LibraryMachine[] = []) =>
    ({ languages: new Set(languages), formats: new Set(formats), machines: new Set(machines), peripherals: new Set<string>() });

  it('plays the file of the selected language, not the default one', () => {
    const files = applyFilters(both, filters(['Spanish']))!;
    expect(planLoad(files, 'zx48k')?.link).toBe('/es.tzx.zip');
  });

  it('does not carry the default language\'s disk into another language', () => {
    expect(inLanguage(both, 'Spanish')!.plus3Disk).toBe('');
    expect(applyFilters(both, filters(['Spanish'], ['plus3-disk']))).toBeNull();
    expect(applyFilters(both, filters(['Spanish'], [], ['16']))).toBeNull();
  });

  it('moves on to another selected language when the first lacks the format', () => {
    expect(applyFilters(both, filters(['Spanish', 'English'], ['plus3-disk']))!.plus3Disk).toBe('/en.dsk.zip');
  });

  it('finds a bilingual title under each of its languages', () => {
    expect(applyFilters(bilingual, filters(['English']))!.tape48).toBe('/enes.tzx.zip');
    expect(applyFilters(bilingual, filters(['Spanish']))!.tape48).toBe('/enes.tzx.zip');
    expect(applyFilters(bilingual, filters(['Polish']))).toBeNull();
  });

  it('lists titles without a language only under Unknown', () => {
    expect(applyFilters(unknown, filters(['English']))).toBeNull();
    expect(applyFilters(unknown, filters([UNKNOWN_LANGUAGE]))).toBe(unknown);
    expect(applyFilters(polish, filters([UNKNOWN_LANGUAGE]))).toBeNull();
  });

  it('keeps the default files when no language is selected', () => {
    expect(applyFilters(both, filters([]))).toBe(both);
    expect(applyFilters(both, filters([], ['snapshot']))).toBeNull();
  });

  it('counts titles per language by name, with Unknown last', () => {
    expect(languageCounts([both, bilingual, polish, unknown])).toEqual([
      { language: 'English', titles: 2 },
      { language: 'Polish', titles: 1 },
      { language: 'Spanish', titles: 2 },
      { language: UNKNOWN_LANGUAGE, titles: 1 },
    ]);
  });
});

describe('peripheral filter', () => {
  const cat: RawCatalog = {
    genres: [], publishers: [], languages: ['English', 'Spanish'],
    peripherals: [['Mouse', 'Kempston Mouse'], ['Light gun', 'Magnum Light Phaser'], ['Light gun', 'Gun Stick']],
    games: [],
  };
  const magnum = resolveGame({ i: 1, t: 'Rookie', f: '/r.tzx.zip', h: [1] }, cat);
  const either = resolveGame({ i: 2, t: 'Either', f: '/en.tzx.zip', l: [0, 1], v: [{ l: 1, d: '/es.dsk.zip' }], h: [1, 2] }, cat);
  const plain = resolveGame({ i: 3, t: 'Plain', f: '/p.tzx.zip' }, cat);
  const filters = (peripherals: string[], languages: string[] = []) => ({
    languages: new Set(languages), formats: new Set<LibraryFormat>(), machines: new Set<LibraryMachine>(),
    peripherals: new Set(peripherals),
  });
  const found = (f: ReturnType<typeof filters>) => [magnum, either, plain].filter(g => applyFilters(g, f)).map(g => g.title);

  it('names the peripherals a title goes with', () => {
    expect(either.peripherals).toEqual(['Magnum Light Phaser', 'Gun Stick']);
    expect(plain.peripherals).toEqual([]);
  });

  it('keeps titles that go with any one of those selected', () => {
    expect(found(filters(['Gun Stick']))).toEqual(['Either']);
    expect(found(filters(['Gun Stick', 'Magnum Light Phaser']))).toEqual(['Rookie', 'Either']);
    expect(found(filters(['Kempston Mouse']))).toEqual([]);
    expect(found(filters([]))).toEqual(['Rookie', 'Either', 'Plain']);
  });

  it('still picks the file of the selected language', () => {
    expect(applyFilters(either, filters(['Gun Stick'], ['Spanish']))!.plus3Disk).toBe('/es.dsk.zip');
    expect(applyFilters(magnum, filters(['Magnum Light Phaser'], ['Spanish']))).toBeNull();
  });

  it('finds a title whose distribution is denied', () => {
    const denied = resolveGame({ i: 4, t: 'Billy the Kid', x: 48, h: [1] }, cat);
    expect(applyFilters(denied, filters(['Magnum Light Phaser']))).toBe(denied);
  });

  it('lists the headings in menu order and the devices by name', () => {
    expect(peripheralMenu(cat)).toEqual([
      { group: 'Light gun', names: ['Gun Stick', 'Magnum Light Phaser'] },
      { group: 'Mouse', names: ['Kempston Mouse'] },
    ]);
  });

  it('puts a heading this version does not know last', () => {
    const newer: RawCatalog = { genres: [], publishers: [], peripherals: [['Robot', 'Turtle'], ['Other', 'Multiface 1']], games: [] };
    expect(peripheralMenu(newer).map(g => g.group)).toEqual(['Other', 'Robot']);
  });

  it('offers nothing with a catalog that predates it', () => {
    expect(peripheralMenu({ genres: [], publishers: [], games: [] })).toEqual([]);
    expect(peripheralMenu(null)).toEqual([]);
  });
});
