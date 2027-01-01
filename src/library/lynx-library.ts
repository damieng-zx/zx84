/**
 * The Camputers Lynx software library, `library/lynx.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each tape or disk and the commands that start it.
 * `tools/build-lynx-library.ts` turns that into this document.
 */

import type { TitleFile, TitleLibraryDocument } from './title-library.ts';

export type LynxFile = TitleFile;
export type LynxLibrary = TitleLibraryDocument<LynxFile>;

/** What 8bitdb calls a Lynx tape and a Lynx disk. */
export const LYNX_FORMATS = ['lynx-tape', 'lynx-disk'];

/** Image types to look for inside a downloaded zip. */
export const LYNX_IMAGE_EXTENSIONS = ['.tap', '.ldf'];

/** Zero bytes put between tapes when several are joined. A tape image may end
 *  in zeros anyway, and some are short of a few of the ones they should have. */
export const LYNX_PART_GAP = 16;
