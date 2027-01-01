/**
 * The Amstrad PCW software library, `library/pcw.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each disc, the models it was seen running on and what
 * starts it. `tools/build-pcw-library.ts` turns that into this document.
 *
 * A disc with a `start` has no CP/M of its own: that is started from another
 * disc first, `PCW_SYSTEM_DISC`, and the command typed after changing discs.
 */

import type { TitleFile, TitleLibraryDocument } from './title-library.ts';

export type PcwFile = TitleFile;
export type PcwLibrary = TitleLibraryDocument<PcwFile>;

/** What 8bitdb calls a PCW disc. */
export const PCW_FORMAT = 'pcw-disk';

/** Image types to look for inside a downloaded zip. */
export const PCW_IMAGE_EXTENSIONS = ['.dsk'];

/** CP/M Plus 1.4 by its CRC-32: one of the library's own discs, and a CP/M that
 *  starts on every model. */
export const PCW_SYSTEM_DISC = 'a61d011a';

/** The disc that starts the others, or null from a list that lacks it. */
export function pcwSystemDisc(library: PcwLibrary): PcwFile | null {
  return library.titles.flatMap(title => title.files).find(file => file.crc32 === PCW_SYSTEM_DISC) ?? null;
}
