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
import { parseTiDisk, tiDiskFiles } from '@/media/floppy/ti-disk.ts';
import { crc32Hex, type LibraryDocument, type LibraryFile, type LibraryShot, type LibrarySources } from './library-source.ts';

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
  /** The cartridge a disk needs, by its id in `machines/ti99/disk-cartridges.ts`,
   *  when that is not Extended BASIC. */
  cartridge?: string;
  /** What to type to that cartridge to start the disk, when it does not start by
   *  itself. */
  start?: string;
  /** A cartridge's chips in order, or the one disk. */
  dumps: Ti99Dump[];
}

export interface Ti99Title {
  /** Its 8bitdb id, which names its pictures. */
  id: string;
  title: string;
  year?: number;
  publisher?: string;
  /** An 8bitdb genre: "Arcade Game: Platform", "Utility", … */
  genre: string;
  tags?: string[];
  /** The pictures there are of it. */
  shots?: LibraryShot[];
  files: Ti99File[];
}

export interface Ti99Library extends LibraryDocument {
  titles: Ti99Title[];
}

/** Image types to look for inside a downloaded zip. */
export const TI99_IMAGE_EXTENSIONS = ['.c', '.d', '.g', '.bin', '.dsk'];

// ── Building (tools/build-ti99-library.ts) ─────────────────────────────────

const MEDIA: Readonly<Record<string, Ti99Media | undefined>> = { 'ti99-cartridge': 'cartridge', 'ti99-disk': 'disk' };

/** A file inside a download. */
export interface DownloadedFile { readonly name: string; readonly data: Uint8Array }

/** How a title's disk was started: which of its files, and what is said of it. */
export interface DiskStart { readonly file: number; readonly cartridge?: string; readonly start?: string }

/** The cartridges the steps in `tools/title-shots/ti99.json` name, by 8bitdb id. */
const CARTRIDGES: Readonly<Record<string, string>> = {
  'ti99-editor-assembler': 'editor-assembler', 'ti99-plato-interpreter': 'plato',
  'ti99-adventure': 'adventure', 'ti99-tunnels-of-doom': 'tunnels-of-doom',
};

/** What each has to be told to start a disk; '' is Extended BASIC. The
 *  Editor/Assembler runs a program file, or loads object code and then asks where
 *  to start. PLATO finds the disk's lessons by itself. */
const STARTS: Readonly<Record<string, RegExp | undefined>> = {
  '': /^(?:RUN "DSK1\.[^"]+"|OLD DSK1\.\S+\nRUN)\n/,
  'editor-assembler': /^(?:5DSK1\.\S+|3DSK1\.\S+\n\n\S+)\n/,
  adventure: /^\nDSK1\.\S+\n/,
  'tunnels-of-doom': /^ 2QUEST\n/,
};

/** What the steps to a disk's picture say about starting it: the cartridge, and
 *  what was typed up to the point where the program itself was running. */
export function diskStart(steps: string, file: number): DiskStart {
  const cartridge = CARTRIDGES[/^cart:(\S+)/.exec(steps)?.[1] ?? ''];
  const keys = steps.replace(/^cart:\S+/, '').split(' ')
    .flatMap(step => /^(?:key|type):(.+)$/.exec(step)?.[1] ?? [])
    .map(key => ({ enter: '\n', space: ' ' }[key] ?? key.replace(/_/g, ' ')))
    .join('');
  // BASIC's OLD and RUN come to the same as its RUN "…".
  const start = STARTS[cartridge ?? '']?.exec(keys)?.[0].replace(/^OLD (\S+)\nRUN\n$/, 'RUN "$1"\n');
  return { file, ...(cartridge ? { cartridge } : {}), ...(start ? { start } : {}) };
}

/** Turn catalogue records into library titles. `downloads` holds the files in
 *  each address's zip. */
export function buildTi99Library(
  records: readonly CatalogueTitle[],
  sources: LibrarySources,
  downloads: ReadonlyMap<string, readonly DownloadedFile[]>,
  shots: ReadonlyMap<string, readonly LibraryShot[]> = new Map(),
  starts: ReadonlyMap<string, DiskStart> = new Map(),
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

  function hasLoad({ name, crc32 }: Ti99Dump): boolean {
    const data = [...downloads.values()].flat().find(f => f.name === name && crc32Hex(f.data) === crc32)!.data;
    const disk = parseTiDisk(data);
    return typeof disk !== 'string' && tiDiskFiles(disk).includes('LOAD');
  }

  const titles = records.flatMap((record): Ti99Title[] => {
    const started = starts.get(record.id);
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
        ...(media === 'disk' && started?.cartridge ? { cartridge: started.cartridge } : {}),
        dumps,
      }];
    });
    if (files.length === 0) return [];
    // All of a title's disks need its cartridge, but only one was started. One with
    // a LOAD program starts by itself, and would take the typing for its own.
    const disk = started && files[started.file];
    if (started?.start && disk?.media === 'disk' && (disk.cartridge || !hasLoad(disk.dumps[0]))) disk.start = started.start;
    const pictures = shots.get(record.id) ?? [];
    return [{
      id: record.id,
      title: record.title,
      ...(record.year ? { year: record.year } : {}),
      ...(record.publisher ? { publisher: record.publisher } : {}),
      genre: record.genre,
      ...(record.tags?.length ? { tags: record.tags } : {}),
      ...(pictures.length ? { shots: [...pictures] } : {}),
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
