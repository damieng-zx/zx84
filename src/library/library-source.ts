/**
 * Software libraries that name their own download locations.
 *
 * A library is one JSON document on R2, beside the ROMs: `library/<name>.json`.
 * It holds the titles, a `sources` table of the places their files are in, and
 * the `provider` that hosts them all.
 * Each file lists where it can be had as `<source>:<path>` links, best first,
 * and the browser fetches it from there: zx84 hosts the document, not the files.
 *
 * A source has to send CORS headers, or the browser refuses the response.
 */

import { dbLoad, dbSave } from '@/store/persistence.ts';
import { unzip } from '@/media/zip.ts';
import { crc32 } from '@/utils/crc32.ts';

const BASE = 'https://zx84files.bitsparse.com/library';

/** The pictures of a title: its loading or intro screen, and the program running. */
export type LibraryShot = 'loading' | 'running';

/** Where a title's picture is, by its 8bitdb id. zx84 takes and hosts these. */
export const libraryShotUrl = (library: string, shot: LibraryShot, id: string): string =>
  `${BASE}/${library}/screenshots/${shot}/${id}.webp`;

/** A site that hosts files. */
export interface LibrarySource {
  /** What it is, for people. */
  name: string;
  /** Prefix of every link into it. A link's path is appended as it stands, so
   *  paths are stored URL-encoded. */
  url: string;
}

export type LibrarySources = Record<string, LibrarySource>;

/** Who hosts every file of a library, for the notice that zx84 does not
 *  (`LibraryProviderNotice`). */
export interface LibraryProvider {
  /** As it reads in a sentence: "the Internet Archive". */
  name: string;
  /** A page of theirs with these files. */
  url: string;
  /** Their page on having a file removed. */
  removal: string;
}

/** What every library document has besides its titles. */
export interface LibraryDocument {
  sources: LibrarySources;
  /** Missing from a copy kept since before there was one. */
  provider?: LibraryProvider;
}

/** One downloadable image. */
export interface LibraryFile {
  /** Where to get it, best first: `<source>:<path>`, or a full https URL. The
   *  download is the image itself or a zip that holds it. */
  links: string[];
  /** Size of the image in bytes, unzipped. */
  size: number;
  /** CRC32 of the image, unzipped: 8 lower-case hex digits. */
  crc32: string;
}

export function crc32Hex(data: Uint8Array): string {
  return (crc32(data) >>> 0).toString(16).padStart(8, '0');
}

/** The URL a link stands for, or null when it names no known source. */
export function linkUrl(link: string, sources: LibrarySources): string | null {
  if (link.startsWith('https://')) return link;
  const colon = link.indexOf(':');
  const source: LibrarySource | undefined = sources[link.slice(0, Math.max(colon, 0))];
  return source ? source.url + link.slice(colon + 1) : null;
}

/** The links that do not go to the site `provider` is on, which would make the
 *  notice untrue. */
export function linksElsewhere(files: readonly LibraryFile[], sources: LibrarySources, provider: LibraryProvider): string[] {
  const { host } = new URL(provider.url);
  return files.flatMap(file => file.links).filter(link => {
    const url = linkUrl(link, sources);
    return !url || new URL(url).host !== host;
  });
}

/** The image in a download: the download itself, or the zip entry with the
 *  file's checksum. Null when neither is the image the library describes. */
async function findImage(data: Uint8Array, file: LibraryFile, extensions: readonly string[]): Promise<Uint8Array | null> {
  if (crc32Hex(data) === file.crc32) return data;
  if (data[0] !== 0x50 || data[1] !== 0x4b) return null;   // not "PK"
  const entries = await unzip(data, extensions);
  return entries.find(entry => crc32Hex(entry.data) === file.crc32)?.data ?? null;
}

/** Download a file from the first of its links that yields the right image.
 *  `extensions` are the image types to look for inside a zip. `get` makes the
 *  request. */
export async function downloadLibraryFile(
  file: LibraryFile, sources: LibrarySources, extensions: readonly string[], get: (url: string) => Promise<Response> = url => fetch(url),
): Promise<Uint8Array> {
  let lastError: unknown = new Error('No link to download');
  for (const link of file.links) {
    try {
      const url = linkUrl(link, sources);
      if (!url) throw new Error(`Unknown library source in "${link}"`);
      const response = await get(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const image = await findImage(new Uint8Array(await response.arrayBuffer()), file, extensions);
      if (!image) throw new Error(`"${link}" is not the expected image`);
      return image;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/** Fetch `library/<name>.json`. The browser revalidates its cached copy each
 *  time, so a newly published library shows up at once and an unchanged one
 *  costs a 304. The last good copy is kept in IndexedDB for use offline. */
export async function fetchLibrary<T>(name: string): Promise<T> {
  const cacheKey = `library-${name}`;
  try {
    const response = await fetch(`${BASE}/${name}.json`, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const library = JSON.parse(new TextDecoder().decode(bytes)) as T;
    await dbSave(cacheKey, bytes).catch(() => { /* quota: fetched again next time */ });
    return library;
  } catch (error) {
    const cached = await dbLoad(cacheKey).catch(() => null);
    if (!cached?.length) throw error;
    return JSON.parse(new TextDecoder().decode(cached)) as T;
  }
}
