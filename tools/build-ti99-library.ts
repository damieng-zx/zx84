/**
 * Build the TI-99/4A software library, `ti99.json`, from the 8bitdb catalogue.
 *
 *   pnpm run library:ti99            # writes tools/out/ti99.json
 *   pnpm run library:ti99 --check    # and downloads every image it links to
 *   pnpm run deploy:library:ti99     # publishes it to R2
 *
 * 8bitdb is a separate repository, looked for beside this one: run its
 * `npm run compile` first, or name its folder with `--catalogue <path>`.
 *
 * The titles are in TOSEC's set on archive.org, a zip that holds a zip for each
 * chip or disk. It is read once here for the sizes and checksums, and the
 * browser asks archive.org for the inner zips one at a time.
 */
import { unzip } from '../src/media/zip.ts';
import type { LibrarySources } from '../src/library/library-source.ts';
import { buildTi99Library, TI99_IMAGE_EXTENSIONS, type DownloadedFile } from '../src/library/ti99-library.ts';
import { checkLinks, download, readCatalogue, writeLibrary } from './library-tools.ts';

const NAME = 'Texas_Instruments_TI-99_4a_TOSEC_2012_04_23';
const SET = `https://archive.org/download/${NAME}/${NAME}.zip`;
/** The path inside the zip is one URL segment, its slashes escaped too. */
const folder = (name: string): string => `${SET}/${encodeURIComponent(`Texas Instruments TI-99 4A [TOSEC]/${name}/`)}`;

const SOURCES: LibrarySources = {
  cart: { name: 'TOSEC TI-99/4A cartridges (2012-04-23) on archive.org', url: folder('Command Modules') },
  disk: { name: 'TOSEC TI-99/4A disks (2012-04-23) on archive.org', url: folder('Various') },
};

async function main(): Promise<void> {
  const records = readCatalogue('ti99');
  const downloads = new Map<string, readonly DownloadedFile[]>();
  for (const entry of await unzip(await download(SET), ['.zip'])) {
    downloads.set(`${SET}/${encodeURIComponent(entry.name)}`, await unzip(entry.data, TI99_IMAGE_EXTENSIONS));
  }

  const { titles, skipped } = buildTi99Library(records, SOURCES, downloads);
  writeLibrary('ti99', { sources: SOURCES, titles });
  const files = titles.flatMap(title => title.files);
  const count = (media: string): number => files.filter(file => file.media === media).length;
  console.log(`TI-99/4A: ${records.length} titles in the catalogue → ${titles.length} with a file: ${count('cartridge')} cartridges and ${count('disk')} disks, ${files.filter(file => file.tested).length} of them seen running`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.length) process.exitCode = 1;

  await checkLinks(files.flatMap(file => file.dumps), SOURCES, TI99_IMAGE_EXTENSIONS);
}

void main();
