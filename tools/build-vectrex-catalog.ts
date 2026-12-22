/**
 * Build the Vectrex software library from a TOSEC GCE Vectrex set.
 *
 *   pnpm exec tsx tools/build-vectrex-catalog.ts <GCE_Vectrex_TOSEC_*.zip>
 *
 * The set is TOSEC's distribution zip: category folders, each holding one zip
 * per image (archive.org item GCE_Vectrex_TOSEC_2012_04_23). Writes to
 * tools/out/:
 *   vectrex-catalog.json(.gz), vectrex-catalog-version.json
 *   vectrex-files/<crc32>.bin          — every image the catalogue names
 *   vectrex-files.bulk.json            — key/file pairs for `wrangler r2 bulk put`
 *
 * Upload with `pnpm run deploy:catalog:vectrex` (images first, then the
 * catalogue, so a published catalogue never names a missing image).
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzip } from '../src/media/zip.ts';
import { buildVectrexCatalog, type VectrexSourceFile } from '../src/library/vectrex-catalog.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, 'out');
const FILES = resolve(OUT, 'vectrex-files');

/** "GCE Vectrex - Demos - Music (TOSEC 2012-02-27)" → "Demos - Music". */
function categoryOf(folder: string): string {
  return folder.replace(/^GCE Vectrex - /, '').replace(/ \(TOSEC [^)]*\)$/, '');
}

async function main(): Promise<void> {
  const setPath = process.argv[2];
  if (!setPath) {
    console.error('usage: tsx tools/build-vectrex-catalog.ts <GCE_Vectrex_TOSEC zip>');
    process.exit(2);
  }
  const outer = await unzip(new Uint8Array(readFileSync(setPath)), ['.zip']);
  const sources: VectrexSourceFile[] = [];
  for (const entry of outer) {
    const parts = entry.name.split('/');
    if (parts.length < 3) continue;
    const category = categoryOf(parts[parts.length - 2]);
    if (category === 'Firmware') continue; // the BIOS is a system ROM, not a cart
    for (const image of await unzip(entry.data, ['.bin', '.vec', '.gam'])) {
      sources.push({ category, fileName: image.name.split('/').pop()!, data: image.data });
    }
  }

  const { catalog, files, skipped } = buildVectrexCatalog(sources);

  mkdirSync(FILES, { recursive: true });
  const bulk: { key: string; file: string }[] = [];
  for (const [crc, data] of files) {
    const file = resolve(FILES, `${crc}.bin`);
    writeFileSync(file, data);
    bulk.push({ key: `library/vectrex/${crc}.bin`, file });
  }
  writeFileSync(resolve(OUT, 'vectrex-files.bulk.json'), JSON.stringify(bulk, null, 1));

  const json = JSON.stringify(catalog);
  const version = createHash('sha256').update(json).digest('hex').slice(0, 12);
  writeFileSync(resolve(OUT, 'vectrex-catalog.json'), json);
  writeFileSync(resolve(OUT, 'vectrex-catalog.json.gz'), gzipSync(Buffer.from(json), { level: 9 }));
  writeFileSync(resolve(OUT, 'vectrex-catalog-version.json'), JSON.stringify({ version }));

  const reasons = new Map<string, number>();
  for (const s of skipped) reasons.set(s.reason, (reasons.get(s.reason) ?? 0) + 1);
  console.log(`Vectrex: ${sources.length} images read → ${catalog.games.length} titles, ${files.size} files; version ${version}`);
  for (const [reason, n] of reasons) console.log(`  skipped ${n}: ${reason}`);
  for (const s of skipped.filter(s => s.reason !== 'bad dump with a good sibling')) console.log(`    ${s.fileName} — ${s.reason}`);
}

void main();
