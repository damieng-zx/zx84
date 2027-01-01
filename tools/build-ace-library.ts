/**
 * Build the Jupiter Ace software library, `jupiter-ace.json`, from the 8bitdb
 * catalogue.
 *
 *   pnpm run library:jupiter-ace            # writes tools/out/jupiter-ace.json
 *   pnpm run library:jupiter-ace --check    # and downloads every image it links to
 *   pnpm run deploy:library:jupiter-ace     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only tapes the catalogue marks as verified are taken. Their size and
 * checksum come from the images themselves.
 */
import type { LibrarySources } from '../src/library/library-source.ts';
import { ACE_FORMAT, ACE_IMAGE_EXTENSIONS } from '../src/library/ace-library.ts';
import { buildTitleLibrary } from '../src/library/title-library.ts';
import { checkLinks, internetArchive, readCatalogue, readImages, withShots, writeLibrary } from './library-tools.ts';

const SOURCES: LibrarySources = {
  tosec: {
    name: 'TOSEC Jupiter Ace (2012) on archive.org',
    url: 'https://archive.org/download/Jupiter_Cantab_Jupiter_Ace_TOSEC_2012_04_23/Jupiter_Cantab_Jupiter_Ace_TOSEC_2012_04_23.zip/',
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('jupiter-ace');
  const images = await readImages(records, ACE_IMAGE_EXTENSIONS);

  const { titles, skipped } = buildTitleLibrary(ACE_FORMAT, records, SOURCES, images);
  const files = titles.flatMap(title => title.files).flatMap(file => [file, ...(file.parts ?? [])]);
  writeLibrary('jupiter-ace', { provider: internetArchive('details/Jupiter_Cantab_Jupiter_Ace_TOSEC_2012_04_23'), sources: SOURCES, titles: withShots('jupiter-ace', titles) }, files);
  console.log(`Jupiter Ace: ${records.length} titles in the catalogue → ${titles.length} with a verified tape, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;

  await checkLinks(files, SOURCES, ACE_IMAGE_EXTENSIONS);
}

void main();
