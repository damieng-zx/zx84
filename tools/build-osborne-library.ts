/**
 * Build the Osborne 1 software library, `osborne.json`, from the 8bitdb
 * catalogue.
 *
 *   pnpm run library:osborne            # writes tools/out/osborne.json
 *   pnpm run library:osborne --check    # and downloads every image it links to
 *   pnpm run deploy:library:osborne     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only disks the catalogue marks as verified are taken. Their size and
 * checksum come from the images themselves, in zips that are read once.
 */
import type { LibrarySources } from '../src/library/library-source.ts';
import { OSBORNE_FORMAT, OSBORNE_IMAGE_EXTENSIONS } from '../src/library/osborne-library.ts';
import { buildTitleLibrary } from '../src/library/title-library.ts';
import { checkLinks, internetArchive, readCatalogue, readZips, withShots, writeLibrary } from './library-tools.ts';

const SOURCES: LibrarySources = {
  osz: {
    name: 'Wizard of OsZ disks on archive.org',
    url: 'https://archive.org/download/wizard-of-osz-osborne-imd-disks/Wizard%20of%20Osz%20Osborne%20IMD%20Disks.zip/',
  },
  collection: {
    name: 'Osborne Software Collection on archive.org',
    url: 'https://archive.org/download/osborne-software-collection/Osborne%20Software%20Collection.zip/',
  },
  orbquest: {
    name: 'OrbQuest on archive.org',
    url: 'https://archive.org/download/orbquest/OrbQuest.zip/',
  },
  wordstar: {
    name: 'WordStar 4 for the Osborne 1 on archive.org',
    url: 'https://archive.org/download/ws4osb1/WS4OSB1.zip/',
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('osborne');
  const images = await readZips(SOURCES, OSBORNE_IMAGE_EXTENSIONS);

  const { titles, skipped } = buildTitleLibrary(OSBORNE_FORMAT, records, SOURCES, images);
  const files = titles.flatMap(title => title.files);
  writeLibrary('osborne', { provider: internetArchive('details/wizard-of-osz-osborne-imd-disks'), sources: SOURCES, titles: withShots('osborne', titles) }, files);
  console.log(`Osborne: ${records.length} titles in the catalogue → ${titles.length} with a verified disk, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;

  await checkLinks(files, SOURCES, OSBORNE_IMAGE_EXTENSIONS);
}

void main();
