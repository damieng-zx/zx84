/**
 * The English NC150's programs, each beside the same one on a UK machine: the NC100
 * for all it has, and the NC200 for the spreadsheet. Skipped without the real ROMs.
 */

import { describe, expect, it } from 'vitest';
import { haveRoms, start, type Notepad } from './english-nc150-harness.ts';

/** A screen without what is meant to differ: the machine's name, the time, the
 *  spaces between arrows, and a few words of the newer firmware's. */
const plain = (n: Notepad): string[] => n.lines().map(l => l
  .replace(/\d\d:\d\d:\d\d/g, '')
  .replace(/← →/g, '←→').replace(/↑ ↓/g, '↑↓')
  .replace(/^ *(NC150 v1\.11 \(zx84\)|Amstrad NC100 v1\.00) */, '')
  .replace(/Amstrad NC1[05]0/, 'NC')
  .replace(/^ *Please type a name/, 'Type a name')
  .replace(/\bFIND string/, 'Find string').replace(/\bREPLACE with/, 'Replace with')
  .replace(/GOTO P\(age\), L\(ine\) or C\(olumn\)/, 'Goto (P)age, (L)ine or (C)olumn')
  .replace('functions (Lapcat)', 'functions').replace('I - Ignore word,', 'I - Ignore word:')
  .replace(/press ↵\. Press P to print\.$/, 'press ↵')
  .replace(/^Document (transfer port and )?format.*/, 'Document format')
  // Dates: a short month, and no nought before the day.
  .replace(/entry for (\d+ \w{3})\w* /, 'entry for $1 ').replace(/\b0(\d January)/, '$1')
  // The checker's panel covers one letter less of the top line.
  .replace(/finish or( pr)?$/, 'finish or')
  .replace(/ {2,}/g, ' ').trim());

const DOCUMENT = ['Function+N', "'test", 'Return'];

/** Take the same steps on both, and compare every screen on the way. */
function same(steps: readonly string[], to: readonly string[] = []): string[] {
  const english = start('english'), nc100 = start('nc100');
  for (const s of to) { english.step(s); nc100.step(s); }
  for (const [i, s] of steps.entries()) {
    english.step(s);
    nc100.step(s);
    expect(plain(english), `after ${[...to, ...steps.slice(0, i + 1)].join(', ')}`).toEqual(plain(nc100));
  }
  return plain(english);
}

describe.skipIf(!haveRoms)('English NC150 screens, as the NC100\'s', () => {
  it.each<[string, string[]]>([
    ['the system settings', ['Menu', 'Down 20', 'Down 20', 'Down 20', 'Down 20', 'Right 20', 'Down 20', 'Down 20', 'Return']],
    ['a password and what it keeps', ['Function+Menu', "'abcd", 'Return', "'abcd", 'Return', "'mine"]],
    ['the calculator', ['Function+Right', 'J', '/', 'K', ',']],
    ['the address book', ['Function+D', "'smith", 'Return']],
    ['the diary\'s menu and the calendar', ['Function+Down', 'Right', 'Right 20', 'Down 20', 'Return']],
    ['the time manager', ['Function+Down', 'Down']],
  ])('%s', (_, steps) => { same(steps); }, 20_000);

  it.each<[string, string[]]>([
    ['page layout', ['Function+7', 'Down 20', 'Stop']],
    ['the status line', ['Function+8']],
    ['clearing a document: no', ["'one two", 'Function+DelLeft', 'N', "'three"]],
    ['clearing a document: yes', ["'one two", 'Function+DelLeft', 'Y', "'three"]],
    ['finding and replacing', ["'one two one", 'Symbol+Up', 'Control+Left', 'Function+6', "'one", 'Return', "'six", 'Return']],
    ['going to a line', ["'one", 'Control+G', 'L', "'1", 'Return']],
    ['spelling', ["'recieve ", 'Function+1 200', 'Stop 200']],
    ['counting words', ["'one two three", 'Function+=']],
    ['the stored documents', ["'one", 'Stop', 'Function+L', 'Menu', 'R', "'other", 'Return']],
    ...['E', 'D', 'P', 'R', 'F'].map((letter): [string, string[]] =>
      [`${letter} in the list of documents`, ["'one", 'Stop', 'Function+L', 'Menu', letter]]),
    ['deleting a document', ["'one", 'Stop', 'Function+L', 'Function+DelRight', 'Y']],
  ])('%s', (_, steps) => { same(steps, DOCUMENT); }, 20_000);
});

describe.skipIf(!haveRoms)('English NC150 menus', () => {
  // Left out are D, the list of macros, and P, print to screen: the newer firmware
  // fits a line more on each page of those.
  /** The letter each choice starts with: "B - Bold", "E » Editing ...". */
  const letters = (n: Notepad) => [...n.lines().join('\n').matchAll(/(?:^ *| {2,})([A-Z]) [-»] /gm)].map(m => m[1]);

  it.each([
    ['its main one', [], 10, 'DP'], ['Style', ['S'], 10, ''],
    ['Editing', ['E'], 9, ''], ['Text formatting', ['T'], 7, ''],
  ] as const)('does what the NC100 does for every letter it shows in %s', (_, into, count, skip) => {
    const open = (which: 'english' | 'nc100') => {
      const n = start(which);
      for (const s of [...DOCUMENT, "'one ", 'Menu 50', ...into]) n.step(s);
      return n;
    };
    const shown = letters(open('english'));
    expect(shown).toHaveLength(count);
    expect(shown).toEqual(letters(open('nc100')));
    for (const letter of shown) {
      if (skip.includes(letter)) continue;
      const [english, nc100] = [open('english'), open('nc100')].map(n => {
        const before = plain(n);
        n.press(60, letter);
        const after = plain(n);
        expect(after, letter).not.toEqual(before);
        n.type('x');
        return [after, plain(n)];
      });
      expect(english, letter).toEqual(nc100);
    }
  }, 60_000);
});

describe.skipIf(!haveRoms)('English NC150 spreadsheet, as the NC200\'s', () => {
  /** What the cells of column A show after each formula is typed into the next. */
  const sums = (which: 'english' | 'nc200', formulas: readonly string[]) => {
    const n = start(which);
    for (const s of ['Function+Up 200', 'Left 300', 'M 100', 'Return 200']) n.step(s);
    return formulas.map((f, i) => {
      n.type(f);
      n.step('Return 90');
      // What it shows, or the message that refuses it: then Stop puts the entry aside.
      const row = n.lines().find(l => l.startsWith(`${i + 1}`.padStart(3)));
      const cell = `${row!.slice(4, 16).trim()} ${n.lines()[1].slice(6, 50).replace(/^ .*/, '')}`.trim();
      if (n.lines()[2].includes('>>')) n.step('Stop 60');
      n.step('Down 30');
      return cell;
    });
  };

  it.each([
    ['arithmetic', ['(12.75', '(a1*2/7', '(1/3', '(a1*3.3', '(-a1^3', '(1/0', '(1000000/7', '(0.1+0.2']],
    ['functions', ['(12.75', '(sqrt(a1)', '(max(a1.a2,99.5)', '(sum(a1.a3)', '(min(a1.a3)', '(round(a2,3)', '(ln(a1)', '(qq(1)']],
    ['more functions', ['(12.75', '(log10(a1)', '(sin(a2)', '(average(a1.a3)', '(exp(a2)', '(count(a1.a5)', '(int(a1/2)', '(abs(-a2)']],
  ])('%s', (_, formulas) => {
    const english = sums('english', formulas);
    expect(english[0]).toBe('12.75');
    expect(new Set(english).size).toBeGreaterThan(5);
    expect(english).toEqual(sums('nc200', formulas));
  }, 30_000);
});

describe.skipIf(!haveRoms)('English NC150 worksheets', () => {
  /** The rows of the sheet that show, by number, on the way down to `last`. */
  const rows = (which: 'english' | 'nc200', keys: string[], last: number) => {
    const n = start(which);
    for (const s of keys) n.step(s);
    const seen = new Map<number, string>();
    for (let i = 0; i < last; i++) {
      for (const l of n.lines().slice(4)) {
        const row = /^ {0,2}(\d{1,3}) /.exec(l);
        if (row) seen.set(+row[1], l.trimEnd());
      }
      n.step('Down 60');
    }
    return Array.from({ length: last }, (_, i) => seen.get(i + 1));
  };

  it.each(['SALES', 'TAX', 'IRR', 'ADLIST', 'TBEAM', 'PLOT1', 'PLOT2'])('works out the demonstration sheet %s as the NC200 does', (name) => {
    const keys = ['Function+Up 200', 'Left 300', 'D 200', `'${name.toLowerCase()}`, 'Return 300',
      // ! works it all out again. IRR tries one rate after another, for about a minute.
      `ShiftLeft+1 ${name === 'IRR' ? 3300 : 300}`];
    const english = rows('english', keys, 12);
    expect(english.filter(Boolean).length).toBeGreaterThan(8);
    expect(english).toEqual(rows('nc200', keys, 12));
  }, 20_000);

  it('keeps a sheet, and opens it again', () => {
    const made = ['Function+Up 200', 'Left 300', 'M 100', 'Return 200', "'(12.75", 'Return 90', 'Down 30', "'(a1*2", 'Return 90'];
    const n = start('english');
    for (const s of [...made, 'Q 200', 'Right 200']) n.step(s);
    expect(n.lines()[1].trim()).toBe('RESTART.MEM');
    n.step('Return 300');
    const cell = (row: number) => n.lines().find(l => l.startsWith(`${row}`.padStart(3)))?.slice(4, 16).trim();
    expect([cell(1), cell(2)]).toEqual(['12.75', '25.5']);
  });
});

describe.skipIf(!haveRoms)('English NC150 terminal', () => {
  it.each([
    ['P', 'Port Settings'], ['S', 'SEND A FILE'], ['R', 'RECEIVE A FILE'], ['T', 'Block retries'], ['Q', 'WORD PROCESSOR'],
  ])('%s in its options opens %s', (letter, words) => {
    const n = start('english');
    for (const s of ['Function+S 200', 'Menu 100']) n.step(s);
    expect(n.lines().join('\n')).toMatch(new RegExp(`\\b${letter} - `));
    n.press(150, letter);
    expect(n.lines().join('\n')).toContain(words);
  });
});

describe.skipIf(!haveRoms)('English NC150 memory card', () => {
  it('is formatted when Y is pressed', () => {
    const n = start('english');
    n.m.insertCard(new Uint8Array(0x20000), 'blank.card');
    for (const s of ['Function+N', "'test", 'Return', "'one", 'Stop', 'Function+L', 'Menu', 'F 150']) n.step(s);
    expect(n.lines().join('\n')).toContain('Press Y for Yes, N for No:');
    n.step('Y 300');
    // 128K less the card's own first 2K.
    expect(n.lines().join('\n')).toContain('Memory card has been formatted (free: 129,024)');
  });
});
