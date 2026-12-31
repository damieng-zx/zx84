/**
 * The Memotech MTX software library, `library/memotech.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each cassette and the models it was seen running on.
 * `buildMemotechLibrary` turns that into this document
 * (`tools/build-memotech-library.ts`); the rest is what the browser uses.
 */

import { nameMatches } from './name-match.ts';
import { shortenLink, type CatalogueTitle, type SkippedFile } from './catalogue.ts';
import { crc32Hex, type LibraryDocument, type LibraryFile, type LibrarySources } from './library-source.ts';
import type { LibraryQuery } from './catalog.ts';

// ── The document ───────────────────────────────────────────────────────────

export interface MemotechFile extends LibraryFile {
  /** The image's own file name. */
  name: string;
  /** Machine models it runs on. */
  models: string[];
}

export interface MemotechTitle {
  title: string;
  aliases?: string[];
  year?: number;
  publisher?: string;
  developer?: string;
  /** An 8bitdb genre: "Arcade Game: Platform", "Utility", … */
  genre: string;
  tags?: string[];
  /** Cassettes, best first. */
  files: MemotechFile[];
}

export interface MemotechLibrary extends LibraryDocument {
  titles: MemotechTitle[];
}

/** Image types to look for inside a downloaded zip. */
export const MEMOTECH_IMAGE_EXTENSIONS = ['.mtx'];

// ── Building (tools/build-memotech-library.ts) ─────────────────────────────

export interface MemotechBuild {
  titles: MemotechTitle[];
  /** Files left out, with the reason. */
  skipped: SkippedFile[];
}

/** An `.mtx` starts with the ROM's program header: FF, a 15-character name and
 *  the stack limit. The archives hold many dumps without it, which cannot load. */
function isCassette(data: Uint8Array): boolean {
  return data.length > 18 && data[0] === 0xFF && data.subarray(1, 16).every(c => c >= 0x20 && c < 0x7F);
}

/**
 * Turn catalogue records into library titles. Only cassettes marked verified
 * are taken. `images` holds the image behind each address, and `mirrors` other
 * addresses known to serve an image, by checksum: they become fallback links.
 */
export function buildMemotechLibrary(
  records: readonly CatalogueTitle[],
  sources: LibrarySources,
  images: ReadonlyMap<string, Uint8Array>,
  mirrors: ReadonlyMap<string, readonly string[]> = new Map(),
): MemotechBuild {
  const skipped: MemotechBuild['skipped'] = [];
  const titles: MemotechTitle[] = [];
  for (const record of records) {
    const files: MemotechFile[] = [];
    for (const file of record.files) {
      const skip = (reason: string) => skipped.push({ id: record.id, url: file.url, reason });
      if (file.format !== 'mtx-tape') { skip(`${file.format} is not a cassette`); continue; }
      if (!file.verified) { skip('not verified'); continue; }
      if (!file.models?.length) { skip('no models'); continue; }
      const image = images.get(file.url);
      if (!image) { skip('could not be downloaded'); continue; }
      if (!isCassette(image)) { skip('no MTX program header'); continue; }
      const crc = crc32Hex(image);
      if (files.some(f => f.crc32 === crc)) { skip('same image as a sibling'); continue; }
      const links = new Set([file.url, ...(mirrors.get(crc) ?? [])].map(url => shortenLink(url, sources)));
      files.push({
        name: file.filename ?? `${record.title}.mtx`,
        models: [...file.models],
        size: image.length,
        crc32: crc,
        links: [...links],
      });
    }
    if (files.length === 0) continue;
    titles.push({
      title: record.title,
      ...(record.aliases?.length ? { aliases: record.aliases } : {}),
      ...(record.year ? { year: record.year } : {}),
      ...(record.publisher ? { publisher: record.publisher } : {}),
      ...(record.developer && record.developer !== record.publisher ? { developer: record.developer } : {}),
      genre: record.genre,
      ...(record.tags?.length ? { tags: record.tags } : {}),
      files,
    });
  }
  titles.sort((a, b) => a.title.localeCompare(b.title) || (a.year ?? 0) - (b.year ?? 0));
  return { titles, skipped };
}

// ── Browsing ──────────────────────────────────────────────────────────────

export function matchesMemotechTitle(
  title: MemotechTitle, query: LibraryQuery, genres: ReadonlySet<string>,
): boolean {
  const names = [title.title, ...(title.aliases ?? [])];
  if (query.text && !names.some(name => nameMatches(name, query.text))) return false;
  if (query.negTerms.some(term => names.some(name => nameMatches(name, term)))) return false;
  if (query.publisher && ![title.publisher, title.developer].some(p => nameMatches(p, query.publisher))) return false;
  // A year bound leaves out titles with no known date.
  if (query.yearMin !== null && (title.year === undefined || title.year < query.yearMin)) return false;
  if (query.yearMax !== null && (title.year === undefined || title.year > query.yearMax)) return false;
  return genres.size === 0 || genres.has(title.genre);
}

/** The model to run a cassette on: the current one when it will do, else the
 *  first it is known to run on. */
export function modelForFile(file: MemotechFile, current: string): string {
  return file.models.includes(current) ? current : file.models[0];
}
