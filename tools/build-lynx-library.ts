/**
 * Build the Camputers Lynx software library, `lynx.json`, from the 8bitdb
 * catalogue.
 *
 *   pnpm run library:lynx            # writes tools/out/lynx.json
 *   pnpm run library:lynx --check    # and downloads every image it links to
 *   pnpm run deploy:library:lynx     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only images the catalogue marks as verified are taken. Their size and
 * checksum come from the images themselves.
 */
import type { LibrarySources } from '../src/library/library-source.ts';
import { LYNX_FORMATS, LYNX_IMAGE_EXTENSIONS } from '../src/library/lynx-library.ts';
import { buildTitleLibrary } from '../src/library/title-library.ts';
import { checkLinks, internetArchive, readCatalogue, readImages, withShots, writeLibrary } from './library-tools.ts';

const SOURCES: LibrarySources = {
  tosec: {
    name: 'TOSEC Camputers Lynx on archive.org',
    url: 'https://archive.org/cors/camputers-lynx-tosec/',
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('lynx');
  const images = await readImages(records, LYNX_IMAGE_EXTENSIONS);

  const { titles, skipped } = buildTitleLibrary(LYNX_FORMATS, records, SOURCES, images);
  const files = titles.flatMap(title => title.files).flatMap(file => [file, ...(file.parts ?? [])]);
  writeLibrary('lynx', { provider: internetArchive('details/camputers-lynx-tosec'), sources: SOURCES, titles: withShots('lynx', titles) }, files);
  console.log(`Lynx: ${records.length} titles in the catalogue → ${titles.length} with a verified image, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;

  await checkLinks(files, SOURCES, LYNX_IMAGE_EXTENSIONS);
}

void main();
