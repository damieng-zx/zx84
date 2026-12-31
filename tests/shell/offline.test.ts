import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fileBytes, modelFiles, availableCopy, installedCopy, removeOffline, saveOffline, type OfflineManifest } from '@/shell/offline.ts';

const firmware = ['https://roms.example/one', 'https://roms.example/two'];
const release: OfflineManifest = {
  id: 'v1', version: '1.0', assets: ['/'],
  models: { one: ['/assets/pane.js', ...firmware], two: ['/assets/pane.js', firmware[1]], empty: ['/assets/keys.js'] },
  bytes: { '/': 1024, '/assets/pane.js': 150, '/assets/keys.js': 600, [firmware[0]]: 256, [firmware[1]]: 512 },
  optional: { [firmware[0]]: 'Optional firmware' },
};
const progress = () => {};
const unregister = vi.fn();
const network = vi.fn<(url: string) => Promise<Response>>();
const storage = new Map<string, Map<string, Response>>();

beforeEach(() => {
  storage.clear();
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('location', new URL('https://zx84.example/'));
  vi.stubGlobal('navigator', {
    locks: { request: (_: string, job: () => Promise<void>) => job() },
    serviceWorker: {
      register: vi.fn(), ready: Promise.resolve(),
      getRegistration: async () => ({
        active: { scriptURL: 'https://zx84.example/offline-worker.js' }, unregister,
      }),
    },
  });
  vi.stubGlobal('caches', {
    async open(name: string) {
      if (!storage.has(name)) storage.set(name, new Map());
      return { put: async (key: string, value: Response) => storage.get(name)!.set(key, value.clone()) };
    },
    async match(key: string, { cacheName }: { cacheName: string }) {
      return storage.get(cacheName)?.get(key)?.clone();
    },
    keys: async () => [...storage.keys()],
    delete: async (key: string) => storage.delete(key),
  });
  network.mockReset().mockImplementation(serve);
  vi.stubGlobal('fetch', network);
});

function serve(url: string) {
  return Promise.resolve(url === '/offline.json' ? Response.json(release) : new Response('bytes'));
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('checks for an update without fetching it or changing the active copy', async () => {
  const first = await saveOffline(release, ['one'], progress);
  network.mockClear().mockResolvedValueOnce(Response.json({ ...release, id: 'v2' }));
  expect((await availableCopy()).id).toBe('v2');
  expect(network.mock.calls.map(call => call[0])).toEqual(['/offline.json']);
  expect(await installedCopy()).toEqual(first);
});

it('keeps the last complete build if the server returns the SPA for a missing chunk', async () => {
  const first = await saveOffline(release, ['one'], progress);
  const names = [...storage.keys()];
  network.mockImplementation(async url => url.endsWith('.js')
    ? new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }) : serve(url));
  await expect(saveOffline({ ...release, id: 'v2' }, ['one'], progress)).rejects.toThrow('pane.js');
  expect(await installedCopy()).toEqual(first);
  expect([...storage.keys()]).toEqual(names);
});

it('reports unreachable firmware and retries only missing files on the same build', async () => {
  network.mockImplementation(async url => url === firmware[0] ? new Response('', { status: 404 }) : serve(url));
  const partial = await saveOffline(release, ['one'], progress);
  expect(partial.missing).toEqual([firmware[0]]);
  network.mockClear().mockImplementation(serve);
  const repaired = await saveOffline(release, ['one'], progress);
  expect(repaired.missing).toEqual([]);
  expect(network.mock.calls.map(call => call[0])).toEqual([firmware[0], '/offline.json']);
});

it('discards a mixed download if the deployment changes halfway through', async () => {
  await expect(saveOffline({ ...release, id: 'older' }, ['one'], progress)).rejects.toThrow('release changed');
  expect(await installedCopy()).toBeUndefined();
  expect(storage.size).toBe(0);
});

it('removes only offline data, leaving unrelated site caches untouched', async () => {
  storage.set('other-cache', new Map());
  await saveOffline(release, ['one'], progress);
  await removeOffline();
  expect(unregister).toHaveBeenCalledOnce();
  expect([...storage.keys()]).toEqual(['other-cache']);
});

it('does not publish a cancelled download or leave its staging cache behind', async () => {
  const controller = new AbortController();
  const cancelled = saveOffline(release, ['one'], done => {
    if (done === 1) controller.abort();
  }, controller.signal);
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  expect(storage.size).toBe(0);
});

it('counts overlapping files once for a group of models', () => {
  expect(fileBytes(release, modelFiles(release, ['one', 'two']))).toBe(918);
});

it('saves just the checked models and drops deselected files on a same-version change', async () => {
  await saveOffline(release, ['one'], progress);
  network.mockClear();
  const changed = await saveOffline(release, ['two'], progress);
  expect((await installedCopy())?.models).toEqual(['two']);
  expect([...storage.get(changed.name)!.keys()].sort()).toEqual(['/', '/assets/pane.js', '/offline.json', firmware[1]]);
  expect(network.mock.calls.map(call => call[0])).toEqual(['/offline.json']);
});

it('saves a cartridge-only model with no firmware downloads', async () => {
  await saveOffline(release, ['empty'], progress);
  expect(network.mock.calls.map(call => call[0])).toEqual(['/', '/assets/keys.js', '/offline.json']);
});

it('preserves the previous selection when a newly selected machine cannot boot', async () => {
  const first = await saveOffline(release, ['empty'], progress);
  network.mockImplementation(async url => url === firmware[1] ? new Response('', { status: 404 }) : serve(url));
  await expect(saveOffline(release, ['two'], progress)).rejects.toThrow('required files');
  expect(await installedCopy()).toEqual(first);
});
