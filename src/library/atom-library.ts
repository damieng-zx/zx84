/**
 * The Acorn Atom software library, `library/atom.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each tape and the commands that start it.
 * `tools/build-atom-library.ts` turns that into this document.
 */

import type { TitleFile, TitleLibraryDocument } from './title-library.ts';

export type AtomFile = TitleFile;
export type AtomLibrary = TitleLibraryDocument<AtomFile>;

/** What 8bitdb calls an Atom tape. */
export const ATOM_FORMAT = 'atom-tape';

/** Image types to look for inside a downloaded zip. */
export const ATOM_IMAGE_EXTENSIONS = ['.uef'];

/** The tag of a title that needs a memory board on the expansion bus. */
export const ATOM_MEMORY_BOARD_TAG = '40k';

/** The least RAM, in KB, that a file runs in. */
export function atomFileRam(library: AtomLibrary, file: AtomFile): 12 | 40 {
  const title = library.titles.find(entry => entry.files.includes(file));
  return title?.tags?.includes(ATOM_MEMORY_BOARD_TAG) ? 40 : 12;
}
