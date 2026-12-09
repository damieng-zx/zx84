/**
 * The Vectrex software library: a catalogue built from the TOSEC GCE Vectrex
 * set, with every cartridge image hosted on zx84's own R2 bucket.
 *
 * There is no ZXDB for the Vectrex, so the catalogue is derived from TOSEC
 * file names (`tosec-name.ts`): one entry per title/date/publisher, each with
 * its dumps ordered best first. Images are stored content-addressed, as
 * `library/vectrex/<crc32>.bin`, so the names never need URL escaping and a
 * dump that appears under two names is stored once.
 *
 * `buildVectrexCatalog` is the pure half the builder (`tools/build-vectrex-
 * catalog.ts`) runs; `fetchVectrexCatalog` and `resolveVectrexGame` are what the
 * library browser uses.
 */

import { dbLoad, dbSave, getSaved, setSaved } from '@/store/persistence.ts';
import { gunzip } from '@/utils/compress.ts';
import { crc32 } from '@/utils/crc32.ts';
import { hasDumpFlag, parseTosecName, type TosecName } from './tosec-name.ts';

// ── Catalogue format (compact, as shipped) ─────────────────────────────────

/** One dump of a title. */
export interface RawVectrexFile {
  /** CRC32 of the image, 8 lower-case hex digits: also its file name on R2. */
  h: string;
  /** Size in bytes. */
  z: number;
  /** The TOSEC square-bracket text that tells it from its siblings
   *  ("[a]", "[h RLB][o]"); absent for the clean dump. */
  l?: string;
  /** 1 when TOSEC marks it a bad dump and no good dump of the title exists. */
  b?: 1;
}

export interface RawVectrexGame {
  /** Title (version included). */
  t: string;
  /** Year, when TOSEC pins one down. */
  y?: number;
  /** Indices into `publishers`. */
  p?: number[];
  /** Index into `categories`. */
  c: number;
  /** Copyright status when not commercial ("PD"). */
  s?: string;
  /** Development status ("proto", "beta", "preview"). */
  v?: string;
  /** 1 for a demo release. */
  d?: 1;
  /** Hardware the title needs or supports, from TOSEC's "more info"
   *  (`lightpen`, `spinner`, `3d-imager`). */
  n?: string[];
  /** Dumps, best first. */
  f: RawVectrexFile[];
}

export interface RawVectrexCatalog {
  categories: string[];
  publishers: string[];
  games: RawVectrexGame[];
}

// ── Building (tools/build-vectrex-catalog.ts) ──────────────────────────────

/** One image from the set, as the builder reads it. */
export interface VectrexSourceFile {
  /** The TOSEC category folder, without its "GCE Vectrex - " prefix and
   *  " (TOSEC …)" suffix: "Games", "Demos - Music", … */
  category: string;
  fileName: string;
  data: Uint8Array;
}

export interface VectrexCatalogBuild {
  catalog: RawVectrexCatalog;
  /** Every image the catalogue refers to, by its CRC32 hex name. */
  files: Map<string, Uint8Array>;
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

/** Lower is better: the clean dump first, then verified, alternates, and the
 *  rest, with bad dumps last. */
function dumpRank(n: TosecName): number {
  if (hasDumpFlag(n, 'b')) return 100;
  let rank = 0;
  for (const f of n.flags) {
    switch (f.code) {
      case '!': rank -= 1; break;
      case 'a': rank += 2 + (f.n ?? 1) * 0.01; break;
      case 'o': rank += 5; break;
      case 'f': rank += 6; break;
      case 'h': rank += 10; break;
      case 't': rank += 12; break;
      default: rank += 8; break;
    }
  }
  return rank;
}

/** The square-bracket text of a name, flags then more info. */
function bracketLabel(n: TosecName): string {
  const flags = n.flags.map(f => `[${f.code}${f.n ?? ''}${f.note ? ` ${f.note}` : ''}]`);
  const info = n.moreInfo.filter(i => !hardwareTag(i)).map(i => `[${i}]`);
  return [...flags, ...info].join('');
}

const hex8 = (v: number): string => (v >>> 0).toString(16).padStart(8, '0');

/**
 * Group a TOSEC set into catalogue entries. Files whose names do not parse or
 * that carry no cartridge header (the system ROM, BIOS hacks, TOSEC's
 * unidentified "ZZZ-UNK" files) are skipped and reported.
 */
export function buildVectrexCatalog(sources: readonly VectrexSourceFile[]): VectrexCatalogBuild {
  const skipped: VectrexCatalogBuild['skipped'] = [];
  interface Dump { name: TosecName; crc: string; size: number; data: Uint8Array; rank: number; fileName: string }
  const groups = new Map<string, { category: string; dumps: Dump[] }>();

  for (const src of sources) {
    const name = parseTosecName(src.fileName);
    if (!name) { skipped.push({ fileName: src.fileName, reason: 'not a TOSEC name' }); continue; }
    if (!isCartridge(src.data)) { skipped.push({ fileName: src.fileName, reason: 'no "g GCE" cartridge header' }); continue; }
    const key = [name.title, name.date, name.publishers.join(' - '), name.demo ?? '', name.devStatus ?? '', name.other.join('|')].join('\u0000');
    const group = groups.get(key) ?? { category: src.category, dumps: [] };
    group.dumps.push({
      name, crc: hex8(crc32(src.data)), size: src.data.length, data: src.data,
      rank: dumpRank(name), fileName: src.fileName,
    });
    groups.set(key, group);
  }

  const categories: string[] = [];
  const publishers: string[] = [];
  const intern = (value: string, list: string[]): number => {
    const at = list.indexOf(value);
    if (at >= 0) return at;
    list.push(value);
    return list.length - 1;
  };
  const files = new Map<string, Uint8Array>();
  const games: RawVectrexGame[] = [];

  for (const { category, dumps } of groups.values()) {
    dumps.sort((a, b) => a.rank - b.rank || a.fileName.localeCompare(b.fileName));
    const good = dumps.filter(d => !hasDumpFlag(d.name, 'b'));
    for (const d of dumps) {
      if (good.length && hasDumpFlag(d.name, 'b')) skipped.push({ fileName: d.fileName, reason: 'bad dump with a good sibling' });
    }
    const kept = good.length ? good : dumps;
    const seen = new Set<string>();
    const f: RawVectrexFile[] = [];
    const tags = new Set<string>();
    for (const d of kept) {
      for (const info of d.name.moreInfo) { const tag = hardwareTag(info); if (tag) tags.add(tag); }
      if (seen.has(d.crc)) { skipped.push({ fileName: d.fileName, reason: 'same image as a sibling' }); continue; }
      seen.add(d.crc);
      files.set(d.crc, d.data);
      const file: RawVectrexFile = { h: d.crc, z: d.size };
      const label = bracketLabel(d.name);
      if (label) file.l = label;
      if (!good.length) file.b = 1;
      f.push(file);
    }
    const first = kept[0].name;
    // TOSEC files a named-but-unverified image as "ZZZ-UNK-<title>".
    const game: RawVectrexGame = { t: first.title.replace(/^ZZZ-UNK-/, ''), c: intern(category, categories), f };
    if (first.year !== null) game.y = first.year;
    if (first.publishers.length) game.p = first.publishers.map(p => intern(p, publishers));
    if (first.copyright) game.s = first.copyright;
    if (first.devStatus) game.v = first.devStatus;
    if (first.demo) game.d = 1;
    if (tags.size) game.n = [...tags].sort();
    games.push(game);
  }

  games.sort((a, b) => a.t.localeCompare(b.t) || (a.y ?? 0) - (b.y ?? 0));
  return { catalog: { categories, publishers, games }, files, skipped };
}

// ── Reading (the library browser) ──────────────────────────────────────────

export interface VectrexGameFile {
  /** Library-relative link, as `fileUrls()` takes it: `/vectrex/<crc>.bin`. */
  link: string;
  size: number;
  label: string;
  bad: boolean;
}

export interface VectrexGame {
  title: string;
  year: number | null;
  publishers: string[];
  category: string;
  copyright: string;
  devStatus: string;
  demo: boolean;
  hardware: string[];
  files: VectrexGameFile[];
}

export function vectrexFileLink(crcHex: string): string {
  return `/vectrex/${crcHex}.bin`;
}

export function resolveVectrexGame(raw: RawVectrexGame, catalog: RawVectrexCatalog): VectrexGame {
  return {
    title: raw.t,
    year: raw.y ?? null,
    publishers: (raw.p ?? []).map(i => catalog.publishers[i] ?? '').filter(Boolean),
    category: catalog.categories[raw.c] ?? '',
    copyright: raw.s ?? '',
    devStatus: raw.v ?? '',
    demo: raw.d === 1,
    hardware: raw.n ?? [],
    files: raw.f.map(f => ({ link: vectrexFileLink(f.h), size: f.z, label: f.l ?? '', bad: f.b === 1 })),
  };
}

// ── Browsing ──────────────────────────────────────────────────────────────

/** Who released a title: GCE/Milton Bradley and the other 1980s publishers,
 *  or the homebrew scene (TOSEC marks those public domain or freeware). */
export type VectrexOrigin = 'commercial' | 'homebrew';

export function vectrexOrigin(game: VectrexGame): VectrexOrigin {
  return game.copyright === 'PD' || game.copyright === 'FW' ? 'homebrew' : 'commercial';
}

/** The browser's filter menu. An empty set leaves that facet unfiltered;
 *  several values in one facet widen it (any of them). */
export interface VectrexFilters {
  /** Catalogue categories ("Games", "Demos - Music", …). */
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

export function matchesVectrexGame(game: VectrexGame, query: VectrexQuery, filters: VectrexFilters): boolean {
  const title = game.title.toLowerCase();
  if (query.text && !title.includes(query.text)) return false;
  if (query.negTerms.some(term => title.includes(term))) return false;
  if (query.publisher && !game.publishers.some(p => p.toLowerCase().includes(query.publisher))) return false;
  // A year bound leaves out titles TOSEC could not date.
  if (query.yearMin !== null && (game.year === null || game.year < query.yearMin)) return false;
  if (query.yearMax !== null && (game.year === null || game.year > query.yearMax)) return false;
  if (filters.categories.size && !filters.categories.has(game.category)) return false;
  if (filters.origins.size && !filters.origins.has(vectrexOrigin(game))) return false;
  if (filters.status.size && !filters.status.has(game.devStatus ? 'prototype' : 'release')) return false;
  if (filters.hardware.size) {
    const tags = game.hardware.length ? game.hardware : ['controller'];
    if (!tags.some(tag => filters.hardware.has(tag))) return false;
  }
  return true;
}

/** A TOSEC-style file name for a dump, so the status line names the title
 *  rather than its CRC: "Armor Attack (1982)(GCE)[h].bin". */
export function vectrexCartFileName(game: VectrexGame, file: VectrexGameFile): string {
  const publisher = game.publishers.join(' - ') || '-';
  const name = `${game.title} (${game.year ?? '19xx'})(${publisher})${file.label}`;
  return `${name.replace(/[\\/:*?"<>|]/g, '-')}.bin`;
}

/** TOSEC dump flags, spelt out for the dump picker. */
const DUMP_FLAGS: Record<string, string> = {
  a: 'alternate', b: 'bad dump', f: 'fixed', h: 'hack', o: 'overdump', p: 'pirate', t: 'trained', '!': 'verified',
};

/** A dump's TOSEC brackets in words: "[h Fred Taft][a2]" → "hack (Fred Taft),
 *  alternate". Brackets that are not dump flags ("[64k]") stay as written. */
export function describeVectrexDump(file: VectrexGameFile): string {
  if (!file.label) return file.bad ? 'Bad dump' : 'Clean dump';
  return [...file.label.matchAll(/\[([^\]]*)\]/g)].map(([, body]) => {
    const flag = DUMP_FLAGS[body[0]];
    if (!flag || !/^.\d*(\s|$)/.test(body)) return body;
    const note = body.replace(/^.\d*\s*/, '');
    return note ? `${flag} (${note})` : flag;
  }).join(', ');
}

const BASE = 'https://zx84files.bitsparse.com/library';

/** Where a dump is hosted. Only R2: the ZX file proxy fetches from Spectrum
 *  Computing, which has no Vectrex images. */
export function vectrexFileUrl(file: VectrexGameFile): string {
  return BASE + file.link;
}

export const DEFAULT_VECTREX_CATALOG_URL = `${BASE}/vectrex-catalog.json.gz`;
const VERSION_URL = `${BASE}/vectrex-catalog-version.json`;
const CACHE_KEY = 'vectrex-game-catalog';
const VERSION_KEY = 'vectrex-catalog-version';

async function remoteVersion(): Promise<string> {
  try {
    const response = await fetch(`${VERSION_URL}?_=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return '';
    return String(((await response.json()) as { version?: string }).version ?? '');
  } catch { return ''; }
}

/** The catalogue, from the IndexedDB cache when its version is current. */
export async function fetchVectrexCatalog(): Promise<RawVectrexCatalog> {
  const published = await remoteVersion();
  const savedVersion = getSaved(VERSION_KEY, '');
  let bytes = await dbLoad(CACHE_KEY);
  const cached = !!bytes?.length;
  if (!cached || (published && published !== savedVersion)) {
    try {
      const response = await fetch(published ? `${DEFAULT_VECTREX_CATALOG_URL}?v=${published}` : DEFAULT_VECTREX_CATALOG_URL, { cache: 'reload' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
      await dbSave(CACHE_KEY, bytes).catch(() => {});
      if (published) setSaved(VERSION_KEY, published);
    } catch (error) {
      if (!cached) throw error;
    }
  }
  if (!bytes?.length) throw new Error('No Vectrex catalog data');
  const decoded = bytes[0] === 0x1f && bytes[1] === 0x8b ? await gunzip(bytes) : bytes;
  return JSON.parse(new TextDecoder().decode(decoded)) as RawVectrexCatalog;
}
