/**
 * Reads THIRD_PARTY.md for the Licences panel, so that there is one list of
 * notices and not two. It knows only the Markdown that file uses:
 *
 *   ## Subject
 *   ### Name — Licence
 *   paragraphs, "- " lists and ``` blocks, with `code`, **bold** and links
 */

export type Span =
  | { kind: 'text' | 'code' | 'bold'; text: string }
  | { kind: 'link'; text: string; href: string };

export type Block =
  | { kind: 'text'; spans: Span[] }
  | { kind: 'list'; items: Span[][] }
  | { kind: 'pre'; text: string };

export interface Notice { name: string; licence: string; blocks: Block[] }
export interface NoticeGroup { title: string; intro: Block[]; notices: Notice[] }

const SPAN = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s)]*[^\s).,;:])/g;

/** `base` is what links to the repository's own files are relative to. */
function parseSpans(text: string, base: string): Span[] {
  const spans: Span[] = [];
  let at = 0;
  for (const m of text.matchAll(SPAN)) {
    if (m.index > at) spans.push({ kind: 'text', text: text.slice(at, m.index) });
    at = m.index + m[0].length;
    if (m[1]) spans.push({ kind: 'code', text: m[1] });
    else if (m[2]) spans.push({ kind: 'bold', text: m[2] });
    else if (m[3]) spans.push({ kind: 'link', text: m[3], href: new URL(m[4], base).href });
    else spans.push({ kind: 'link', text: m[5], href: m[5] });
  }
  if (at < text.length) spans.push({ kind: 'text', text: text.slice(at) });
  return spans;
}

function parseBlocks(lines: readonly string[], base: string): Block[] {
  const blocks: Block[] = [];
  let run: string[] = [];
  const flush = () => {
    if (run.length === 0) return;
    if (run[0].startsWith('- ')) {
      const items: string[] = [];
      for (const line of run) {
        if (line.startsWith('- ')) items.push(line.slice(2));
        else items[items.length - 1] += ' ' + line.trim();
      }
      blocks.push({ kind: 'list', items: items.map(i => parseSpans(i, base)) });
    } else {
      blocks.push({ kind: 'text', spans: parseSpans(run.join(' '), base) });
    }
    run = [];
  };
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('```')) {
      flush();
      const from = ++i;
      while (i < lines.length && !lines[i].startsWith('```')) i++;
      blocks.push({ kind: 'pre', text: lines.slice(from, i).join('\n') });
    } else if (lines[i].trim() === '') {
      flush();
    } else {
      run.push(lines[i]);
    }
  }
  flush();
  return blocks;
}

/** What comes before the first subject is about the file, and is left out. */
export function parseNotices(markdown: string, base: string): NoticeGroup[] {
  const groups: NoticeGroup[] = [];
  let body: string[] = [];
  let fenced = false;
  const finish = () => {
    const group = groups[groups.length - 1];
    if (!group) { body = []; return; }
    const blocks = parseBlocks(body, base);
    const notice = group.notices[group.notices.length - 1];
    if (notice) notice.blocks = blocks; else group.intro = blocks;
    body = [];
  };
  for (const line of markdown.split(/\r?\n/)) {
    if (line.startsWith('```')) fenced = !fenced;
    if (!fenced && line.startsWith('## ')) {
      finish();
      groups.push({ title: line.slice(3).trim(), intro: [], notices: [] });
    } else if (!fenced && line.startsWith('### ') && groups.length > 0) {
      finish();
      const [name, ...licence] = line.slice(4).trim().split(' — ');
      groups[groups.length - 1].notices.push({ name, licence: licence.join(' — '), blocks: [] });
    } else {
      body.push(line);
    }
  }
  finish();
  return groups;
}
