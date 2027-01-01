/**
 * Build the Videopac and Odyssey² software library, `videopac.json`, from the
 * 8bitdb catalogue.
 *
 *   pnpm run library:videopac            # writes tools/out/videopac.json
 *   pnpm run library:videopac --check    # and downloads every image it links to
 *   pnpm run deploy:library:videopac     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only cartridges the catalogue marks as verified are taken. Their size and
 * checksum come from the images themselves, in two zips that are read once.
 */
import { unzip } from '../src/media/zip.ts';
import type { LibrarySources } from '../src/library/library-source.ts';
import { buildTitleLibrary } from '../src/library/title-library.ts';
import { VIDEOPAC_FORMAT, VIDEOPAC_IMAGE_EXTENSIONS } from '../src/library/videopac-library.ts';
import { checkLinks, download, internetArchive, readCatalogue, withShots, writeLibrary } from './library-tools.ts';

const ODYSSEY2 = 'Magnavox_Odyssey_2_TOSEC_2012_04_23';
const VIDEOPAC_PLUS = 'Philips_Videopac_Plus_TOSEC_2012_04_23';

const SOURCES: LibrarySources = {
  odyssey2: {
    name: 'TOSEC Magnavox Odyssey 2 (2012-04-23) on archive.org',
    url: `https://archive.org/download/${ODYSSEY2}/${ODYSSEY2}.zip/`,
  },
  plus: {
    name: 'TOSEC Philips Videopac+ (2012-04-23) on archive.org',
    url: `https://archive.org/download/${VIDEOPAC_PLUS}/${VIDEOPAC_PLUS}.zip/`,
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('videopac');
  const names = new Map(records.flatMap(record => record.files).map(file => [file.url, file.filename]));
  const images = new Map<string, Uint8Array>();
  await Promise.all(Object.values(SOURCES).map(async source => {
    for (const entry of await unzip(await download(source.url.slice(0, -1)), ['.zip'])) {
      // The path inside the zip is one URL segment, its slashes escaped too.
      const url = source.url + encodeURIComponent(entry.name);
      if (!names.has(url)) continue;
      const image = (await unzip(entry.data, VIDEOPAC_IMAGE_EXTENSIONS)).find(found => found.name === names.get(url));
      if (image) images.set(url, image.data);
    }
  }));

  const { titles, skipped } = buildTitleLibrary(VIDEOPAC_FORMAT, records, SOURCES, images);
  const files = titles.flatMap(title => title.files);
  writeLibrary('videopac', { provider: internetArchive(`details/${ODYSSEY2}`), sources: SOURCES, titles: withShots('videopac', titles) }, files);
  console.log(`Videopac: ${records.length} titles in the catalogue → ${titles.length} with a verified cartridge, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;

  await checkLinks(files, SOURCES, VIDEOPAC_IMAGE_EXTENSIONS);
}

void main();
