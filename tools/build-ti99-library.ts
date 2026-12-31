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
 *
 * Which titles have pictures comes from `title-shots/ti99.json`, the record
 * `title-shots.ts` keeps, and so does how each disk is started: its cartridge and
 * what to type. Put new pictures in R2 before the list that names them.
 */
import record from './title-shots/ti99.json' with { type: 'json' };
import { unzip } from '../src/media/zip.ts';
import type { LibraryShot, LibrarySources } from '../src/library/library-source.ts';
import { buildTi99Library, diskStart, TI99_IMAGE_EXTENSIONS, type DownloadedFile } from '../src/library/ti99-library.ts';
import { checkLinks, download, internetArchive, readCatalogue, writeLibrary } from './library-tools.ts';

const NAME = 'Texas_Instruments_TI-99_4a_TOSEC_2012_04_23';
const SET = `https://archive.org/download/${NAME}/${NAME}.zip`;
/** The path inside the zip is one URL segment, its slashes escaped too. */
const folder = (name: string): string => `${SET}/${encodeURIComponent(`Texas Instruments TI-99 4A [TOSEC]/${name}/`)}`;

const SOURCES: LibrarySources = {
  cart: { name: 'TOSEC TI-99/4A cartridges (2012-04-23) on archive.org', url: folder('Command Modules') },
  disk: { name: 'TOSEC TI-99/4A disks (2012-04-23) on archive.org', url: folder('Various') },
};

const RECORDS = Object.entries(record as Record<string, Partial<Record<LibraryShot, { steps: string; file: number }>>>);
const SHOTS = new Map(RECORDS.map(([id, shots]) => [id, (['loading', 'running'] as const).filter(shot => shots[shot])]));
const STARTS = new Map(RECORDS.flatMap(([id, { loading, running }]) => {
  const shot = running ?? loading;
  return shot ? [[id, diskStart(shot.steps, shot.file)] as const] : [];
}));

async function main(): Promise<void> {
  const records = readCatalogue('ti99');
  const downloads = new Map<string, readonly DownloadedFile[]>();
  for (const entry of await unzip(await download(SET), ['.zip'])) {
    downloads.set(`${SET}/${encodeURIComponent(entry.name)}`, await unzip(entry.data, TI99_IMAGE_EXTENSIONS));
  }

  const { titles, skipped } = buildTi99Library(records, SOURCES, downloads, SHOTS, STARTS);
  const files = titles.flatMap(title => title.files);
  const images = files.flatMap(file => file.dumps);
  writeLibrary('ti99', { provider: internetArchive(`details/${NAME}`), sources: SOURCES, titles }, images);
  const count = (media: string): number => files.filter(file => file.media === media).length;
  console.log(`TI-99/4A: ${records.length} titles in the catalogue → ${titles.length} with a file: ${count('cartridge')} cartridges and ${count('disk')} disks, ${files.filter(file => file.tested).length} of them seen running, ${titles.filter(title => title.shots).length} titles with pictures`);
  for (const s of skipped) console.log(`  left out ${s.id}: ${s.reason}`);
  if (skipped.length) process.exitCode = 1;

  await checkLinks(images, SOURCES, TI99_IMAGE_EXTENSIONS);
}

void main();
