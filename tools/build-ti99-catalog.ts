/**
 * Build the TI-99/4A software library's catalogue from TOSEC's set.
 *
 *   pnpm run catalog:ti99 <Texas_Instruments_TI-99_4a_TOSEC_2012_04_23.zip>
 *
 * The set is archive.org item Texas_Instruments_TI-99_4a_TOSEC_2012_04_23, which
 * the library fetches titles from, so the catalogue holds names and no software.
 * Every image is read first, and what zx84 cannot load is left out. Writes
 * tools/out/ti99-catalog.json(.gz) and ti99-catalog-version.json, which
 * `pnpm run deploy:catalog:ti99` publishes.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildTi99Catalog, type Ti99Media, type Ti99SourceFile } from '../src/library/ti99-catalog.ts';
import { parseTiDumps, tiOnlyCartridge, type TiDump } from '../src/media/cartridge/ti-cartridge.ts';
import { isTiSingleDensity, parseTiDisk } from '../src/media/floppy/ti-disk.ts';
import { unzip } from '../src/media/zip.ts';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), 'out');
const FOLDERS: Record<string, Ti99Media> = { 'Command Modules': 'cartridge', Various: 'disk' };

async function main(): Promise<void> {
  const setPath = process.argv[2];
  if (!setPath) {
    console.error('usage: tsx tools/build-ti99-catalog.ts <TOSEC zip>');
    process.exit(2);
  }
  const sources: Ti99SourceFile[] = [];
  const contents = new Map<string, TiDump[]>();
  for (const entry of await unzip(new Uint8Array(readFileSync(setPath)), ['.zip'])) {
    const [folder, file] = entry.name.split('/').slice(-2);
    const media = FOLDERS[folder];
    if (!media) continue;
    const name = file.replace(/\.zip$/i, '');
    sources.push({ media, name });
    contents.set(`${media}/${name}`, await unzip(entry.data, ['']));
  }

  const { catalog, skipped } = buildTi99Catalog(sources, (media, names) => {
    const files = names.flatMap((name) => contents.get(`${media}/${name}`) ?? []);
    if (media === 'disk') {
      for (const { data } of files) {
        const disk = parseTiDisk(data);
        if (typeof disk === 'string') return disk;
        if (!isTiSingleDensity(disk)) return 'double density';
      }
      return files.length ? null : 'an empty zip';
    }
    try {
      const only = tiOnlyCartridge(files);
      if (!only) return 'more than one cartridge, or none';
      // Its note says what is missing or will not run.
      return parseTiDumps(only).note || null;
    } catch (e) {
      return (e as Error).message;
    }
  });

  mkdirSync(OUT, { recursive: true });
  const json = JSON.stringify(catalog);
  const version = createHash('sha256').update(json).digest('hex').slice(0, 12);
  const gz = gzipSync(Buffer.from(json), { level: 9 });
  writeFileSync(resolve(OUT, 'ti99-catalog.json'), json);
  writeFileSync(resolve(OUT, 'ti99-catalog.json.gz'), gz);
  writeFileSync(resolve(OUT, 'ti99-catalog-version.json'), JSON.stringify({ version }));

  const cartridges = catalog.games.filter((game) => !game.d).length;
  console.log(`TI-99/4A: ${sources.length} zips → ${cartridges} cartridges, ${catalog.games.length - cartridges} disk titles; ${gz.length} bytes, version ${version}`);
  for (const { name, reason } of skipped) console.log(`  left out: ${name} — ${reason}`);
}

void main();
