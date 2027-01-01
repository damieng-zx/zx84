/**
 * The Jupiter Ace software library, `library/jupiter-ace.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each tape and the words that start it.
 * `tools/build-ace-library.ts` turns that into this document.
 */

import type { TitleFile, TitleLibraryDocument } from './title-library.ts';

export type AceFile = TitleFile;
export type AceLibrary = TitleLibraryDocument<AceFile>;

/** What 8bitdb calls an Ace tape. */
export const ACE_FORMAT = 'ace-tape';

/** Image types to look for inside a downloaded zip. */
export const ACE_IMAGE_EXTENSIONS = ['.tap'];

/** The tags of a title that needs the 48K RAM pack, and of one that only runs
 *  with no RAM pack. */
export const ACE_48K_TAG = '48k-ram-pack';
export const ACE_NO_PACK_TAG = 'no-ram-pack';

/** The RAM pack for a file where `fitted`, in KB, is in the machine: the same
 *  one unless the file needs another. Most want the 16K pack or more. */
export function aceFileRamPack(library: AceLibrary, file: AceFile, fitted: 0 | 16 | 48): 0 | 16 | 48 {
  const tags = library.titles.find(entry => entry.files.includes(file))?.tags ?? [];
  if (tags.includes(ACE_NO_PACK_TAG)) return 0;
  if (tags.includes(ACE_48K_TAG)) return 48;
  return fitted || 16;
}
