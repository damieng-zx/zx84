/**
 * Build the ColecoVision software library, `colecovision.json`, from the 8bitdb
 * catalogue.
 *
 *   pnpm run library:colecovision            # writes tools/out/colecovision.json
 *   pnpm run library:colecovision --check    # and downloads every image it links to
 *   pnpm run deploy:library:colecovision     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only cartridges the catalogue marks as verified are taken. Their size and
 * checksum come from the images themselves, all in one zip that is read once.
 */
import { unzip } from '../src/media/zip.ts';
import type { LibrarySources } from '../src/library/library-source.ts';
import { COLECOVISION_FORMAT, COLECOVISION_IMAGE_EXTENSIONS } from '../src/library/colecovision-library.ts';
import { buildTitleLibrary } from '../src/library/title-library.ts';
import { checkLinks, download, internetArchive, readCatalogue, withShots, writeLibrary } from './library-tools.ts';

const TOSEC = 'Coleco_ColecoVision_TOSEC_2012_04_23';

const SOURCES: LibrarySources = {
  tosec: {
    name: 'TOSEC Coleco ColecoVision (2012-04-23) on archive.org',
    url: `https://archive.org/download/${TOSEC}/${TOSEC}.zip/`,
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('colecovision');
  const names = new Map(records.flatMap(record => record.files).map(file => [file.url, file.filename]));
  const images = new Map<string, Uint8Array>();
  for (const entry of await unzip(await download(SOURCES.tosec.url.slice(0, -1)), ['.zip'])) {
    // The path inside the zip is one URL segment, its slashes escaped too.
    const url = SOURCES.tosec.url + encodeURIComponent(entry.name);
    if (!names.has(url)) continue;
    const image = (await unzip(entry.data, COLECOVISION_IMAGE_EXTENSIONS)).find(found => found.name === names.get(url));
    if (image) images.set(url, image.data);
  }

  const { titles, skipped } = buildTitleLibrary(COLECOVISION_FORMAT, records, SOURCES, images);
  const files = titles.flatMap(title => title.files);
  writeLibrary('colecovision', { provider: internetArchive(`details/${TOSEC}`), sources: SOURCES, titles: withShots('colecovision', titles) }, files);
  console.log(`ColecoVision: ${records.length} titles in the catalogue → ${titles.length} with a verified cartridge, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;

  await checkLinks(files, SOURCES, COLECOVISION_IMAGE_EXTENSIONS);
}

void main();
