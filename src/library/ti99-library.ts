/**
 * The TI-99/4A software library, `library/ti99.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated in the 8bitdb catalogue. `buildTi99Library` turns them
 * into this document (`tools/build-ti99-library.ts`); the rest is what the
 * browser uses.
 */

import { nameMatches } from './name-match.ts';
import { shortenLink, type CatalogueFile, type CatalogueTitle, type SkippedFile } from './catalogue.ts';
import type { LibraryQuery } from './catalog.ts';
import { crc32Hex, type LibraryFile, type LibrarySources } from './library-source.ts';

// ── The document ───────────────────────────────────────────────────────────

export type Ti99Media = 'cartridge' | 'disk';

/** One dump: a disk, or a chip of a cartridge. */
export interface Ti99Dump extends LibraryFile {
  /** The dump's own file name, which says what kind of chip it is. */
  name: string;
}

/** What a click loads: a whole cartridge, or one disk. */
export interface Ti99File {
  media: Ti99Media;
  /** What tells it from the title's others: "Alternate", "Disk 1 of 2". */
  label?: string;
  /** Set when it was seen running. The others load, but were not run or have
   *  a fault, which `note` gives when it is known. */
  tested?: true;
  note?: string;
  /** A cartridge's chips in order, or the one disk. */
  dumps: Ti99Dump[];
}

export interface Ti99Title {
  title: string;
  year?: number;
  publisher?: string;
  /** An 8bitdb genre: "Arcade Game: Platform", "Utility", … */
  genre: string;
  tags?: string[];
  files: Ti99File[];
}

export interface Ti99Library {
  sources: LibrarySources;
  titles: Ti99Title[];
}

/** Image types to look for inside a downloaded zip. */
export const TI99_IMAGE_EXTENSIONS = ['.c', '.d', '.g', '.bin', '.dsk'];

// ── Building (tools/build-ti99-library.ts) ─────────────────────────────────

const MEDIA: Readonly<Record<string, Ti99Media | undefined>> = { 'ti99-cartridge': 'cartridge', 'ti99-disk': 'disk' };

/** A file inside a download. */
export interface DownloadedFile { readonly name: string; readonly data: Uint8Array }

/** Turn catalogue records into library titles. `downloads` holds the files in
 *  each address's zip. */
export function buildTi99Library(
  records: readonly CatalogueTitle[],
  sources: LibrarySources,
  downloads: ReadonlyMap<string, readonly DownloadedFile[]>,
): { titles: Ti99Title[]; skipped: SkippedFile[] } {
  const skipped: SkippedFile[] = [];

  /** Its dumps, or why it has to be left out. */
  function dumpsOf(file: CatalogueFile): Ti99Dump[] | string {
    const dumps: Ti99Dump[] = [];
    for (const { url, filename } of [file, ...(file.parts ?? [])]) {
      const files = downloads.get(url);
      if (!files) return 'could not be downloaded';
      const found = files.find(f => f.name === filename);
      if (!filename || !found) return `"${filename ?? ''}" is not in the download`;
      dumps.push({ name: filename, size: found.data.length, crc32: crc32Hex(found.data), links: [shortenLink(url, sources)] });
    }
    return dumps;
  }

  const titles = records.flatMap((record): Ti99Title[] => {
    const files = record.files.flatMap((file): Ti99File[] => {
      const media = MEDIA[file.format];
      const dumps = media ? dumpsOf(file) : `${file.format} is not a TI-99/4A format`;
      if (!media || typeof dumps === 'string') {
        skipped.push({ id: record.id, url: file.url, reason: String(dumps) });
        return [];
      }
      return [{
        media,
        ...(file.label ? { label: file.label } : {}),
        ...(file.verified ? { tested: true as const } : {}),
        ...(file.notes ? { note: file.notes } : {}),
        dumps,
      }];
    });
    if (files.length === 0) return [];
    return [{
      title: record.title,
      ...(record.year ? { year: record.year } : {}),
      ...(record.publisher ? { publisher: record.publisher } : {}),
      genre: record.genre,
      ...(record.tags?.length ? { tags: record.tags } : {}),
      files,
    }];
  });
  titles.sort((a, b) => a.title.localeCompare(b.title) || (a.year ?? 0) - (b.year ?? 0));
  return { titles, skipped };
}

// ── Browsing ──────────────────────────────────────────────────────────────

export type Ti99Origin = 'commercial' | 'free';

export const ti99Origin = (title: Ti99Title): Ti99Origin =>
  (title.tags?.some(tag => tag === 'public-domain' || tag === 'shareware') ? 'free' : 'commercial');

/** An empty set lets everything through. */
export interface Ti99Filters {
  readonly media: ReadonlySet<Ti99Media>;
  readonly origins: ReadonlySet<Ti99Origin>;
  readonly genres: ReadonlySet<string>;
}

export function matchesTi99Title(title: Ti99Title, query: LibraryQuery, filters: Ti99Filters): boolean {
  if (query.text && !nameMatches(title.title, query.text)) return false;
  if (query.negTerms.some(term => nameMatches(title.title, term))) return false;
  if (query.publisher && !nameMatches(title.publisher, query.publisher)) return false;
  // A year bound leaves out titles with no known date.
  if (query.yearMin !== null && (title.year === undefined || title.year < query.yearMin)) return false;
  if (query.yearMax !== null && (title.year === undefined || title.year > query.yearMax)) return false;
  if (filters.media.size && !title.files.some(file => filters.media.has(file.media))) return false;
  if (filters.origins.size && !filters.origins.has(ti99Origin(title))) return false;
  return filters.genres.size === 0 || filters.genres.has(title.genre);
}
