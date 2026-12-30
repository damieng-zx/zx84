/**
 * Fetching a published library catalogue: `<name>-catalog.json.gz` on zx84's file
 * host, with its version beside it in `<name>-catalog-version.json`. The copy in
 * IndexedDB is used while the version has not changed, or when there is no
 * network.
 */

import { dbLoad, dbSave, getSaved, setSaved } from '@/store/persistence.ts';
import { gunzip } from '@/utils/compress.ts';

export const LIBRARY_BASE = 'https://zx84files.bitsparse.com/library';

export const publishedCatalogUrl = (name: string): string => `${LIBRARY_BASE}/${name}-catalog.json.gz`;

async function remoteVersion(name: string): Promise<string> {
  try {
    const response = await fetch(`${LIBRARY_BASE}/${name}-catalog-version.json?_=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) return '';
    return String(((await response.json()) as { version?: string }).version ?? '');
  } catch { return ''; }
}

export async function fetchPublishedCatalog<T>(name: string): Promise<T> {
  const url = publishedCatalogUrl(name);
  const cacheKey = `${name}-game-catalog`;
  const versionKey = `${name}-catalog-version`;
  const published = await remoteVersion(name);
  let bytes = await dbLoad(cacheKey);
  const cached = !!bytes?.length;
  if (!cached || (published && published !== getSaved(versionKey, ''))) {
    try {
      const response = await fetch(published ? `${url}?v=${published}` : url, { cache: 'reload' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      bytes = new Uint8Array(await response.arrayBuffer());
      await dbSave(cacheKey, bytes).catch(() => {});
      if (published) setSaved(versionKey, published);
    } catch (error) {
      if (!cached) throw error;
    }
  }
  if (!bytes?.length) throw new Error(`No ${name} catalogue data`);
  const decoded = bytes[0] === 0x1f && bytes[1] === 0x8b ? await gunzip(bytes) : bytes;
  return JSON.parse(new TextDecoder().decode(decoded)) as T;
}
