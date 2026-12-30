/**
 * Build the Vectrex software library, `vectrex.json`, from the TOSEC GCE
 * Vectrex set on archive.org.
 *
 *   pnpm run library:vectrex           # writes tools/out/vectrex.json
 *   pnpm run library:vectrex --check   # and downloads every image it links to
 *   pnpm run deploy:library:vectrex    # publishes it to R2
 *
 * The set is TOSEC's distribution zip: category folders, each holding one zip
 * per image. archive.org serves any file inside a zip at its own address, with
 * CORS headers, so the library links straight to the per-image zips. The set is
 * read from the same address, so every link names a file that is really there.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzip } from '../src/media/zip.ts';
import { downloadLibraryFile, type LibrarySources } from '../src/library/library-source.ts';
import {
  buildVectrexTitles, VECTREX_IMAGE_EXTENSIONS, type VectrexLibrary, type VectrexSourceFile,
} from '../src/library/vectrex-library.ts';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), 'out', 'vectrex.json');

const SET_URL = 'https://archive.org/download/GCE_Vectrex_TOSEC_2012_04_23/GCE_Vectrex_TOSEC_2012_04_23.zip';

const SOURCES: LibrarySources = {
  tosec: { name: 'TOSEC GCE Vectrex set (2012-04-23) on archive.org', url: `${SET_URL}/` },
};

/** "GCE Vectrex - Demos - Music (TOSEC 2012-02-27)" → "Demos - Music". */
function categoryOf(folder: string): string {
  return folder.replace(/^GCE Vectrex - /, '').replace(/ \(TOSEC [^)]*\)$/, '');
}

/** Download every image, a few at a time. Returns the ones that failed. */
async function checkLinks(library: VectrexLibrary): Promise<string[]> {
  const failed: string[] = [];
  const queue = library.titles.flatMap(title => title.files);
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let file = queue.pop(); file; file = queue.pop()) {
      try { await downloadLibraryFile(file, library.sources, VECTREX_IMAGE_EXTENSIONS); }
      catch (error) { failed.push(`${file.links[0]}: ${(error as Error).message}`); }
    }
  }));
  return failed;
}

async function main(): Promise<void> {
  const response = await fetch(SET_URL);
  if (!response.ok) throw new Error(`${SET_URL}: HTTP ${response.status}`);
  const sources: VectrexSourceFile[] = [];
  for (const entry of await unzip(new Uint8Array(await response.arrayBuffer()), ['.zip'])) {
    const parts = entry.name.split('/');
    if (parts.length < 3) continue;
    const category = categoryOf(parts[parts.length - 2]);
    if (category === 'Firmware') continue; // the BIOS is a system ROM, not a cart
    // The path inside the set is one URL segment, its slashes escaped too.
    const link = `tosec:${encodeURIComponent(entry.name)}`;
    for (const image of await unzip(entry.data, VECTREX_IMAGE_EXTENSIONS)) {
      sources.push({ category, fileName: image.name.split('/').pop()!, link, data: image.data });
    }
  }

  const { titles, skipped } = buildVectrexTitles(sources);
  const library: VectrexLibrary = { sources: SOURCES, titles };
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify(library, null, 1)}\n`);

  const files = titles.reduce((n, title) => n + title.files.length, 0);
  const reasons = new Map<string, number>();
  for (const s of skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
  console.log(`Vectrex: ${sources.length} images read → ${titles.length} titles, ${files} files`);
  for (const [reason, n] of reasons) console.log(`  skipped ${n}: ${reason}`);
  for (const s of skipped.filter(s => s.reason !== 'bad dump with a good sibling')) console.log(`    ${s.fileName} — ${s.reason}`);

  if (process.argv.includes('--check')) {
    const failed = await checkLinks(library);
    console.log(`Links checked: ${files - failed.length} of ${files} good`);
    for (const line of failed) console.log(`  ${line}`);
    if (failed.length) process.exitCode = 1;
  }
}

void main();
