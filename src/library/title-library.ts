/**
 * The document of a library whose titles come from 8bitdb with one image to a
 * file, and the builder that makes it. The Einstein, the ColecoVision, the PCW, the
 * Videopac, the Atom, the Osborne, the Lynx and the Jupiter Ace use it.
 */

import { shortenLink, type CatalogueTitle, type SkippedFile } from './catalogue.ts';
import { crc32Hex, type LibraryDocument, type LibraryFile, type LibrarySources } from './library-source.ts';
import type { SearchableTitle } from './title-match.ts';

export interface TitleFile extends LibraryFile {
  /** The image's own file name. */
  name: string;
  /** What tells it from the title's others: "Two players", "Prototype". */
  label?: string;
  /** Machine models it runs on. */
  models: string[];
  /** What to type at the system's prompt, when it does not start by itself. */
  start?: string;
  /** A second side or disc: it goes in the drive when the program asks for it,
   *  and nothing starts. */
  swap?: true;
  /** The rest of the program, in order, where each part is a download. */
  parts?: LibraryFile[];
  /** The keys, or anything else to know before playing. */
  note?: string;
}

export interface LibraryTitle<F extends TitleFile = TitleFile> extends SearchableTitle {
  tags?: string[];
  files: F[];
}

export interface TitleLibraryDocument<F extends TitleFile = TitleFile> extends LibraryDocument {
  titles: LibraryTitle<F>[];
}

/** One tape of several, for a format that is a run of blocks with no header.
 *  `gap` zero bytes go between them, where the format skips zeros: they finish
 *  a part whose last bytes are missing, which would otherwise eat into the
 *  next. A single tape, or disk, comes back as it is. */
export function joinTapes(tapes: readonly Uint8Array[], gap = 0): Uint8Array {
  const out = new Uint8Array(tapes.reduce((size, tape) => size + tape.length + gap, -gap));
  let at = 0;
  for (const tape of tapes) { out.set(tape, at); at += tape.length + gap; }
  return out;
}

/**
 * Turn catalogue records into library titles. Only files of `format`, or of one
 * of them, marked verified are taken. `images` holds the image behind each address, and
 * `mirrors` other addresses known to serve an image, by checksum: they become
 * fallback links.
 */
export function buildTitleLibrary(
  format: string | readonly string[],
  records: readonly CatalogueTitle[],
  sources: LibrarySources,
  images: ReadonlyMap<string, Uint8Array>,
  mirrors: ReadonlyMap<string, readonly string[]> = new Map(),
): { titles: LibraryTitle[]; skipped: SkippedFile[] } {
  const skipped: SkippedFile[] = [];
  const formats = [format].flat();
  const entry = (url: string, image: Uint8Array): LibraryFile => {
    const crc32 = crc32Hex(image);
    return {
      size: image.length,
      crc32,
      links: [...new Set([url, ...(mirrors.get(crc32) ?? [])].map(link => shortenLink(link, sources)))],
    };
  };
  const titles = records.flatMap((record): LibraryTitle[] => {
    const files = record.files.flatMap((file): TitleFile[] => {
      const image = images.get(file.url);
      const parts = (file.parts ?? []).map(part => ({ url: part.url, image: images.get(part.url) }));
      const reason = !formats.includes(file.format) ? `${file.format} is not ${formats.join(' or ')}`
        : !file.verified ? 'not verified'
        : !file.models?.length ? 'no models'
        : !image || parts.some(part => !part.image) ? 'could not be downloaded' : '';
      if (reason || !image) {
        skipped.push({ id: record.id, url: file.url, reason });
        return [];
      }
      return [{
        name: file.filename ?? record.title,
        ...(file.label ? { label: file.label } : {}),
        models: [...file.models!],
        ...(file.start ? { start: file.start } : {}),
        ...(file.boot === 'swap' ? { swap: true as const } : {}),
        ...(file.notes ? { note: file.notes } : {}),
        ...entry(file.url, image),
        ...(parts.length ? { parts: parts.map(part => entry(part.url, part.image!)) } : {}),
      }];
    });
    if (files.length === 0) return [];
    return [{
      id: record.id,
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
