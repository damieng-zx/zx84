/**
 * The TI-99/4A software library. zx84 hosts only the catalogue, a list of names
 * built from TOSEC's TI-99/4A set by `tools/build-ti99-catalog.ts`. The software
 * comes from the copy of that set on archive.org, one title at a time.
 *
 * In the set each chip of a cartridge, and each disk, is a zip of its own, so a
 * version of a title is a list of zips in order.
 */

import { fetchPublishedCatalog } from './published-catalog.ts';
import { describeDumpFlags, dumpRank, hasDumpFlag, parseTosecName, type TosecName } from './tosec-name.ts';

const SET = 'Texas_Instruments_TI-99_4a_TOSEC_2012_04_23';
const FOLDER = 'Texas Instruments TI-99 4A [TOSEC]';

export type Ti99Media = 'cartridge' | 'disk';
const FOLDERS: Readonly<Record<Ti99Media, string>> = { cartridge: 'Command Modules', disk: 'Various' };

// ── Catalogue format (compact, as shipped) ─────────────────────────────────

/** One version of a title. */
export interface RawTi99Version {
  /** Its zips in the set, in order, without folder or extension. */
  n: string[];
  /** The square brackets that tell it from the others ("[a]"); none for the clean dump. */
  l?: string;
  /** 1 when it is a bad dump and there is no good one. */
  b?: 1;
}

export interface RawTi99Title {
  t: string;
  y?: number;
  /** Indices into `publishers`. */
  p?: number[];
  /** 1 for a disk. */
  d?: 1;
  /** Copyright status when not commercial ("PD"). */
  s?: string;
  /** Versions, best first. */
  v: RawTi99Version[];
}

export interface RawTi99Catalog {
  publishers: string[];
  games: RawTi99Title[];
}

// ── Building (tools/build-ti99-catalog.ts) ─────────────────────────────────

/** One zip of the set. */
export interface Ti99SourceFile {
  media: Ti99Media;
  /** Its name, without folder or extension. */
  name: string;
}

export interface Ti99Refusal { readonly name: string; readonly reason: string }

const PART = /^(?:Part|File|Disk|Side) (\d+) of (\d+)$/i;

/** The cartridges disks are marked as needing, by Texas Instruments' numbers. */
const NEEDS: Readonly<Record<string, string>> = {
  'PHM 3026': 'Extended BASIC', 'PHM 3041': 'Adventure', 'PHM 3055': 'Editor/Assembler',
};

/** Order numbers and part marks tell nobody one version from another. */
const isOrderNumber = (info: string): boolean => /^PH[A-Z] ?\d+/i.test(info);

function versionLabel(name: TosecName): string {
  return [
    ...name.flags.map((f) => `[${f.code}${f.n ?? ''}${f.note ? ` ${f.note}` : ''}]`),
    ...name.moreInfo.filter((info) => !isOrderNumber(info)).map((info) => `[${info}]`),
    ...name.other.filter((info) => !PART.test(info)).map((info) => `[${info}]`),
  ].join('');
}

/**
 * Group the set into titles. `refuse` says why zx84 cannot load a version, given
 * its zips in order, or returns null.
 */
export function buildTi99Catalog(
  sources: readonly Ti99SourceFile[],
  refuse: (media: Ti99Media, names: readonly string[]) => string | null,
): { catalog: RawTi99Catalog; skipped: Ti99Refusal[] } {
  const skipped: Ti99Refusal[] = [];
  interface Version { first: TosecName; label: string; parts: Map<number, string>; of: number }
  const titles = new Map<string, { media: Ti99Media; versions: Map<string, Version> }>();

  for (const { media, name } of sources) {
    const parsed = parseTosecName(`${name}.zip`);
    if (!parsed) { skipped.push({ name, reason: 'not a TOSEC name' }); continue; }
    const key = [media, parsed.title, parsed.date, parsed.publishers.join(' - ')].join('\0');
    const title = titles.get(key) ?? { media, versions: new Map<string, Version>() };
    titles.set(key, title);
    const part = parsed.other.map((info) => PART.exec(info)).find((m) => m !== null);
    const label = versionLabel(parsed);
    const version = title.versions.get(label) ?? { first: parsed, label, parts: new Map<number, string>(), of: part ? Number(part[2]) : 1 };
    title.versions.set(label, version);
    version.parts.set(part ? Number(part[1]) : 1, name);
  }

  const publishers: string[] = [];
  const publisherIndex = (name: string): number => {
    const at = publishers.indexOf(name);
    return at >= 0 ? at : publishers.push(name) - 1;
  };
  const games: RawTi99Title[] = [];
  for (const { media, versions } of titles.values()) {
    const usable = [...versions.values()].filter((version) => {
      const names = [...version.parts].sort(([a], [b]) => a - b).map(([, name]) => name);
      const reason = version.parts.size < version.of && media === 'cartridge'
        ? 'part of the cartridge is missing from the set' : refuse(media, names);
      if (reason) skipped.push({ name: names[0], reason });
      return !reason;
    });
    const good = usable.filter((version) => !hasDumpFlag(version.first, 'b'));
    for (const version of usable) {
      if (good.length && !good.includes(version)) skipped.push({ name: [...version.parts.values()][0], reason: 'bad dump with a good one beside it' });
    }
    const kept = (good.length ? good : usable).sort((a, b) => dumpRank(a.first) - dumpRank(b.first) || a.label.localeCompare(b.label));
    if (!kept.length) continue;
    const { first } = kept[0];
    games.push({
      t: first.title,
      ...(first.year !== null ? { y: first.year } : {}),
      ...(first.publishers.length ? { p: first.publishers.map(publisherIndex) } : {}),
      ...(media === 'disk' ? { d: 1 as const } : {}),
      ...(first.copyright ? { s: first.copyright } : {}),
      v: kept.map((version) => ({
        n: [...version.parts].sort(([a], [b]) => a - b).map(([, name]) => name),
        ...(version.label ? { l: version.label } : {}),
        ...(good.length ? {} : { b: 1 as const }),
      })),
    });
  }
  games.sort((a, b) => a.t.localeCompare(b.t) || (a.y ?? 0) - (b.y ?? 0));
  return { catalog: { publishers, games }, skipped };
}

// ── Reading (the library browser) ──────────────────────────────────────────

export interface Ti99Title {
  readonly title: string;
  readonly year: number | null;
  readonly publishers: readonly string[];
  readonly media: Ti99Media;
  readonly freeSoftware: boolean;
  readonly versions: readonly Ti99Item[];
}

const CLEAN = 'Clean dump';

const describe = (label: string): string => describeDumpFlags(label)
  .replace(/req(?:\.|uires) (PHM \d+)/g, (_, number: string) => `needs ${NEEDS[number] ?? number}`);

/** What a click loads: a whole cartridge, or one disk of a set. */
export interface Ti99Item {
  /** Its zips, in order. */
  readonly names: readonly string[];
  /** What tells it from the title's others, in words. */
  readonly label: string;
  readonly bad: boolean;
}

export function ti99Items(entry: Ti99Title): Ti99Item[] {
  if (entry.media === 'cartridge') return [...entry.versions];
  return entry.versions.flatMap(({ names, label, bad }) => names.map((name) => {
    const disk = /\((?:Part|File|Disk|Side) \d+ of \d+\)/i.exec(name)?.[0].slice(1, -1);
    return { names: [name], bad, label: !disk ? label : label === CLEAN ? disk : `${disk}, ${label}` };
  }));
}

export function resolveTi99Titles(catalog: RawTi99Catalog): Ti99Title[] {
  return catalog.games.map((raw) => ({
    title: raw.t,
    year: raw.y ?? null,
    publishers: (raw.p ?? []).map((i) => catalog.publishers[i] ?? '').filter(Boolean),
    media: raw.d ? 'disk' : 'cartridge',
    freeSoftware: raw.s !== undefined,
    versions: raw.v.map((v) => ({
      names: v.n, bad: v.b === 1, label: v.l ? describe(v.l) : v.b ? 'Bad dump' : CLEAN,
    })),
  }));
}

export interface Ti99Filters {
  /** Empty for either. */
  readonly media: ReadonlySet<Ti99Media>;
  readonly origins: ReadonlySet<'commercial' | 'free'>;
}

/** The parts of a parsed search (`parseLibraryQuery`) this library answers. */
export interface Ti99Query {
  readonly text: string;
  readonly negTerms: readonly string[];
  readonly yearMin: number | null;
  readonly yearMax: number | null;
  readonly publisher: string;
}

export function matchesTi99Title(entry: Ti99Title, query: Ti99Query, filters: Ti99Filters): boolean {
  const title = entry.title.toLowerCase();
  if (query.text && !title.includes(query.text)) return false;
  if (query.negTerms.some((term) => title.includes(term))) return false;
  if (query.publisher && !entry.publishers.some((p) => p.toLowerCase().includes(query.publisher))) return false;
  if (query.yearMin !== null && (entry.year === null || entry.year < query.yearMin)) return false;
  if (query.yearMax !== null && (entry.year === null || entry.year > query.yearMax)) return false;
  if (filters.media.size && !filters.media.has(entry.media)) return false;
  return !filters.origins.size || filters.origins.has(entry.freeSoftware ? 'free' : 'commercial');
}

/** One zip of the set, which archive.org takes out of the large one. */
export function ti99FileUrl(media: Ti99Media, name: string): string {
  return `https://archive.org/download/${SET}/${SET}.zip/${encodeURIComponent(`${FOLDER}/${FOLDERS[media]}/${name}.zip`)}`;
}

/** The catalogue, from the IndexedDB cache when its version is current. */
export const fetchTi99Catalog = (): Promise<RawTi99Catalog> => fetchPublishedCatalog('ti99');
