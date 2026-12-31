/**
 * The Tatung Einstein software library, `library/einstein.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each disk, the models it was seen running on and what
 * starts it. `buildEinsteinLibrary` turns that into this document
 * (`tools/build-einstein-library.ts`); the rest is what the browser uses.
 */

import { shortenLink, type CatalogueTitle, type SkippedFile } from './catalogue.ts';
import { crc32Hex, type LibraryDocument, type LibraryFile, type LibrarySources } from './library-source.ts';
import type { SearchableTitle } from './title-match.ts';

// ── The document ───────────────────────────────────────────────────────────

export interface EinsteinFile extends LibraryFile {
  /** The image's own file name. */
  name: string;
  /** What tells it from the title's others: "Two players", "Cursor keys". */
  label?: string;
  /** Machine models it runs on. */
  models: string[];
  /** What to type at the DOS prompt, for a disk that does not start by itself. */
  start?: string;
  /** The keys, or anything else to know before playing. */
  note?: string;
}

export interface EinsteinTitle extends SearchableTitle {
  tags?: string[];
  files: EinsteinFile[];
}

export interface EinsteinLibrary extends LibraryDocument {
  titles: EinsteinTitle[];
}

/** Image types to look for inside a downloaded zip. */
export const EINSTEIN_IMAGE_EXTENSIONS = ['.dsk', '.hfe', '.scp'];

// ── Building (tools/build-einstein-library.ts) ─────────────────────────────

/**
 * Turn catalogue records into library titles. Only disks marked verified are
 * taken. `images` holds the image behind each address, and `mirrors` other
 * addresses known to serve an image, by checksum: they become fallback links.
 */
export function buildEinsteinLibrary(
  records: readonly CatalogueTitle[],
  sources: LibrarySources,
  images: ReadonlyMap<string, Uint8Array>,
  mirrors: ReadonlyMap<string, readonly string[]> = new Map(),
): { titles: EinsteinTitle[]; skipped: SkippedFile[] } {
  const skipped: SkippedFile[] = [];
  const titles = records.flatMap((record): EinsteinTitle[] => {
    const files = record.files.flatMap((file): EinsteinFile[] => {
      const image = images.get(file.url);
      const reason = file.format !== 'einstein-disk' ? `${file.format} is not an Einstein disk`
        : !file.verified ? 'not verified'
        : !file.models?.length ? 'no models'
        : !image ? 'could not be downloaded' : '';
      if (reason || !image) {
        skipped.push({ id: record.id, url: file.url, reason });
        return [];
      }
      const crc32 = crc32Hex(image);
      return [{
        name: file.filename ?? `${record.title}.dsk`,
        ...(file.label ? { label: file.label } : {}),
        models: [...file.models!],
        ...(file.start ? { start: file.start } : {}),
        ...(file.notes ? { note: file.notes } : {}),
        size: image.length,
        crc32,
        links: [...new Set([file.url, ...(mirrors.get(crc32) ?? [])].map(url => shortenLink(url, sources)))],
      }];
    });
    if (files.length === 0) return [];
    return [{
      title: record.title,
      ...(record.aliases?.length ? { aliases: record.aliases } : {}),
      ...(record.year ? { year: record.year } : {}),
      ...(record.publisher ? { publisher: record.publisher } : {}),
      ...(record.developer && record.developer !== record.publisher ? { developer: record.developer } : {}),
      genre: record.genre,
      ...(record.tags?.length ? { tags: record.tags } : {}),
      files,
    }];
  });
  titles.sort((a, b) => a.title.localeCompare(b.title) || (a.year ?? 0) - (b.year ?? 0));
  return { titles, skipped };
}
