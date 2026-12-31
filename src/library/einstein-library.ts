/**
 * The Tatung Einstein software library, `library/einstein.json` on R2 (see
 * `library-source.ts`).
 *
 * The titles are curated by hand in the 8bitdb catalogue, which names a
 * download address for each disk, the models it was seen running on and what
 * starts it. `tools/build-einstein-library.ts` turns that into this document.
 */

import type { TitleFile, TitleLibraryDocument } from './title-library.ts';

export type EinsteinFile = TitleFile;
export type EinsteinLibrary = TitleLibraryDocument<EinsteinFile>;

/** What 8bitdb calls an Einstein disk. */
export const EINSTEIN_FORMAT = 'einstein-disk';

/** Image types to look for inside a downloaded zip. */
export const EINSTEIN_IMAGE_EXTENSIONS = ['.dsk', '.hfe', '.scp'];
