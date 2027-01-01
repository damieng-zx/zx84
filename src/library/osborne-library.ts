/**
 * The Osborne 1 software library, `library/osborne.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each disk and the command that starts it.
 * `tools/build-osborne-library.ts` turns that into this document.
 */

import type { TitleFile, TitleLibraryDocument } from './title-library.ts';

export type OsborneFile = TitleFile;
export type OsborneLibrary = TitleLibraryDocument<OsborneFile>;

/** What 8bitdb calls an Osborne disk. */
export const OSBORNE_FORMAT = 'osborne-disk';

/** Image types to look for inside a downloaded zip. */
export const OSBORNE_IMAGE_EXTENSIONS = ['.imd'];

/** A disk with no CP/M of its own goes in drive B, and CP/M starts from drive A.
 *  Its first command is then the one that changes to drive B. So does a second
 *  disk, which its program looks for there. */
export function goesInDriveB(file: Pick<OsborneFile, 'start' | 'swap'>): boolean {
  return file.swap === true || file.start?.startsWith('B:') === true;
}
