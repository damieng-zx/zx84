/** What the library builders that read the 8bitdb catalogue share. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { unzip } from '../src/media/zip.ts';
import type { CatalogueTitle } from '../src/library/catalogue.ts';
import {
  downloadLibraryFile, linksElsewhere, type LibraryDocument, type LibraryFile, type LibraryProvider, type LibraryShot, type LibrarySources,
} from '../src/library/library-source.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function catalogueFolder(): string {
  const flag = process.argv.indexOf('--catalogue');
  if (flag >= 0) return resolve(process.argv[flag + 1] ?? '');
  // A worktree sits deeper than the checkout it belongs to, so look upwards.
  for (let dir = ROOT; dirname(dir) !== dir; dir = dirname(dir)) {
    if (existsSync(resolve(dir, '8bitdb', 'package.json'))) return resolve(dir, '8bitdb');
  }
  throw new Error('8bitdb was not found beside this repository: name its folder with --catalogue <path>');
}

export function readCatalogue(platform: string): CatalogueTitle[] {
  const shards = resolve(catalogueFolder(), 'out', 'shards', platform);
  if (!existsSync(shards)) throw new Error(`${shards} is missing: run "npm run compile" in 8bitdb`);
  return readdirSync(shards).filter(name => name.endsWith('.json.gz')).flatMap(name =>
    (JSON.parse(gunzipSync(readFileSync(resolve(shards, name))).toString('utf8')) as { titles: CatalogueTitle[] }).titles);
}

export async function download(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

/** Run `work` over `items`, a few at a time: archive.org is a shared service. */
export async function eachOf<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await work(item);
  }));
}

/** The images straight inside the zips that `sources` name, by the link to each.
 *  The path inside a zip is one segment of its URL, its slashes escaped too. */
export async function readZips(sources: LibrarySources, extensions: readonly string[]): Promise<Map<string, Uint8Array>> {
  const images = new Map<string, Uint8Array>();
  await Promise.all(Object.values(sources).map(async source => {
    for (const entry of await unzip(await download(source.url.slice(0, -1)), extensions)) {
      images.set(source.url + encodeURIComponent(entry.name), entry.data);
    }
  }));
  return images;
}

/** The image behind each address that `records` name, for a collection where the
 *  files are zips of their own. One that cannot be read is left out. */
export async function readImages(records: readonly CatalogueTitle[], extensions: readonly string[]): Promise<Map<string, Uint8Array>> {
  const images = new Map<string, Uint8Array>();
  const urls = records.flatMap(record => record.files).filter(file => file.verified).flatMap(file => [file.url, ...(file.parts ?? []).map(part => part.url)]);
  await eachOf([...new Set(urls)], async url => {
    try {
      const data = await download(url);
      const [image] = /\.zip$/i.test(url) ? await unzip(data, extensions) : [{ data }];
      if (image) images.set(url, image.data);
    } catch (error) { console.error(`  ${(error as Error).message}`); }
  });
  return images;
}

/** The titles with the pictures `library-shots.ts` has a record of. */
export function withShots<T extends { id: string }>(name: string, titles: readonly T[]): (T & { shots?: LibraryShot[] })[] {
  const file = resolve(ROOT, 'tools', 'title-shots', `${name}.json`);
  const record = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Record<string, Partial<Record<LibraryShot, unknown>>> : {};
  const known = new Set(titles.map(title => title.id));
  const strays = Object.keys(record).filter(id => !known.has(id));
  if (strays.length) console.log(`  pictures of no title: ${strays.join(', ')}`);
  return titles.map(title => {
    const shots = (['loading', 'running'] as const).filter(shot => record[title.id]?.[shot]);
    return shots.length ? { ...title, shots } : title;
  });
}

/** The Internet Archive as a library's provider; `page` shows the files there. */
export const internetArchive = (page: string): LibraryProvider => ({
  name: 'the Internet Archive',
  url: `https://archive.org/${page}`,
  removal: 'https://help.archive.org/help/how-do-i-request-to-remove-something-from-archive-org/',
});

/** Write the document, unless one of its `files` is not with its provider: the
 *  pane says that they all are. */
export function writeLibrary(
  name: string, library: LibraryDocument & { provider: LibraryProvider; titles: readonly unknown[] }, files: readonly LibraryFile[],
): void {
  const elsewhere = linksElsewhere(files, library.sources, library.provider);
  if (elsewhere.length) throw new Error(`Not hosted by ${library.provider.name}: ${elsewhere.join(', ')}`);
  const out = resolve(ROOT, 'tools', 'out');
  mkdirSync(out, { recursive: true });
  writeFileSync(resolve(out, `${name}.json`), JSON.stringify(library));
}

/** Fetch as the app's page would: every step of the way has to send the CORS
 *  header, or the browser refuses the response. Node does not ask for it. */
export async function fetchAsPage(url: string): Promise<Response> {
  const origin = 'https://zx84.com';
  for (let hops = 0; hops < 5; hops++) {
    const response = await fetch(url, { redirect: 'manual', headers: { Origin: origin } });
    const next = response.headers.get('location');
    const redirect = response.status >= 300 && response.status < 400 && next;
    if (!redirect && !response.ok) return response;
    const allowed = response.headers.get('access-control-allow-origin');
    if (allowed !== '*' && allowed !== origin) throw new Error(`a browser would refuse it: no CORS header from ${url}`);
    if (!redirect) return response;
    url = new URL(next, url).href;
  }
  throw new Error(`too many redirects: ${url}`);
}

/** With `--check`, download every file by every one of its links, and fail when
 *  one is not the image the library describes, or a browser could not have it. `--check 2/3` does the second of
 *  three parts, so that a long list can be checked in parts at the same time. */
export async function checkLinks(files: readonly LibraryFile[], sources: LibrarySources, extensions: readonly string[]): Promise<void> {
  const flag = process.argv.indexOf('--check');
  if (flag < 0) return;
  const [, part, of] = /^(\d+)\/(\d+)$/.exec(process.argv[flag + 1] ?? '') ?? [];
  const failed: string[] = [];
  // Every link by itself, so a dead first link cannot hide behind a good second.
  const links = files.flatMap(file => file.links.map(link => ({ ...file, links: [link] })))
    .filter((_, i) => !of || i % Number(of) === Number(part) - 1);
  await eachOf(links, async file => {
    try { await downloadLibraryFile(file, sources, extensions, fetchAsPage); }
    catch (error) { failed.push(`${file.links[0]}: ${(error as Error).message}`); }
  });
  console.log(`Links checked: ${links.length - failed.length} of ${links.length} good`);
  for (const line of failed) console.log(`  ${line}`);
  if (failed.length) process.exitCode = 1;
}
