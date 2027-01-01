/**
 * Build the Amstrad PCW software library, `pcw.json`, from the 8bitdb catalogue.
 *
 *   pnpm run library:pcw            # writes tools/out/pcw.json
 *   pnpm run library:pcw --check    # and downloads every image it links to
 *   pnpm run deploy:library:pcw     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only discs the catalogue marks as verified are taken. Their size and checksum
 * come from the images themselves, fetched one at a time as the browser does.
 */
import { unzip } from '../src/media/zip.ts';
import type { LibrarySources } from '../src/library/library-source.ts';
import { PCW_FORMAT, PCW_IMAGE_EXTENSIONS, pcwSystemDisc, type PcwLibrary } from '../src/library/pcw-library.ts';
import { buildTitleLibrary } from '../src/library/title-library.ts';
import { checkLinks, download, eachOf, internetArchive, readCatalogue, withShots, writeLibrary } from './library-tools.ts';

const SOURCES: LibrarySources = {
  gotek: {
    name: 'PCW Gotek Collection 1.2 on archive.org',
    url: 'https://archive.org/download/PCWGotekUSB/PCWGotekCollection1.2.zip/',
  },
  gamebase: {
    name: 'GameBase Amstrad PCW (2021) on archive.org',
    url: 'https://archive.org/download/GameBase_Amstrad_PCW_2021/Games.rar/',
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('pcw');
  const names = new Map(records.flatMap(record => record.files).filter(file => file.verified).map(file => [file.url, file.filename]));
  const images = new Map<string, Uint8Array>();
  await eachOf([...names.keys()], async url => {
    try {
      const data = await download(url);
      if (!/\.zip$/i.test(url)) { images.set(url, data); return; }
      const image = (await unzip(data, PCW_IMAGE_EXTENSIONS)).find(entry => entry.name === names.get(url));
      if (image) images.set(url, image.data);
      else console.error(`  no ${names.get(url)} in ${url}`);
    } catch (error) { console.error(`  ${(error as Error).message}`); }
  });

  const { titles, skipped } = buildTitleLibrary(PCW_FORMAT, records, SOURCES, images);
  const files = titles.flatMap(title => title.files);
  // The files are in two items there, which this search finds.
  const library = { provider: internetArchive('search?query=amstrad+pcw'), sources: SOURCES, titles: withShots('pcw', titles) } satisfies PcwLibrary;
  writeLibrary('pcw', library, files);
  console.log(`PCW: ${records.length} titles in the catalogue → ${titles.length} with a verified disc, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;
  if (!pcwSystemDisc(library)) throw new Error('The CP/M disc that starts the others is missing');

  await checkLinks(files, SOURCES, PCW_IMAGE_EXTENSIONS);
}

void main();
