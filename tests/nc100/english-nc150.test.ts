/**
 * The English NC150: Amstrad's ROMs laid over one another in memory. Everything
 * here needs the real ROMs in the cache, and is skipped without them, but for what
 * happens when the ROMs are not the right ones.
 */

import { describe, expect, it } from 'vitest';
import { nc100Entry } from '@/machines/nc100/descriptor.ts';
import { ENGLISH_NC150_SIZE, englishNc150 } from '@/machines/nc100/english-nc150.ts';
import { ENGLISH_NC150, type Overlay } from '@/machines/nc100/english-nc150-table.ts';
import { NC100_KEYS, type Nc100Cell } from '@/machines/nc100/nc100-keyboard.ts';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { nvKeys } from '@/machines/nc100/nonvolatile.ts';
import { nc150KeyRowsDrawn } from '@/machines/nc100/ui/keyboard/layout.ts';
import type { HostKeyEvent, MachineHost } from '@/machines/machine.ts';
import { haveRoms, joined, romFile, start } from './english-nc150-harness.ts';

const createNc100 = await nc100Entry.load();

const PAGE = 0x4000, ROM = 0x80000;
const triples = (list: readonly number[]) =>
  Array.from({ length: list.length / 3 }, (_, i) => list.slice(i * 3, i * 3 + 3) as [number, number, number]);

describe('English NC150 overlay', () => {
  it('leaves the first ROM alone, and says which is wrong, when they are not the ones expected', () => {
    const roms = new Uint8Array(ENGLISH_NC150_SIZE);
    roms.fill(0x5a, 0, 0x80000);
    const said: string[] = [];
    const m = new Nc100Machine('nc150', null, 'en');
    m.attachHost({ setStatus: (s: string) => said.push(s) } as unknown as MachineHost);
    m.loadROM(roms);
    expect(m.memory.rom.every(b => b === 0x5a)).toBe(true);
    expect(said).toEqual(['No English NC150: amstrad/nc150-it.rom is not the expected ROM']);
  });

  it('writes each place once, and nothing outside the page it starts in', () => {
    const { copies, words } = ENGLISH_NC150;
    const taken = new Uint8Array(ROM);
    const twice: string[] = [];
    const take = (to: number, length: number) => {
      if (taken.subarray(to, to + length).some(Boolean)) twice.push(to.toString(16));
      taken.fill(1, to, to + length);
    };
    expect(copies.length % 3).toBe(0);
    for (const [to, from, length] of triples(copies)) {
      const at = `${to.toString(16)} from ${from.toString(16)}`;
      expect(length, at).toBeGreaterThan(0);
      expect(from + length, at).toBeLessThanOrEqual(ENGLISH_NC150_SIZE);
      // Only the checker, page 8 and 9, and its dictionary are longer than a page.
      if (length < PAGE) expect((to + length - 1) >> 14, at).toBe(to >> 14);
      take(to, length);
    }
    for (const [to, text] of words) {
      expect((to + text.length - 1) >> 14, text).toBe(to >> 14);
      expect([...text].every(c => c.charCodeAt(0) < 0x100), text).toBe(true);
      take(to, text.length);
    }
    expect(twice).toEqual([]);
  });

  it('points into the page the address is in, or to the spreadsheet\'s messages', () => {
    const { pointers } = ENGLISH_NC150;
    expect(pointers.length % 2).toBe(0);
    for (let i = 0; i < pointers.length; i += 2) {
      const from = pointers[i] >> 14, to = pointers[i + 1] >> 14;
      // Pages 16 to 25 are the spreadsheet, whose messages are in page 17.
      if (from < 16 || from > 25 || to !== 17) expect(to, pointers[i].toString(16)).toBe(from);
    }
  });
});

describe.skipIf(!haveRoms)('English NC150 overlay on the real ROMs', () => {
  const NOTHING: Overlay = { copies: [], words: [], pointers: [], pictures: [] };

  it('is the Italian ROM when there is nothing to copy', () => {
    const { rom, unexpected } = englishNc150(joined(), NOTHING);
    expect(unexpected).toBeNull();
    expect(Buffer.compare(rom, romFile('nc150-it.rom'))).toBe(0);
  });

  it('refuses a donor with one bit changed', () => {
    const roms = joined();
    roms[0x80000 + 0x12345] ^= 1;
    const { rom, unexpected } = englishNc150(roms);
    expect(unexpected).toBe('amstrad/nc200.rom');
    expect(Buffer.compare(rom, romFile('nc150-it.rom'))).toBe(0);
  });

  it('does not change the ROMs it is given', () => {
    const roms = joined();
    englishNc150(roms);
    expect(Buffer.compare(roms, joined())).toBe(0);
  });

  it('is not made from a ROM of the usual size', () => {
    const m = new Nc100Machine('nc150', null, 'en');
    m.loadROM(romFile('nc150-it.rom'));
    expect(Buffer.compare(m.memory.rom, romFile('nc150-it.rom'))).toBe(0);
  });
});

/** A machine with an empty document open. */
function writer(which: 'english' | 'italian' | 'nc100') {
  const n = start(which);
  n.press(60, 'Function', 'N');
  n.type('test');
  n.press(80, 'Return');
  /** What the checker shows beside the document. */
  const panel = () => n.lines().slice(1).map(l => l.slice(60).trim()).filter(l => /[^─]/.test(l));
  return { ...n, panel };
}

/** Each word the checker stops at, with what it suggests for it. */
function check(which: 'nc100' | 'english', words: string): string[] {
  const { press, type, panel } = writer(which);
  type(`${words} `);
  press(200, 'Function', '1');
  const stops: string[] = [];
  for (let n = 0; n < 24; n++) {
    const [word, ...menu] = panel();
    if (menu.length < 3) return stops;
    press(250, 'L');
    const list = panel();
    const found = list.some(l => l.includes('↑↓'));
    stops.push(`${word}: ${found ? list.filter(l => !/^(Press|Stop)/.test(l)).join(' ') : '-'}`);
    if (found) press(60, 'Stop');
    press(200, 'Return');
    if (panel()[0] === word) press(200, 'I');
  }
  return stops;
}

describe.skipIf(!haveRoms)('English NC150 spelling checker', () => {
  it('knows English and not Italian', () => {
    expect(check('english', 'house recieve casa until')).toEqual([
      'recieve: receive relieve', expect.stringMatching(/^casa: /),
    ]);
  });

  // Ordinary slips, British and American, words nothing is suggested for, capitals
  // the document lacks, apostrophes it lacks, and one word too long for the panel.
  it.each([
    'seperate wich tommorow rythm colour color theater',
    'boxs beter monday amstrad b mississippi',
    'dont weve hte adn houze antidisestablishmentarianism',
  ])('stops where the NC100 does, with its suggestions: %s', (words) => {
    const nc100 = check('nc100', words);
    expect(nc100.length).toBeGreaterThan(4);
    expect(check('english', words)).toEqual(nc100);
  }, 30_000);

  it('stores a word, shows it and removes it', () => {
    const { press, type, lines, panel } = writer('english');
    type('zxqw ');
    press(200, 'Function', '1');
    expect(panel()[0]).toBe('zxqw');
    press(200, 'S');
    press(200, 'Function', '1');
    expect(panel(), 'a stored word is right').toEqual([]);

    const editing = (key: string) => { press(80, 'Menu'); press(80, 'E'); press(120, key); };
    editing('V');
    expect(lines()[1]).toBe('zxqw');
    press(80, 'Stop');

    editing('R');
    type('zxqw');
    press(200, 'Return');
    press(200, 'Function', '1');
    expect(panel()[0], 'a removed word is wrong again').toBe('zxqw');
  });
});

describe.skipIf(!haveRoms)('English NC150 keyboard', () => {
  /** The codes of the 64 keys: alone, with Shift, Symbol, Control and Function, then
   *  Caps Lock, Symbol and Shift, Control and Shift, and the calculator's. */
  const table = (rom: Uint8Array, at: number) => Array.from({ length: 64 }, (_, key) =>
    Array.from({ length: 9 }, (_, use) => rom[at + key * 18 + use * 2] | rom[at + key * 18 + use * 2 + 1] << 8));
  const FUNCTION = 4;

  it('has the NC100\'s codes for all but Function, and the NC150\'s for that', () => {
    const uk = table(romFile('nc100.rom'), 0x1660);
    const italian = table(romFile('nc150-it.rom'), 0x169f);
    expect(table(englishNc150(joined()).rom, 0x169f)).toEqual(
      uk.map((codes, key) => codes.map((code, use) => (use === FUNCTION ? italian[key][use] : code))));
  });

  const PRINTING = [...'1234567890-=QWERTYUIOP[]ASDFGHJKL;\'#ZXCVBNM,./\\'];

  it.each([
    ['alone', []], ['with Shift', ['ShiftLeft']], ['with Symbol', ['Symbol']],
    ['with Symbol and Shift', ['Symbol', 'ShiftLeft']],
    ['with Caps Lock', ['CapsLock']], ['with Caps Lock and Symbol', ['CapsLock', 'Symbol']],
  ])('types what the NC100 does, %s', (_, mods) => {
    const typed = (which: 'nc100' | 'english') => {
      const { press, lines } = writer(which);
      if (mods.includes('CapsLock')) press(10, 'CapsLock');
      const held = mods.filter(k => k !== 'CapsLock');
      // An A after each shows an accent that waits for its letter.
      for (const key of PRINTING) { press(4, ...held, key); press(4, 'A'); }
      return lines().slice(1).join(' ').replace(/ +/g, ' ');
    };
    const nc100 = typed('nc100');
    expect(nc100.match(/a/gi)!.length).toBeGreaterThan(40);
    // Symbol+D types the date, which the newer firmware puts no nought in front of.
    expect(typed('english')).toBe(nc100.replace('01 January', '1 January'));
  }, 20_000);

  // The NC100 has no games, spreadsheet, Function+R or Function+Stop.
  it.each([
    ['R', 'Ranger Connect'], ['Up', 'WORKSHEET'], ['Stop', 'SPREADSHEET'], ['S', 'Serial Terminal'], ['C', 'January 1990'],
    ['G', '║'],                                        // the games' menu is a picture
  ])('keeps the NC150\'s Function+%s', (key, words) => {
    const after = (which: 'english' | 'italian') => {
      const { press, type, lines, m } = writer(which);
      type('one two ');
      const before = lines().join('\n');
      press(120, 'Function', key);
      expect(lines().join('\n'), which).not.toBe(before);
      return { text: lines().join('\n'), page: m.memory.ports.join() };
    };
    const english = after('english');
    expect(english.page, 'the program that has come in').toBe(after('italian').page);
    expect(english.text).toContain(words);
  }, 20_000);
});

describe('English NC150 in zx84', () => {
  const made = () => createNc100('nc150', null);

  it('is made from the two ROMs as Amstrad made them', () => {
    expect(nc100Entry.romSources('nc150')).toEqual(['amstrad/nc150-it.rom', 'amstrad/nc200.rom']);
    expect(made().descriptor.locale).toBe('uk');
  });

  it('keeps its own battery-backed memory', () => {
    const others = [nvKeys('nc150', 'fr'), nvKeys('nc150', 'it'), nvKeys('nc100')].flatMap(k => Object.values(k));
    for (const key of Object.values(nvKeys('nc150'))) expect(others).not.toContain(key);
  });

  it.each<[string, string, boolean, (keyof typeof NC100_KEYS)[]]>([
    ['Semicolon', ';', false, [';']], ['Quote', '@', true, ['ShiftLeft', "'"]], ['Minus', '-', false, ['-']], ['Slash', '/', false, ['/']],
  ])('has %s, which types %s on a UK PC, where the NC100 does', (code, key, shift, want) => {
    const m = made();
    const ev = (c: string, k: string): HostKeyEvent => ({ code: c, key: k, shift, ctrl: false, alt: false });
    if (shift) m.services.input.keyDown(ev('ShiftLeft', 'Shift'));
    m.services.input.keyDown(ev(code, key));
    const down = (cell: Nc100Cell) => (m.cpu.portIn(0xb0 + cell[0]) >> cell[1]) & 1;
    for (let scan = 0; scan < 4; scan++) { for (let row = 0; row < 10; row++) m.cpu.portIn(0xb0 + row); m.keyboard.scan(); }
    expect(want.map(id => down(NC100_KEYS[id]))).toEqual(want.map(() => 1));
  });

  it.skipIf(!haveRoms)('types what is on its caps', () => {
    const { press, lines } = writer('english');
    const caps = nc150KeyRowsDrawn('en').flat().filter(k => !k.word && k.legends.length > 0);
    expect(caps).toHaveLength(47);
    for (const k of caps) press(4, k.id as string);
    press(4, 'Return');
    for (const k of caps) press(4, 'ShiftLeft', k.id as string);
    press(20, 'Return');
    expect(lines()[1]).toBe(caps.map(k => k.legends[k.legends.length - 1].toLowerCase()).join(''));
    expect(lines()[2]).toBe(caps.map(k => k.legends[0]).join('').replace('¦', '|'));
  }, 20_000);
});
