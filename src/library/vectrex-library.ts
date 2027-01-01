/**
 * The Vectrex software library, `library/vectrex.json` on R2 (see
 * `library-source.ts`): the titles of the TOSEC GCE Vectrex set, each with the
 * links its cartridge images are downloaded from.
 *
 * There is no ZXDB for the Vectrex, so titles are derived from TOSEC file names
 * (`tosec-name.ts`): one entry per title/date/publisher, each with its dumps
 * ordered best first.
 *
 * `buildVectrexTitles` is the pure half the builder (`tools/build-vectrex-
 * library.ts`) runs; the rest is what the library browser uses.
 */

import { nameMatches } from './name-match.ts';
import { describeDumpFlags, dumpRank, hasDumpFlag, parseTosecName, type TosecName } from './tosec-name.ts';
import { crc32Hex, type LibraryDocument, type LibraryFile, type LibraryShot } from './library-source.ts';

// ── The document ───────────────────────────────────────────────────────────

/** One dump of a title. */
export interface VectrexFile extends LibraryFile {
  /** The TOSEC square-bracket text that tells it from its siblings
   *  ("[a]", "[h RLB][o]"); absent for the clean dump. */
  label?: string;
  /** Set when TOSEC marks it a bad dump and no good dump of the title exists. */
  bad?: true;
}

export interface VectrexTitle {
  /** Made from the name and the year: its pictures are named after it. */
  id: string;
  /** Version included. */
  title: string;
  /** Absent when TOSEC cannot pin one down. */
  year?: number;
  /** Empty when unknown. */
  publishers: string[];
  /** "Games", "Demos - Music", … */
  category: string;
  /** TOSEC copyright status when not commercial ("PD", "FW"). */
  copyright?: string;
  /** Development status ("proto", "beta", "preview"). */
  status?: string;
  /** Set for a demo release. */
  demo?: true;
  /** Hardware the title needs or supports, from TOSEC's "more info"
   *  (`lightpen`, `spinner`, `3d-imager`). */
  hardware?: string[];
  /** Dumps, best first. */
  files: VectrexFile[];
  /** The pictures there are of it. */
  shots?: LibraryShot[];
}

/** An id for each title, in the same order: these are not in 8bitdb, whose ids
 *  name the pictures of every other library's titles. */
export function vectrexTitleIds(titles: readonly Pick<VectrexTitle, 'title' | 'year'>[]): string[] {
  const used = new Map<string, number>();
  return titles.map(({ title, year }) => {
    const id = ['vectrex', ...title.toLowerCase().match(/[a-z0-9]+/g) ?? [], ...(year ? [year] : [])].join('-');
    const n = (used.get(id) ?? 0) + 1;
    used.set(id, n);
    return n > 1 ? `${id}-${n}` : id;
  });
}

export interface VectrexLibrary extends LibraryDocument {
  titles: VectrexTitle[];
}

/** Cartridge image types to look for inside a downloaded zip. */
export const VECTREX_IMAGE_EXTENSIONS = ['.bin', '.vec', '.gam'];

// ── Building (tools/build-vectrex-library.ts) ──────────────────────────────

/** One image from the set, as the builder reads it. */
export interface VectrexSourceFile {
  /** The TOSEC category folder, without its "GCE Vectrex - " prefix and
   *  " (TOSEC …)" suffix: "Games", "Demos - Music", … */
  category: string;
  fileName: string;
  /** Where it can be downloaded from, as in `LibraryFile.links`. */
  link: string;
  data: Uint8Array;
}

export interface VectrexBuild {
  titles: VectrexTitle[];
  /** Images left out, with the reason. */
  skipped: { fileName: string; reason: string }[];
}

/** The cartridge signature the BIOS checks before it runs a cart. */
const GCE = [0x67, 0x20, 0x47, 0x43, 0x45]; // "g GCE"

function isCartridge(data: Uint8Array): boolean {
  return data.length >= 11 && GCE.every((b, i) => data[i] === b);
}

/** TOSEC "more info" text → hardware tag. */
function hardwareTag(info: string): string | null {
  const s = info.toLowerCase();
  if (s === 'lightpen' || s === 'light pen') return 'lightpen';
  if (s.includes('spinner')) return 'spinner';
  if (s.includes('3d imager') || s.includes('3-d imager')) return '3d-imager';
  return null;
}

/** The square-bracket text of a name, flags then more info. */
function bracketLabel(n: TosecName): string {
  const flags = n.flags.map(f => `[${f.code}${f.n ?? ''}${f.note ? ` ${f.note}` : ''}]`);
  const info = n.moreInfo.filter(i => !hardwareTag(i)).map(i => `[${i}]`);
  return [...flags, ...info].join('');
}

/**
 * Group a TOSEC set into library titles. Files whose names do not parse or
 * that carry no cartridge header (the system ROM, BIOS hacks, TOSEC's
 * unidentified "ZZZ-UNK" files) are skipped and reported.
 */
export function buildVectrexTitles(sources: readonly VectrexSourceFile[]): VectrexBuild {
  const skipped: VectrexBuild['skipped'] = [];
  interface Dump { name: TosecName; crc: string; size: number; link: string; rank: number; fileName: string }
  const groups = new Map<string, { category: string; dumps: Dump[] }>();

  for (const src of sources) {
    const name = parseTosecName(src.fileName);
    if (!name) { skipped.push({ fileName: src.fileName, reason: 'not a TOSEC name' }); continue; }
    if (!isCartridge(src.data)) { skipped.push({ fileName: src.fileName, reason: 'no "g GCE" cartridge header' }); continue; }
    const key = [name.title, name.date, name.publishers.join(' - '), name.demo ?? '', name.devStatus ?? '', name.other.join('|')].join('\u0000');
    const group = groups.get(key) ?? { category: src.category, dumps: [] };
    group.dumps.push({
      name, crc: crc32Hex(src.data), size: src.data.length, link: src.link,
      rank: dumpRank(name), fileName: src.fileName,
    });
    groups.set(key, group);
  }

  const titles: Omit<VectrexTitle, 'id'>[] = [];
  for (const { category, dumps } of groups.values()) {
    dumps.sort((a, b) => a.rank - b.rank || a.fileName.localeCompare(b.fileName));
    const good = dumps.filter(d => !hasDumpFlag(d.name, 'b'));
    for (const d of dumps) {
      if (good.length && hasDumpFlag(d.name, 'b')) skipped.push({ fileName: d.fileName, reason: 'bad dump with a good sibling' });
    }
    const kept = good.length ? good : dumps;
    const seen = new Set<string>();
    const files: VectrexFile[] = [];
    const tags = new Set<string>();
    for (const d of kept) {
      for (const info of d.name.moreInfo) { const tag = hardwareTag(info); if (tag) tags.add(tag); }
      if (seen.has(d.crc)) { skipped.push({ fileName: d.fileName, reason: 'same image as a sibling' }); continue; }
      seen.add(d.crc);
      const label = bracketLabel(d.name);
      files.push({
        ...(label ? { label } : {}),
        ...(good.length ? {} : { bad: true as const }),
        size: d.size,
        crc32: d.crc,
        links: [d.link],
      });
    }
    const first = kept[0].name;
    titles.push({
      // TOSEC files a named-but-unverified image as "ZZZ-UNK-<title>".
      title: first.title.replace(/^ZZZ-UNK-/, ''),
      ...(first.year !== null ? { year: first.year } : {}),
      publishers: [...first.publishers],
      category,
      ...(first.copyright ? { copyright: first.copyright } : {}),
      ...(first.devStatus ? { status: first.devStatus } : {}),
      ...(first.demo ? { demo: true as const } : {}),
      ...(tags.size ? { hardware: [...tags].sort() } : {}),
      files,
    });
  }

  titles.sort((a, b) => a.title.localeCompare(b.title) || (a.year ?? 0) - (b.year ?? 0));
  const ids = vectrexTitleIds(titles);
  return { titles: titles.map((title, i) => ({ id: ids[i], ...title })), skipped };
}

// ── Browsing ──────────────────────────────────────────────────────────────

/** Who released a title: GCE/Milton Bradley and the other 1980s publishers,
 *  or the homebrew scene (TOSEC marks those public domain or freeware). */
export type VectrexOrigin = 'commercial' | 'homebrew';

export function vectrexOrigin(game: VectrexTitle): VectrexOrigin {
  return game.copyright === 'PD' || game.copyright === 'FW' ? 'homebrew' : 'commercial';
}

/** The browser's filter menu. An empty set leaves that facet unfiltered;
 *  several values in one facet widen it (any of them). */
export interface VectrexFilters {
  /** Library categories ("Games", "Demos - Music", …). */
  readonly categories: ReadonlySet<string>;
  readonly origins: ReadonlySet<VectrexOrigin>;
  /** `prototype` (TOSEC proto/beta/preview) or `release`. */
  readonly status: ReadonlySet<'release' | 'prototype'>;
  /** Accessory tags (`lightpen`, `spinner`, `3d-imager`); `controller` means
   *  a title that needs none. */
  readonly hardware: ReadonlySet<string>;
}

export const NO_VECTREX_FILTERS: VectrexFilters = {
  categories: new Set(), origins: new Set(), status: new Set(), hardware: new Set(),
};

/** Search text as `parseLibraryQuery` leaves it: a title substring, title
 *  substrings to exclude, a year range and a publisher substring. */
export interface VectrexQuery {
  readonly text: string;
  readonly negTerms: readonly string[];
  readonly yearMin: number | null;
  readonly yearMax: number | null;
  readonly publisher: string;
}

export function matchesVectrexGame(game: VectrexTitle, query: VectrexQuery, filters: VectrexFilters): boolean {
  if (query.text && !nameMatches(game.title, query.text)) return false;
  if (query.negTerms.some(term => nameMatches(game.title, term))) return false;
  if (query.publisher && !game.publishers.some(p => nameMatches(p, query.publisher))) return false;
  // A year bound leaves out titles TOSEC could not date.
  if (query.yearMin !== null && (game.year === undefined || game.year < query.yearMin)) return false;
  if (query.yearMax !== null && (game.year === undefined || game.year > query.yearMax)) return false;
  if (filters.categories.size && !filters.categories.has(game.category)) return false;
  if (filters.origins.size && !filters.origins.has(vectrexOrigin(game))) return false;
  if (filters.status.size && !filters.status.has(game.status ? 'prototype' : 'release')) return false;
  if (filters.hardware.size) {
    const tags = game.hardware ?? ['controller'];
    if (!tags.some(tag => filters.hardware.has(tag))) return false;
  }
  return true;
}

/** A TOSEC-style file name for a dump, so the status line names the title
 *  rather than its CRC: "Armor Attack (1982)(GCE)[h].bin". */
export function vectrexCartFileName(game: VectrexTitle, file: VectrexFile): string {
  const publisher = game.publishers.join(' - ') || '-';
  const name = `${game.title} (${game.year ?? '19xx'})(${publisher})${file.label ?? ''}`;
  return `${name.replace(/[\\/:*?"<>|]/g, '-')}.bin`;
}

/** A dump's TOSEC brackets in words: "[h Fred Taft][a2]" → "hack (Fred Taft),
 *  alternate". Brackets that are not dump flags ("[64k]") stay as written. */
export function describeVectrexDump(file: VectrexFile): string {
  if (!file.label) return file.bad ? 'Bad dump' : 'Clean dump';
  return describeDumpFlags(file.label);
}
