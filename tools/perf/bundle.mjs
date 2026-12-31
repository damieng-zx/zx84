/** Measure the actual JS chunks emitted by pnpm exec vite build --manifest. */
import { existsSync, readFileSync, statSync } from 'node:fs';

const manifest = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'));
const js = Object.keys(manifest).filter(id => manifest[id].file.endsWith('.js'));

function brotliSize(file) {
  return statSync(existsSync(file + '.br') ? file + '.br' : file).size;
}

function measure(roots) {
  const files = new Set();
  function visit(id) {
    if (files.has(id)) return;
    files.add(id);
    for (const dep of manifest[id].imports ?? []) visit(dep);
  }
  roots.forEach(visit);
  let bytes = 0, brotliBytes = 0;
  for (const id of files) {
    const file = 'dist/' + manifest[id].file;
    bytes += statSync(file).size;
    brotliBytes += brotliSize(file);
  }
  return { files: files.size, bytes, brotliBytes };
}

// Compare equivalent machine JS + CSS payloads and check that unpacking
// restores each emitted file byte for byte, including multibyte characters.
function measurePack() {
  if (!existsSync('dist/offline.json')) return;
  const { assets, models, bytes, pack } = JSON.parse(readFileSync('dist/offline.json', 'utf8'));
  if (!pack) return;
  const expected = new Set(Object.values(models).flat().filter(url =>
    url.startsWith('/assets/') && /\.(js|css)$/.test(url) && !assets.includes(url)));
  const data = readFileSync('dist' + pack.url);
  let offset = 0, individual = 0;
  for (const url of pack.files) {
    if (!expected.delete(url)) throw new Error('Unexpected pack file ' + url);
    const end = offset + bytes[url];
    if (!data.subarray(offset, end).equals(readFileSync('dist' + url))) throw new Error('Pack mismatch ' + url);
    offset = end;
    individual += brotliSize('dist' + url);
  }
  if (offset !== data.length || expected.size) throw new Error('Pack does not cover the selected assets');
  return { files: pack.files.length, individualBrotliBytes: individual, packBrotliBytes: brotliSize('dist' + pack.url) };
}

// The entry contains Spectrum. Count the static imports of each additional
// machine once, excluding optional UI, firmware and non-JS assets.
const machines = js.filter(id => manifest[id].isDynamicEntry && /^src\/machines\/[^/]+\/[^/]+\.ts$/.test(id));
const entry = ['index.html'];
// Some families load two related boards together (e.g. MO5 and TO7/70).
const families = Object.groupBy(machines, id => id.split('/')[2]);
const startup = Object.values(families).map(ids => measure([...entry, ...ids]));
const summarize = key => {
  const values = startup.map(row => row[key]).sort((a, b) => a - b);
  return values.length ? { median: values[Math.floor(values.length / 2)], max: values.at(-1) } : null;
};
console.log(JSON.stringify({
  spectrum: measure(entry),
  apple1: measure([...entry, ...(families.apple1 ?? [])]),
  otherMachines: { families: startup.length, files: summarize('files'), brotliBytes: summarize('brotliBytes') },
  allMachines: measure([...entry, ...machines]),
  allJavaScript: measure(js),
  machinePack: measurePack(),
}, null, 2));
