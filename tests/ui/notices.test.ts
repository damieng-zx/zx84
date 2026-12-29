import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { registry } from '@/machines/registry.ts';
import { type Block, CREDITS_HEADING, mergeCredits, parseNotices, parseThanks } from '@/ui/notices.ts';

const BASE = 'https://example.com/blob/main/';

describe('parseNotices', () => {
  it('sorts notices under their subjects, and leaves out what comes before the first', () => {
    const groups = parseNotices('# Title\n\nAbout.\n\n## One\n\nIntro.\n\n### A — MIT\n\nText.\n\n### B\n\n## Two\n', BASE);
    expect(groups.map(g => [g.title, g.intro.length, g.notices.map(n => [n.name, n.licence, n.blocks.length])]))
      .toEqual([['One', 1, [['A', 'MIT', 1], ['B', '', 0]]], ['Two', 0, []]]);
  });

  it('keeps a licence text exactly, headings and lists in it included', () => {
    const [group] = parseNotices('## G\r\n\r\n### A — X\r\n\r\n```\r\n## Not a subject\r\n\r\n- 1  two\r\n```\r\n', BASE);
    expect(group.notices[0].blocks).toEqual([{ kind: 'pre', text: '## Not a subject\n\n- 1  two' }]);
  });

  it('joins wrapped lines and finds code, bold and links', () => {
    const [group] = parseNotices('## G\n\n### A — X\n\nSee `a.ts`\nat (https://x.org/a), or [b](./b.txt).\n\n- **C**: one\n  two\n- three\n', BASE);
    expect(group.notices[0].blocks).toEqual([
      { kind: 'text', spans: [
        { kind: 'text', text: 'See ' }, { kind: 'code', text: 'a.ts' }, { kind: 'text', text: ' at (' },
        { kind: 'link', text: 'https://x.org/a', href: 'https://x.org/a' }, { kind: 'text', text: '), or ' },
        { kind: 'link', text: 'b', href: 'https://example.com/blob/main/b.txt' }, { kind: 'text', text: '.' },
      ] },
      { kind: 'list', items: [
        [{ kind: 'bold', text: 'C' }, { kind: 'text', text: ': one two' }],
        [{ kind: 'text', text: 'three' }],
      ] },
    ]);
  });
});

describe('parseThanks', () => {
  it('reads only the Acknowledgments, grouped by the headings in it', () => {
    const readme = '## Other\r\n\r\n### Not this\r\n\r\n## Acknowledgments\r\n\r\nHello.\r\n\r\n### One\r\n\r\n- **A**, x\r\n- B\r\n\r\n### Two\r\n\r\n- C\r\n\r\n## After\r\n\r\n### Nor this\r\n';
    const list = (...items: object[][]) => [{ kind: 'list', items }];
    expect(parseThanks(readme, BASE)).toEqual([
      { title: 'One', notices: [], intro: list([{ kind: 'bold', text: 'A' }, { kind: 'text', text: ', x' }], [{ kind: 'text', text: 'B' }]) },
      { title: 'Two', notices: [], intro: list([{ kind: 'text', text: 'C' }]) },
    ]);
  });

  it('finds none in a file without them', () => {
    expect(parseThanks('# Title\n\n### A\n', BASE)).toEqual([]);
  });
});

describe('mergeCredits', () => {
  it('puts thanks and notices under one heading, thanks first, and the rest last', () => {
    const thanks = parseNotices('## A\n\nThanks.\n\n## B\n\nMore.\n', BASE);
    const notices = parseNotices('## Texts\n\n### T\n\n## B\n\nIntro.\n\n### N — MIT\n', BASE);
    const text = (b: Block) => b.kind === 'text' && b.spans[0].text;
    expect(mergeCredits(thanks, notices).map(g => [g.title, g.intro.map(text), g.notices.map(n => n.name)]))
      .toEqual([['A', ['Thanks.'], []], ['B', ['More.', 'Intro.'], ['N']], ['Texts', [], ['T']]]);
  });
});

describe('the credits', () => {
  const thanks = parseThanks(readFileSync('README.md', 'utf8'), BASE);

  it.each(registry.map(entry => entry.kind))('thank somebody for %s', kind => {
    expect(thanks.find(g => g.title === CREDITS_HEADING[kind])?.intro.length).toBeGreaterThan(0);
  });

  it('use the same headings for the notices as for the thanks', () => {
    const notices = parseNotices(readFileSync('THIRD_PARTY.md', 'utf8'), BASE).map(g => g.title);
    expect(notices.filter(title => !thanks.some(t => t.title === title))).toEqual(['Licence texts']);
  });
});

describe('THIRD_PARTY.md', () => {
  const text = readFileSync('THIRD_PARTY.md', 'utf8');
  const groups = parseNotices(text, BASE);
  const notices = groups.flatMap(g => g.notices);

  it('says what licence each thing is under', () => {
    const listed = groups.slice(0, -1);              // the last holds the texts
    expect(listed.flatMap(g => g.notices).filter(n => !n.licence || n.blocks.length === 0)).toEqual([]);
    expect(groups.filter(g => g.notices.length === 0)).toEqual([]);
  });

  it('names only files that exist', () => {
    const codes = (blocks: Block[]) => blocks.flatMap(b =>
      b.kind === 'text' ? b.spans : b.kind === 'list' ? b.items.flat() : [])
      .filter(s => s.kind === 'code').map(s => s.text);
    // Paths into MAME's tree look like ours, but for where they start.
    const ours = notices.flatMap(n => codes(n.blocks))
      .filter(p => /^(src|tools)\//.test(p) && !/^src\/(mame|devices|lib)\//.test(p));
    expect(ours.length).toBeGreaterThan(10);
    expect(ours.filter(p => !existsSync(p))).toEqual([]);
  });

  it('covers every package the app is built with', () => {
    const NAMES: Record<string, string> = { 'solid-js': 'Solid', 'solid-icons': 'Solid Icons and Heroicons' };
    const used = new Set<string>();
    for (const file of readdirSync('src', { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(file)) continue;
      for (const m of readFileSync(join('src', file), 'utf8').matchAll(/^(?:import|export)[^'\n]*from '([a-z][^'/]*)/gm)) used.add(m[1]);
    }
    expect([...used].sort()).toEqual(Object.keys(NAMES).sort());
    for (const name of Object.values(NAMES)) expect(notices.map(n => n.name)).toContain(name);
  });
});
