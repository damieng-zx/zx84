/** Explicit offline snapshots. Only the pointer is replaced in place. User ROM
 * overrides, saves and settings stay in their usual, independent stores. */
const CONTROL = 'zx84-offline';
const ACTIVE = '/offline-active';
const PREFIX = 'zx84-offline-build-';
const WORKER = '/offline-worker.js';

export interface OfflineManifest {
  id: string;
  version: string;
  assets: string[];
  models: Record<string, string[]>;
  bytes: Record<string, number>;
  optional?: Record<string, string>;
  pack?: { url: string; integrity: string; files: string[] };
}

export interface OfflineCopy {
  id: string;
  version: string;
  name: string;
  models: string[];
  previous?: string;
  missing: string[];
}

/** The same union drives both the size display and the actual download. */
export function modelFiles(manifest: OfflineManifest, models: Iterable<string>): Set<string> {
  const files = new Set<string>();
  for (const model of models) for (const file of manifest.models[model] ?? []) files.add(file);
  return files;
}

export function fileBytes(manifest: OfflineManifest, files: Iterable<string>): number {
  let bytes = 0;
  for (const file of files) bytes += manifest.bytes[file];
  return bytes;
}

export async function installedCopy(): Promise<OfflineCopy | undefined> {
  const response = await caches.match(ACTIVE, { cacheName: CONTROL });
  if (!response) return;
  const copy: OfflineCopy = await response.json();
  if (await caches.match('/', { cacheName: copy.name })) return copy;
}

export async function savedManifest(copy: OfflineCopy): Promise<OfflineManifest | undefined> {
  return (await caches.match('/offline.json', { cacheName: copy.name }))?.json();
}

export async function availableCopy(): Promise<OfflineManifest> {
  const response = await fetch('/offline.json', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Cannot check for updates.');
  const manifest: OfflineManifest = await response.json();
  if (!manifest.id || !manifest.assets?.includes('/') || !manifest.models || !manifest.bytes)
    throw new Error('Invalid offline file list.');
  return manifest;
}

async function download(url: string, cancel?: AbortSignal, integrity?: string): Promise<Response> {
  const timeout = AbortSignal.timeout(30000);
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
  const response = await fetch(url, { cache: 'no-store', signal, integrity });
  if (!response.ok || response.status === 206) throw new Error(`HTTP ${response.status}`);
  // An SPA fallback can return a successful HTML page for a missing chunk or ROM.
  if (url !== '/' && response.headers.get('content-type')?.includes('text/html'))
    throw new Error('Unexpected HTML');
  return response;
}

// Share one request across workers. Start it only on a cache miss so a
// same-release repair of missing firmware needn't fetch any code.
function createDownloader(manifest: OfflineManifest, models: string[], signal?: AbortSignal) {
  const pack = manifest.pack;
  if (!pack || new Set(models).size !== Object.keys(manifest.models).length)
    return (url: string) => download(url, signal);

  const offsets = new Map<string, number>();
  let size = 0;
  for (const file of pack.files) {
    offsets.set(file, size);
    size += manifest.bytes[file];
  }
  const fetchPack = async () => {
    const response = await download(pack.url, signal, pack.integrity);
    const blob = await response.blob();
    if (blob.size !== size) throw new Error('Incomplete offline pack.');
    return blob;
  };
  let pending: Promise<Blob> | undefined;
  return async (url: string) => {
    const start = offsets.get(url);
    if (start === undefined) return download(url, signal);
    const blob = await (pending ??= fetchPack());
    const type = url.endsWith('.css') ? 'text/css' : 'text/javascript';
    return new Response(blob.slice(start, start + manifest.bytes[url], type));
  };
}

async function prune(keep: string[]) {
  for (const key of await caches.keys()) {
    if (key.startsWith(PREFIX) && !keep.includes(key)) await caches.delete(key);
  }
}

export async function saveOffline(
  manifest: OfflineManifest, models: string[], progress: (completed: number, total: number) => void,
  signal?: AbortSignal,
): Promise<OfflineCopy> {
  if (!models.length || models.some(model => !manifest.models[model])) throw new Error('Choose a machine.');
  return navigator.locks.request(CONTROL, async () => {
    const current = await installedCopy();
    const name = PREFIX + crypto.randomUUID();
    const missing: string[] = [];
    const copy: OfflineCopy = {
      id: manifest.id, version: manifest.version, models, name, missing,
      previous: current?.id === manifest.id ? current.previous : current?.name,
    };
    // Remove abandoned staging areas from interrupted downloads.
    await prune([current?.name ?? '', current?.previous ?? '']);
    const stage = await caches.open(name);
    try {
      const urls = [...new Set([...manifest.assets, ...modelFiles(manifest, models)])];
      const fetchFile = createDownloader(manifest, models, signal);
      let next = 0, completed = 0;
      let failure: Error | undefined;
      progress(0, urls.length);
      // Bound network and memory use. Wait for in-flight writes before cleanup.
      async function consume() {
        while (!failure && !signal?.aborted && next < urls.length) {
          const i = next++;
          const url = urls[i];
          try {
            const cached = current?.id === manifest.id
              ? await caches.match(url, { cacheName: current.name }) : undefined;
            let response: Response;
            try {
              response = cached ?? await fetchFile(url);
            } catch (error) {
              if (url.startsWith('/')) throw error;
              // An external firmware host may be unavailable. Reuse a known
              // copy for this URL when possible, otherwise report it for retry.
              const previous = current && await caches.match(url, { cacheName: current.name });
              if (!previous) {
                missing.push(url);
                progress(++completed, urls.length);
                continue;
              }
              response = previous;
            }
            await stage.put(url, response);
            progress(++completed, urls.length);
          } catch (error) {
            failure = new Error(`Could not save ${url} (${error}).`);
          }
        }
      }
      await Promise.all(Array.from({ length: 6 }, consume));
      signal?.throwIfAborted();
      if (failure) throw failure;
      if (missing.some(url => !manifest.optional?.[url])) {
        throw new Error('Some required files are unavailable. Please try again.');
      }
      if ((await availableCopy()).id !== manifest.id) throw new Error('The release changed. Please retry.');
      await stage.put('/offline.json', Response.json(manifest));
      await navigator.serviceWorker.register(WORKER, { scope: '/' });
      await navigator.serviceWorker.ready;
      signal?.throwIfAborted();
      const control = await caches.open(CONTROL);
      await control.put(ACTIVE, Response.json(copy));
    } catch (error) {
      await caches.delete(name);
      throw error;
    }
    await prune([name, copy.previous ?? '']).catch(() => {});
    return copy;
  });
}

export async function removeOffline(): Promise<void> {
  if (!('caches' in window) || !navigator.serviceWorker || !navigator.locks) return;
  await navigator.locks.request(CONTROL, async () => {
    const registration = await navigator.serviceWorker.getRegistration('/');
    if (registration?.active?.scriptURL === new URL(WORKER, location.href).href)
      await registration.unregister();
    await caches.delete(CONTROL);
    await prune([]);
  });
}
