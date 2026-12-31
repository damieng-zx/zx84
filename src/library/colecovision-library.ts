/**
 * The ColecoVision software library, `library/colecovision.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each cartridge. `tools/build-colecovision-library.ts`
 * turns that into this document.
 */

import type { TitleFile, TitleLibraryDocument } from './title-library.ts';

export type ColecovisionFile = TitleFile;
export type ColecovisionLibrary = TitleLibraryDocument<ColecovisionFile>;

/** What 8bitdb calls a ColecoVision cartridge. */
export const COLECOVISION_FORMAT = 'colecovision-cartridge';

/** Image types to look for inside a downloaded zip. */
export const COLECOVISION_IMAGE_EXTENSIONS = ['.bin', '.col', '.rom'];
