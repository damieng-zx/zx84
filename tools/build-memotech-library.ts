/**
 * Build the Memotech MTX software library, `memotech.json`, from the 8bitdb
 * catalogue.
 *
 *   pnpm run library:memotech            # writes tools/out/memotech.json
 *   pnpm run library:memotech --check    # and downloads every image it links to
 *   pnpm run deploy:library:memotech     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only cassettes the catalogue marks as verified are taken. Their size and
 * checksum come from the images themselves, and any other copy of the same
 * image in the collections below becomes a fallback link.
 */
import { unzip } from '../src/media/zip.ts';
import { crc32Hex, type LibrarySources } from '../src/library/library-source.ts';
import { buildMemotechLibrary, MEMOTECH_IMAGE_EXTENSIONS } from '../src/library/memotech-library.ts';
import { checkLinks, download, eachOf, internetArchive, readCatalogue, withShots, writeLibrary } from './library-tools.ts';

/** Whole collections, read once: one download each in place of one per title. */
const SOURCES: LibrarySources = {
  all: {
    name: 'Memotech "All Games" collection on archive.org',
    url: 'https://archive.org/download/all-files-com-bas-run-baf-mtx/_%20ALL%20FILES%20(COM%2CBAS%2CRUN%2CBAF%2CMTX).zip/',
  },
  mtx512: {
    name: 'Memotech MTX 512 set (2018-08) on archive.org',
    url: 'https://archive.org/download/MemotechMTX512-201808/ROMS.zip/',
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('memotech');
  const images = new Map<string, Uint8Array>();
  const mirrors = new Map<string, string[]>();
  const collections = await Promise.all(Object.values(SOURCES).map(async ({ url }) => ({ url, zip: await download(url.slice(0, -1)) })));
  for (const { url, zip } of collections) {
    for (const entry of await unzip(zip, MEMOTECH_IMAGE_EXTENSIONS)) {
      // The path inside the zip is one URL segment, its slashes escaped too.
      const address = url + encodeURIComponent(entry.name);
      const crc = crc32Hex(entry.data);
      images.set(address, entry.data);
      mirrors.set(crc, [...(mirrors.get(crc) ?? []), address]);
    }
  }
  // A title kept somewhere else is fetched by itself.
  const others = records.flatMap(record => record.files)
    .filter(file => file.verified && !images.has(file.url)).map(file => file.url);
  await eachOf([...new Set(others)], async url => {
    try { images.set(url, await download(url)); }
    catch (error) { console.error(`  ${(error as Error).message}`); }
  });

  const { titles, skipped } = buildMemotechLibrary(records, SOURCES, images, mirrors);
  const files = titles.flatMap(title => title.files);
  // The files are in several items there, which this search finds.
  writeLibrary('memotech', { provider: internetArchive('search?query=memotech'), sources: SOURCES, titles: withShots('memotech', titles) }, files);
  console.log(`Memotech: ${records.length} titles in the catalogue → ${titles.length} with a verified cassette, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;

  await checkLinks(files, SOURCES, MEMOTECH_IMAGE_EXTENSIONS);
}

void main();
