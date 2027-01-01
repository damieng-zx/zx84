/**
 * Build the Tatung Einstein software library, `einstein.json`, from the 8bitdb
 * catalogue.
 *
 *   pnpm run library:einstein            # writes tools/out/einstein.json
 *   pnpm run library:einstein --check    # and downloads every image it links to
 *   pnpm run deploy:library:einstein     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * Only disks the catalogue marks as verified are taken. Their size and checksum
 * come from the images themselves. TOSEC's set is one zip, read once; GameBase's
 * is a `.rar`, so its disks are fetched one at a time, as the browser does. A
 * GameBase disk that TOSEC has too gets that copy as its fallback link.
 */
import { unzip } from '../src/media/zip.ts';
import { crc32Hex, type LibrarySources } from '../src/library/library-source.ts';
import { EINSTEIN_FORMAT, EINSTEIN_IMAGE_EXTENSIONS } from '../src/library/einstein-library.ts';
import { buildTitleLibrary } from '../src/library/title-library.ts';
import { checkLinks, download, eachOf, internetArchive, readCatalogue, withShots, writeLibrary } from './library-tools.ts';

const TOSEC = 'Tatung_Einstein_TC-01_TOSEC_2012_04_23';

const SOURCES: LibrarySources = {
  gamebase: {
    name: 'GameBase Tatung Einstein (2018) on archive.org',
    url: 'https://archive.org/download/GameBase_Tatung_Einstein_2018/Games.rar/',
  },
  tosec: {
    name: 'TOSEC Tatung Einstein (2012-04-23) on archive.org',
    url: `https://archive.org/download/${TOSEC}/${TOSEC}.zip/`,
  },
};

async function main(): Promise<void> {
  const records = readCatalogue('einstein');
  const images = new Map<string, Uint8Array>();
  const mirrors = new Map<string, string[]>();
  const names = new Map(records.flatMap(record => record.files).filter(file => file.verified).map(file => [file.url, file.filename]));

  /** Keep the image of the download at `url`: the one the catalogue names. */
  async function keep(url: string, data: Uint8Array): Promise<void> {
    const found = await unzip(data, EINSTEIN_IMAGE_EXTENSIONS);
    const image = names.has(url) ? found.find(entry => entry.name === names.get(url)) : found[0];
    if (!image) return;
    images.set(url, image.data);
    const crc = crc32Hex(image.data);
    mirrors.set(crc, [...(mirrors.get(crc) ?? []), url]);
  }

  const tosec = async (): Promise<void> => {
    for (const entry of await unzip(await download(SOURCES.tosec.url.slice(0, -1)), ['.zip'])) {
      // The path inside the zip is one URL segment, its slashes escaped too.
      await keep(SOURCES.tosec.url + encodeURIComponent(entry.name), entry.data);
    }
  };
  const others = [...names.keys()].filter(url => !url.startsWith(SOURCES.tosec.url));
  await Promise.all([tosec(), eachOf(others, async url => {
    try { await keep(url, await download(url)); }
    catch (error) { console.error(`  ${(error as Error).message}`); }
  })]);

  const { titles, skipped } = buildTitleLibrary(EINSTEIN_FORMAT, records, SOURCES, images, mirrors);
  const files = titles.flatMap(title => title.files);
  // The files are in two items there, which this search finds.
  writeLibrary('einstein', { provider: internetArchive('search?query=tatung+einstein'), sources: SOURCES, titles: withShots('einstein', titles) }, files);
  console.log(`Einstein: ${records.length} titles in the catalogue → ${titles.length} with a verified disk, ${files.length} files`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.some(s => s.reason === 'could not be downloaded')) process.exitCode = 1;

  await checkLinks(files, SOURCES, EINSTEIN_IMAGE_EXTENSIONS);
}

void main();
