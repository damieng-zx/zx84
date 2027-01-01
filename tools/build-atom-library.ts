/**
 * Build the Acorn Atom software library, `atom.json`, from the 8bitdb
 * catalogue.
 *
 *   pnpm run library:atom            # writes tools/out/atom.json
 *   pnpm run library:atom --check    # and downloads every image it links to
 *   pnpm run deploy:library:atom     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only tapes the catalogue marks as verified are taken. Their size and
 * checksum come from the images themselves, in zips that are read once.
 */
import type { LibrarySources } from '../src/library/library-source.ts';
import { ATOM_FORMAT, ATOM_IMAGE_EXTENSIONS } from '../src/library/atom-library.ts';
import { buildTitleLibrary } from '../src/library/title-library.ts';
import { checkLinks, internetArchive, readCatalogue, readZips, withShots, writeLibrary } from './library-tools.ts';

const SOURCES: LibrarySources = {
  archive: {
    name: 'Atom Archive 13 on archive.org',
    url: 'https://archive.org/download/atom-archive-13-uef/Atom%20Archive%2013%20-%20UEF.zip/',
  },
  tosec: {
    name: 'TOSEC Acorn Atom (2018) on archive.org',
    url: 'https://archive.org/download/AcornAtom_201809/ROMS.zip/',
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('atom');
  const images = await readZips(SOURCES, ATOM_IMAGE_EXTENSIONS);

  const { titles, skipped } = buildTitleLibrary(ATOM_FORMAT, records, SOURCES, images);
  const files = titles.flatMap(title => title.files).flatMap(file => [file, ...(file.parts ?? [])]);
  writeLibrary('atom', { provider: internetArchive('details/atom-archive-13-uef'), sources: SOURCES, titles: withShots('atom', titles) }, files);
  console.log(`Atom: ${records.length} titles in the catalogue → ${titles.length} with a verified tape, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;

  await checkLinks(files, SOURCES, ATOM_IMAGE_EXTENSIONS);
}

void main();
