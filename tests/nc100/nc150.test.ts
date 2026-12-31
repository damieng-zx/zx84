/**
 * NC150: the NC100's board with twice the memory, and a French and an Italian
 * keyboard. The key legends are from photographs of both machines
 * (cpcwiki.eu, NC150_Top.jpg and NC150_IT_Top.jpg). The last block presses the
 * caps on the real firmware; it is skipped where the ROMs are not in the cache.
 */

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { nc100Descriptor, nc100Entry } from '@/machines/nc100/descriptor.ts';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { NC100_KEYS, type Nc100Cell } from '@/machines/nc100/nc100-keyboard.ts';
import { nvKeys } from '@/machines/nc100/nonvolatile.ts';
import { nc150KeyRowsDrawn, type Nc100KeyDef, type Nc100KeyId } from '@/machines/nc100/ui/keyboard/layout.ts';
import { NC100_SCENE, NC150_PANEL, placeNc100Keys, placeNc150Keys } from '@/machines/nc100/ui/keyboard/scene-geometry.ts';
import type { HostKeyEvent, MachineHost } from '@/machines/machine.ts';
import { expectDamagedRefused, expectExactResume } from '../machines/native-state-harness.ts';

const createNc100 = await nc100Entry.load();

const ROM_SIZE = 512 * 1024;
const RAM_SIZE = 128 * 1024;
type Language = 'fr' | 'it';
const LANGUAGES: readonly Language[] = ['fr', 'it'];

/** A machine whose ROM is DI, then JR to itself unless `program` says otherwise. */
function build(language: Language = 'fr', program: number[] = [0xf3, 0x18, 0xfe]): Nc100Machine {
  const rom = new Uint8Array(ROM_SIZE);
  rom.set(program);
  const m = new Nc100Machine('nc150', null, language);
  m.wallClock = () => Date.UTC(2026, 0, 1, 12, 0, 0);
  m.loadROM(rom);
  m.clearBatteryRam();
  return m;
}

const out = (m: Nc100Machine, port: number, value: number) => m.cpu.portOut(port, value);

describe('NC150 board', () => {
  it('pages 128K of RAM and 512K of ROM', () => {
    const m = build();
    m.memory.rom[31 * 0x4000] = 0x5a;
    out(m, 0x11, 31);
    expect(m.memory.readByte(0x4000)).toBe(0x5a);
    out(m, 0x12, 0x47);
    m.memory.writeByte(0x8000, 0xa5);
    expect(m.memory.ram).toHaveLength(RAM_SIZE);
    expect(m.memory.ram[7 * 0x4000]).toBe(0xa5);
  });

  it('has the NC100\'s screen, 480 by 64 dots, and no floppy drive', () => {
    const m = build();
    m.memory.ram[0xf000] = 0x80;
    m.memory.ram[0xf000 + 63 * 64 + 59] = 0x01;        // the last dot
    out(m, 0x00, 0xf0);
    m.drawScreen();
    expect([m.frameWidth, m.frameHeight]).toEqual([480, 64]);
    const px = m.video.pixels;
    expect([...px.keys()].filter(i => px[i] === m.video.on)).toEqual([0, 480 * 64 - 1]);
    expect(m.services.disks.drives.map(d => d.id)).toEqual(['card']);
  });
});

describe('NC150 languages', () => {
  it('is English unless French or Italian is asked for', () => {
    const made = (locale?: 'uk' | 'es' | 'fr' | 'it') => (createNc100('nc150', null, locale)).descriptor.locale;
    expect([made(), made('uk'), made('es'), made('fr'), made('it')]).toEqual(['uk', 'uk', 'uk', 'fr', 'it']);
    expect(nc100Descriptor('nc150', 'fr').locale).toBe('fr');
    expect(nc100Descriptor('nc100', 'uk').locale).toBe('uk');
  });

  it('keeps each firmware\'s battery-backed memory apart, and the older models\' where it was', () => {
    const all = [nvKeys('nc100'), nvKeys('nc150'), nvKeys('nc150', 'fr'), nvKeys('nc150', 'it'), nvKeys('nc200')].flatMap(k => Object.values(k));
    expect(new Set(all).size).toBe(15);
    expect(nvKeys('nc150', 'en')).toEqual(nvKeys('nc150'));
    expect(nvKeys('nc100')).toEqual({ ram: 'nc100-ram', card: 'nc100-card', clock: 'nc100-clock' });
    expect(nvKeys('nc200')).toEqual({ ram: 'nc200-ram', card: 'nc200-card', clock: 'nc200-clock' });
  });

  it('is known from another 512K ROM by the name inside it', () => {
    const rom = new Uint8Array(ROM_SIZE);
    expect(nc100Entry.detectModelForRom(rom)).toBeNull();
    rom.set(new TextEncoder().encode('Amstrad NC150          '), 0x400c);
    expect(nc100Entry.detectModelForRom(rom)).toBe('nc150');
  });
});

describe('NC150 host keys', () => {
  const ev = (code: string, key: string, shift = false): HostKeyEvent => ({ code, key, shift, ctrl: false, alt: false });
  /** The cells the interrupt handler finds down, and then the next scan. */
  const scan = (m: Nc100Machine): string[] => {
    const down: string[] = [];
    for (let row = 0; row < 10; row++) {
      const value = m.cpu.portIn(0xb0 + row);
      for (let bit = 0; bit < 8; bit++) if (value & (1 << bit)) down.push(`${row},${bit}`);
    }
    m.keyboard.scan();
    return down;
  };
  const cells = (...ids: `${Nc100KeyId}`[]) => ids.map(id => NC100_KEYS[id as Nc100KeyId].join()).sort();

  // A UK PC's keys, and the cap (by its place on a UK Notepad) with that letter on.
  it.each([
    ['fr', 'KeyA', 'a', ['Q']],
    ['fr', 'KeyQ', 'q', ['A']],
    ['fr', 'KeyM', 'm', [';']],
    ['fr', 'KeyZ', 'z', ['W']],
    ['it', 'KeyA', 'a', ['A']],
    ['fr', 'Digit2', 'é', ['2']],                      // a French PC's
    ['it', 'Semicolon', 'ò', [';']],                   // an Italian PC's
  ] as const)('in %s, %s typing %s is on the key that has it', (language, code, key, want) => {
    const m = build(language);
    m.services.input.keyDown(ev(code, key));
    expect(scan(m)).toEqual(cells(...want));
  });

  it('shifts for a French digit, before its key', () => {
    const m = build('fr');
    m.services.input.keyDown(ev('Digit1', '1'));
    expect(scan(m)).toEqual(cells('ShiftLeft'));
    expect(scan(m)).toEqual(cells('ShiftLeft', '1'));
    m.services.input.keyUp(ev('Digit1', '1'));
    expect(scan(m)).toEqual([]);
  });

  it.each([['fr', '0'], ['it', ';']] as const)(
    'in %s, holds Symbol for an @, lets go of a Shift, and gives it back', (language, key) => {
      const m = build(language);
      m.services.input.keyDown(ev('ShiftLeft', 'Shift', true));
      expect(scan(m)).toEqual(cells('ShiftLeft'));
      m.services.input.keyDown(ev('Quote', '@', true));  // Shift+' on a UK PC
      expect(scan(m)).toEqual(cells('Symbol'));
      expect(scan(m)).toEqual(cells('Symbol', key));
      m.services.input.keyUp(ev('Quote', '@', true));
      expect(scan(m)).toEqual(cells('ShiftLeft'));
    });

  it('finds a command by its letter, and by the place of a key that has none', () => {
    const m = build('fr');
    m.services.input.keyDown(ev('AltLeft', 'Alt'));
    scan(m);
    m.services.input.keyDown(ev('KeyA', 'a'));
    expect(scan(m)).toEqual(cells('Function', 'Q'));
    m.services.input.keyUp(ev('KeyA', 'a'));
    scan(m);
    m.services.input.keyDown(ev('Digit1', '1'));       // Function+1, not +Shift+1
    expect(scan(m)).toEqual(cells('Function', '1'));
  });

  it('has no single key for a letter with a circumflex', () => {
    expect(build('fr').services.input.charDown!('ê')).toBe(false);
  });
});

describe('NC150 keyboard faces', () => {
  it.each(LANGUAGES)('in %s, has the NC100\'s 64 keys in the same places', (language) => {
    const uk = placeNc100Keys(), placed = placeNc150Keys(language);
    expect(placed.map(p => [p.key.id, p.key.cell, p.box])).toEqual(uk.map(p => [p.key.id, p.key.cell, p.box]));
    expect(placed.filter(p => p.key.homing).map(p => p.key.id)).toEqual(['F', 'J']);
    expect(placed.filter(p => p.key.colour).map(p => p.key.colour).sort()).toEqual(['blue', 'green', 'red', 'white', 'yellow']);
  });

  it('fits its taller panel between the top of the case and the keys', () => {
    expect(NC150_PANEL.y).toBeGreaterThanOrEqual(0);
    expect(NC150_PANEL.y + NC150_PANEL.height).toBeLessThan(placeNc150Keys('fr')[0].box.y);
    expect(NC150_PANEL.x + NC150_PANEL.width).toBeLessThan(NC100_SCENE.width);
  });
});

describe('NC150 snapshots', () => {
  // Pages RAM in, then counts through the display.
  const make = () => build('fr', [
    0x3e, 0x43, 0xd3, 0x13, 0x3e, 0xf0, 0xd3, 0x00, 0x21, 0x00, 0xf0,
    0x34, 0x23, 0x7c, 0xf6, 0xf0, 0x67, 0x18, 0xf8,
  ]);

  it('resume exactly', async () => {
    await expectExactResume({
      make, ext: '.nc100state', before: 10, after: 10,
      scramble: (m) => { m.memory.ram.fill(0x5a); },
    });
  });

  it('refuse a damaged file', async () => { await expectDamagedRefused(make, '.nc100state'); });

  it('are not taken by an NC100', async () => {
    const saved = await make().services.snapshots!.save('.nc100state');
    const other = new Nc100Machine('nc100');
    expect(await other.services.media.mount(saved!, 'x.nc100state')).toMatchObject({ ok: false });
  });
});

const rom = (language: Language) => `mcp/.cache/nc100/nc150-${language}.rom`;

describe.skipIf(!LANGUAGES.every(l => existsSync(rom(l))))('NC150 real firmware', () => {
  function start(language: Language, host?: MachineHost): Nc100Machine {
    const data = new Uint8Array(readFileSync(rom(language)));
    expect(nc100Entry.detectModelForRom(data)).toBe('nc150');
    const m = new Nc100Machine('nc150', null, language);
    if (host) m.attachHost(host);
    m.loadROM(data);
    return m;
  }
  const run = (m: Nc100Machine, n: number) => { for (let i = 0; i < n; i++) m.tick(); };
  function press(m: Nc100Machine, settle: number, ...keys: Nc100Cell[]): void {
    for (const k of keys) { m.keyboard.setCell(k, true); run(m, 3); }
    for (const k of keys) m.keyboard.setCell(k, false);
    run(m, settle);
  }
  const K = NC100_KEYS;
  function type(m: Nc100Machine, text: string): void {
    for (const ch of text) {
      expect(m.services.input.charDown!(ch), ch).toBe(true);
      run(m, 4); m.services.input.charUp!(ch); run(m, 4);
    }
  }
  /** Past the clock to the menu, and into a new document called "nota". */
  function toMenu(m: Nc100Machine): void { run(m, 150); press(m, 50, K.Stop); }
  function newDocument(m: Nc100Machine): void {
    press(m, 60, K.Function, K.N);
    type(m, 'nota');
    press(m, 80, K.Return);
  }
  const lines = (m: Nc100Machine) => m.ocrScreenForMcp().split('\n');

  it.each([
    ['fr', ['Paris', 'TRAITEMENT TEXTE', 'TABLEUR', 'JAUNE ET BLANC'], 'NOUVELLE'],
    ['it', ['Roma', 'VIDEOSCRITTURA', 'ELETTRONICA', 'GIALLO+BIANCO'], 'NUOVO'],
  ] as const)('in %s, starts at its menu and opens the spreadsheet', (language, menu, sheet) => {
    const m = start(language);
    m.clearBatteryRam();
    toMenu(m);
    const text = m.ocrScreenForMcp();
    for (const word of ['Amstrad NC150', ...menu]) expect(text).toContain(word);
    press(m, 100, K.Function, K.Up);
    expect(m.ocrScreenForMcp()).toContain(sheet);
  }, 20_000);

  // Accents that wait for a letter: the caps are checked below.
  const DEAD: Readonly<Record<Language, readonly (readonly [Nc100KeyId, 'plain' | 'shift'])[]>> = {
    fr: [['[', 'plain'], ['[', 'shift']],
    it: [["'", 'shift']],
  };

  it.each(LANGUAGES)('in %s, types what is printed on the caps', (language) => {
    const m = start(language);
    m.clearBatteryRam();
    toMenu(m);
    newDocument(m);
    const printing = nc150KeyRowsDrawn(language).flat().filter(k => !k.word && k.legends.length > 0);
    expect(printing).toHaveLength(47);
    const dead = (k: Nc100KeyDef, how: 'plain' | 'shift') => DEAD[language].some(([id, h]) => id === k.id && h === how);

    const plain = printing.filter(k => !dead(k, 'plain'));
    for (const k of plain) press(m, 4, k.cell);
    press(m, 4, K.Return);
    const shifted = printing.filter(k => !dead(k, 'shift'));
    for (const k of shifted) press(m, 4, K.ShiftLeft, k.cell);
    press(m, 4, K.Return);
    const symbols = printing.filter(k => k.symbol);
    for (const k of symbols) press(m, 4, K.Symbol, k.cell);
    run(m, 20);
    const got = lines(m);
    expect(got[1]).toBe(plain.map(k => k.legends[k.legends.length - 1].toLowerCase()).join(''));
    expect(got[2]).toBe(shifted.map(k => k.legends[0]).join(''));
    // The broken bar on the cap is a solid one on the screen.
    expect(got[3]).toBe(symbols.map(k => k.symbol).join('').replace('¦', '|'));
  }, 30_000);

  it.each([
    ['fr', [[['['], 'E'], [['ShiftLeft', '['], 'E']], 'êë'],
    ['it', [[['ShiftLeft', "'"], 'A'], [['Symbol', '2'], 'E'], [['Symbol', '='], 'E']], 'åëê'],
  ] as const)('in %s, puts an accent on the letter after it', (language, strokes, want) => {
    const m = start(language);
    m.clearBatteryRam();
    toMenu(m);
    newDocument(m);
    for (const [accent, letter] of strokes) {
      press(m, 4, ...(accent as readonly Nc100KeyId[]).map(id => K[id]));
      press(m, 4, K[letter as Nc100KeyId]);
    }
    run(m, 20);
    expect(lines(m)[1]).toBe(want);
  }, 20_000);

  it('takes a French PC\'s accent key and the accented letter that follows', () => {
    const m = start('fr');
    m.clearBatteryRam();
    toMenu(m);
    newDocument(m);
    for (const [code, key] of [['BracketLeft', 'Dead'], ['KeyE', 'ê'], ['KeyT', 't']]) {
      const e: HostKeyEvent = { code, key, shift: false, ctrl: false, alt: false };
      m.services.input.keyDown(e); run(m, 4);
      m.services.input.keyUp(e); run(m, 4);
    }
    run(m, 20);
    expect(lines(m)[1]).toBe('êt');
  }, 20_000);

  it.each([
    ['fr', 'Voilà: ça fait 12,50 $ (déjà payé)! [a]{b}~#|`\\^@ äæüöñß¼½«'],
    ['it', 'Perché no? Più 12,50 £ (è già così)! [a]{b}~#|\\@^ äæüöñß¼½µ'],
  ] as const)('in %s, gets every character that is typed, and keeps it through a reload', async (language, text) => {
    const store = new Map<string, { data: Uint8Array; name: string }>();
    const host: MachineHost = {
      setStatus() {}, async requestModel() { return false; },
      persistMedia(kind, data, name) { if (data) store.set(kind, { data, name }); else store.delete(kind); },
      async restoreMedia(kind) { return store.get(kind) ?? null; },
    };
    const open = async () => {
      const m = start(language, host);
      await m.restorePersisted();
      m.reset();
      return m;
    };
    let m = await open();
    toMenu(m);
    newDocument(m);
    type(m, text);
    run(m, 20);
    expect(lines(m)[1]).toBe(text);
    const inRam = () => Buffer.from(m.memory.ram).includes('12,50', 0, 'latin1');
    expect(inRam()).toBe(true);
    m.destroy();

    m = await open();
    run(m, 150);
    expect(m.asic.poweredOff).toBe(false);
    expect(inRam()).toBe(true);
  }, 30_000);
});
