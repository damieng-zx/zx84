/**
 * The Philips Videopac and Magnavox Odyssey² software library,
 * `library/videopac.json` on R2 (see `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each cartridge. `tools/build-videopac-library.ts` turns
 * that into this document. A title's files are the versions of one game, each
 * with the model it was made for first.
 */

import type { TitleFile, TitleLibraryDocument } from './title-library.ts';

export type VideopacFile = TitleFile;
export type VideopacLibrary = TitleLibraryDocument<VideopacFile>;

/** What 8bitdb calls a Videopac cartridge. */
export const VIDEOPAC_FORMAT = 'videopac-cartridge';

/** Image types to look for inside a downloaded zip. */
export const VIDEOPAC_IMAGE_EXTENSIONS = ['.bin'];
