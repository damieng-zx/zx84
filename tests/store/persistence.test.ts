/**
 * store/persistence — localStorage + IndexedDB orchestration.
 *
 * The functions in src/store/persistence.ts are mostly thin wrappers around
 * browser storage APIs, but the orchestration between LS (which holds the
 * filename) and IDB (which holds the bytes) carries real logic: when do we
 * skip restoration, when do we clear which side, etc. These tests probe that
 * orchestration and the surrounding error swallowing without rubber-stamping
 * the implementation.
 *
 * IndexedDB is mocked in-process. The mock is the minimal surface the
 * persistence layer uses (open / transaction / objectStore / put / get).
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// ─────────────────────────────────────────────────────────────────────────
// LocalStorage mock
// ─────────────────────────────────────────────────────────────────────────

class MemStorage {
  store = new Map<string, string>();
  throwOnGet = false;
  throwOnSet = false;
  throwOnRemove = false;
  getItem(k: string): string | null {
    if (this.throwOnGet) throw new Error('SecurityError');
    return this.store.has(k) ? this.store.get(k)! : null;
  }
  setItem(k: string, v: string): void {
    if (this.throwOnSet) throw new Error('QuotaExceededError');
    this.store.set(k, String(v));
  }
  removeItem(k: string): void {
    if (this.throwOnRemove) throw new Error('SecurityError');
    this.store.delete(k);
  }
  clear(): void { this.store.clear(); }
}

// ─────────────────────────────────────────────────────────────────────────
// Minimal IndexedDB mock — only the surface persistence.ts touches.
// One named store ('roms'), in-memory key→Uint8Array, async via microtask.
// ─────────────────────────────────────────────────────────────────────────

interface MemRequest<T> {
  result?: T;
  error?: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded?: (() => void) | null;
}

function fireAsync<T>(req: MemRequest<T>, ok: boolean): void {
  queueMicrotask(() => {
    if (ok && req.onsuccess) req.onsuccess();
    else if (!ok && req.onerror) req.onerror();
  });
}

class MemDB {
  store = new Map<string, Uint8Array>();
  closed = false;
  closeCount = 0;
  failTransaction = false;
  failPutKey: string | null = null;
  failGetKey: string | null = null;

  close(): void {
    this.closed = true;
    this.closeCount++;
  }

  createObjectStore(_name: string): void {
    // no-op — single global store
  }

  transaction(_name: string, _mode: string) {
    const db = this;
    if (db.failTransaction) {
      const tx: any = { oncomplete: null, onerror: null, error: new Error('TxAborted') };
      queueMicrotask(() => tx.onerror?.());
      tx.objectStore = () => ({ put: () => {}, get: () => ({ onsuccess: null, onerror: null }) });
      return tx;
    }
    const tx: any = { oncomplete: null, onerror: null, error: null };
    let pendingError = false;
    tx.objectStore = () => ({
      put(value: Uint8Array, key: string) {
        if (db.failPutKey === key) { pendingError = true; tx.error = new Error('PutFailed'); return; }
        db.store.set(key, value);
      },
      delete(key: string) { db.store.delete(key); },
      get(key: string) {
        const req: MemRequest<Uint8Array | undefined> = { onsuccess: null, onerror: null };
        if (db.failGetKey === key) {
          req.error = new Error('GetFailed');
          fireAsync(req, false);
        } else {
          req.result = db.store.get(key); // undefined if missing — matches real IDB
          fireAsync(req, true);
        }
        return req;
      },
    });
    queueMicrotask(() => {
      if (pendingError) tx.onerror?.();
      else tx.oncomplete?.();
    });
    return tx;
  }
}

let memDB: MemDB;
let storage: MemStorage;
let failOpen = false;

function installIDB() {
  (globalThis as any).indexedDB = {
    open(_name: string, _version: number) {
      const req: MemRequest<MemDB> = { onsuccess: null, onerror: null, onupgradeneeded: null };
      if (failOpen) {
        req.error = new Error('OpenFailed');
        fireAsync(req, false);
      } else {
        req.result = memDB;
        // Fire upgradeneeded first (synchronously after caller attaches handlers)
        queueMicrotask(() => {
          req.onupgradeneeded?.();
          req.onsuccess?.();
        });
      }
      return req;
    },
  };
}

beforeEach(() => {
  storage = new MemStorage();
  memDB = new MemDB();
  failOpen = false;
  (globalThis as any).localStorage = storage;
  installIDB();
  vi.resetModules();
});

afterEach(() => {
  delete (globalThis as any).localStorage;
  delete (globalThis as any).indexedDB;
});

async function load() {
  return await import('@/store/persistence.ts');
}

// ─────────────────────────────────────────────────────────────────────────
// localStorage helpers
// ─────────────────────────────────────────────────────────────────────────

describe('getSaved / setSaved', () => {
  it('namespaces every key under the "zx84-" prefix', async () => {
    const p = await load();
    p.setSaved('foo', 'bar');
    expect(storage.store.get('zx84-foo')).toBe('bar');
    expect(p.getSaved('foo', 'fallback')).toBe('bar');
  });

  it('returns the fallback when the key is missing', async () => {
    const p = await load();
    expect(p.getSaved('absent', 'fallback')).toBe('fallback');
  });

  it('returns the fallback when localStorage.getItem throws', async () => {
    const p = await load();
    storage.throwOnGet = true;
    expect(p.getSaved('foo', 'fallback')).toBe('fallback');
  });

  it('swallows quota/security errors in setSaved', async () => {
    const p = await load();
    storage.throwOnSet = true;
    expect(() => p.setSaved('foo', 'bar')).not.toThrow();
  });

  // Documenting an edge in the current contract: a stored empty string is
  // NOT replaced by the fallback. Several signals use '' as their natural
  // default (fontName), so the fallback only fires when the key is absent.
  // Pinned so a future "be helpful, treat empty as missing" change is a
  // deliberate decision rather than an accident.
  it('treats a stored empty string as the value, not as missing', async () => {
    const p = await load();
    storage.store.set('zx84-font', '');
    expect(p.getSaved('font', 'JetBrains')).toBe('');
  });
});

// ─────────────────────────────────────────────────────────────────────────
// IndexedDB primitives
// ─────────────────────────────────────────────────────────────────────────

describe('dbSave / dbLoad', () => {
  it('openDB failure causes dbSave to reject (IDB unavailable)', async () => {
    const p = await load();
    failOpen = true;
    // persistLastFile swallows the error — the important thing is it doesn't throw.
    await expect(p.persistLastFile(new Uint8Array([1]), 'x.sna')).resolves.toBeUndefined();
    // dbSave itself should reject when openDB fails.
    await expect(p.dbSave('key', new Uint8Array([1]))).rejects.toBeDefined();
  });

  it('round-trips a Uint8Array under a string key', async () => {
    const p = await load();
    const data = new Uint8Array([0xDE, 0xAD, 0xBE, 0xEF]);
    await p.dbSave('blob', data);
    const back = await p.dbLoad('blob');
    expect(back).not.toBeNull();
    expect(Array.from(back!)).toEqual([0xDE, 0xAD, 0xBE, 0xEF]);
  });

  it('returns null for a missing key', async () => {
    const p = await load();
    expect(await p.dbLoad('never-saved')).toBeNull();
  });

  it('closes the database connection after each operation', async () => {
    const p = await load();
    await p.dbSave('a', new Uint8Array([1]));
    await p.dbLoad('a');
    await p.dbLoad('missing');
    expect(memDB.closeCount).toBe(3);
  });

  it('rejects when the put transaction errors', async () => {
    const p = await load();
    memDB.failPutKey = 'doomed';
    await expect(p.dbSave('doomed', new Uint8Array([1]))).rejects.toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// last-file orchestration
// ─────────────────────────────────────────────────────────────────────────

describe('persistLastFile / restoreLastFile / clearLastFile', () => {
  it('round-trips data plus filename', async () => {
    const p = await load();
    await p.persistLastFile(new Uint8Array([1, 2, 3]), 'game.sna');
    const r = await p.restoreLastFile();
    expect(r).not.toBeNull();
    expect(r!.name).toBe('game.sna');
    expect(Array.from(r!.data)).toEqual([1, 2, 3]);
  });

  it('returns null when the filename is missing (skips the IDB roundtrip)', async () => {
    const p = await load();
    // Pre-populate IDB but not LS — restore must not see the orphaned blob.
    await p.dbSave('last-file', new Uint8Array([9, 9, 9]));
    expect(await p.restoreLastFile()).toBeNull();
  });

  it('returns null when LS has the filename but IDB lost the blob', async () => {
    const p = await load();
    storage.store.set('zx84-last-file', 'orphan.sna');
    expect(await p.restoreLastFile()).toBeNull();
  });

  it('silently swallows persist failures (caller has no way to know it failed)', async () => {
    // This is the current contract: if IDB write fails or LS write throws,
    // the user thinks their last file was remembered but it wasn't. Pinned
    // so any future change to surface this failure is deliberate.
    const p = await load();
    memDB.failPutKey = 'last-file';
    await expect(p.persistLastFile(new Uint8Array([1]), 'x.sna')).resolves.toBeUndefined();
    // LS still untouched because the failure happens before the LS write.
    expect(storage.store.get('zx84-last-file')).toBeUndefined();
  });

  it('restoreLastFile returns null when dbLoad throws (IDB error)', async () => {
    const p = await load();
    storage.store.set('zx84-last-file', 'game.sna');
    memDB.failGetKey = 'last-file';
    expect(await p.restoreLastFile()).toBeNull();
  });

  // SMELL: clearLastFile only removes the LS entry; the IDB blob is leaked.
  // Compare with clearTape/clearDisk which at least attempt to wipe IDB.
  // Pinned as a regression test for any future cleanup that decides to be
  // consistent with the other clear* functions.
  it('clearLastFile removes the filename but does NOT clear the IDB blob', async () => {
    const p = await load();
    await p.persistLastFile(new Uint8Array([1, 2, 3]), 'g.sna');
    p.clearLastFile();
    expect(storage.store.has('zx84-last-file')).toBe(false);
    // Blob is still there:
    expect(memDB.store.get('last-file')).toBeDefined();
  });
});

// ─────────────────────────────────────────────────────────────────────────
// tape persistence
// ─────────────────────────────────────────────────────────────────────────

describe('persistTape / restoreTape / clearTape', () => {
  it('round-trips a tape image, keyed per platform', async () => {
    const p = await load();
    await p.persistTape('spectrum', new Uint8Array([0xAA, 0xBB]), 'game.tap');
    const r = await p.restoreTape('spectrum');
    expect(r!.name).toBe('game.tap');
    expect(Array.from(r!.data)).toEqual([0xAA, 0xBB]);
    // A different platform key has no tape → isolated.
    expect(await p.restoreTape('msx')).toBeNull();
  });

  it('clearTape removes the LS filename', async () => {
    const p = await load();
    await p.persistTape('spectrum', new Uint8Array([1]), 'g.tap');
    p.clearTape('spectrum');
    expect(storage.store.has('zx84-tape-spectrum-file')).toBe(false);
  });

  it('returns null after clearTape (LS removal gates the restore)', async () => {
    const p = await load();
    await p.persistTape('spectrum', new Uint8Array([1]), 'g.tap');
    p.clearTape('spectrum');
    // microtask: let the async empty-array IDB write settle
    await new Promise(r => queueMicrotask(() => r(null)));
    expect(await p.restoreTape('spectrum')).toBeNull();
  });

  it('restoreTape returns null when dbLoad throws (IDB error)', async () => {
    const p = await load();
    storage.store.set('zx84-tape-spectrum-file', 'game.tap');
    memDB.failGetKey = 'tape-spectrum-file';
    expect(await p.restoreTape('spectrum')).toBeNull();
  });

  it('clearTape swallows a dbSave failure without crashing', async () => {
    const p = await load();
    await p.persistTape('spectrum', new Uint8Array([1]), 'g.tap');
    memDB.failPutKey = 'tape-spectrum-file';
    p.clearTape('spectrum');
    // Let the rejected dbSave microtask settle — the .catch(() => {}) must not throw.
    await new Promise(r => queueMicrotask(() => r(null)));
    expect(storage.store.has('zx84-tape-spectrum-file')).toBe(false); // LS still cleared
  });
});

// ─────────────────────────────────────────────────────────────────────────
// disk persistence + the tape/disk asymmetry
// ─────────────────────────────────────────────────────────────────────────

describe('persistDisk / restoreDisk / clearDisk', () => {
  it('isolates all built-in drives from other families and the +D', async () => {
    const p = await load();
    await p.persistDisk(0, new Uint8Array([1]), 'spectrum.dsk', 'spectrum');
    await p.persistDisk(0, new Uint8Array([3]), 'lynx.ldf', 'lynx');
    await p.persistDisk(2, new Uint8Array([4]), 'lynx-c.ldf', 'lynx');
    await p.persistPlusDDisk(0, new Uint8Array([5]), 'plusd.mgt');
    expect((await p.restoreDisk(0, 'spectrum'))?.data).toEqual(new Uint8Array([1]));
    expect((await p.restoreDisk(0, 'lynx'))?.data).toEqual(new Uint8Array([3]));
    expect((await p.restoreDisk(2, 'lynx'))?.data).toEqual(new Uint8Array([4]));
    expect((await p.restorePlusDDisk(0))?.data).toEqual(new Uint8Array([5]));
  });

  it('migrates Lynx C without claiming the +D image in D', async () => {
    const p = await load();
    storage.setItem('zx84-disk-c-file', 'lynx.ldf');
    memDB.store.set('disk-c-file', new Uint8Array([3]));
    await p.persistPlusDDisk(1, new Uint8Array([4]), 'plusd.mgt');
    await p.migrateDiskStorage();
    expect((await p.restoreDisk(2, 'lynx'))?.data).toEqual(new Uint8Array([3]));
    expect(await p.restorePlusDDisk(0)).toBeNull();
    expect((await p.restorePlusDDisk(1))?.name).toBe('plusd.mgt');
  });

  it('keeps the legacy image when migration fails and preserves newer mounted media', async () => {
    const p = await load();
    storage.setItem('zx84-disk-a-file', 'lynx.ldf');
    memDB.store.set('disk-a-file', new Uint8Array([1]));
    memDB.failPutKey = 'disk-lynx-builtin-a-file';
    await p.migrateDiskStorage();
    expect(storage.getItem('zx84-disk-a-file')).toBe('lynx.ldf');
    memDB.failPutKey = null;
    await p.persistDisk(0, new Uint8Array([9]), 'new.ldf', 'lynx');
    await p.migrateDiskStorage();
    expect((await p.restoreDisk(0, 'lynx'))?.data).toEqual(new Uint8Array([9]));
    expect(storage.getItem('zx84-disk-a-file')).toBeNull();
  });

  it('unit 0 and unit 1 use distinct keys (suffix a vs b)', async () => {
    const p = await load();
    await p.persistDisk(0, new Uint8Array([1]), 'A.dsk');
    await p.persistDisk(1, new Uint8Array([2]), 'B.dsk');
    expect(storage.store.get('zx84-disk-a-file')).toBe('A.dsk');
    expect(storage.store.get('zx84-disk-b-file')).toBe('B.dsk');
    expect(memDB.store.get('disk-a-file')).toBeDefined();
    expect(memDB.store.get('disk-b-file')).toBeDefined();
  });

  it('returns null when the disk filename is missing (skips the IDB roundtrip)', async () => {
    const p = await load();
    // IDB has data but no LS entry — restore must not see the orphaned blob.
    await p.dbSave('disk-a-file', new Uint8Array([1, 2]));
    expect(await p.restoreDisk(0)).toBeNull();
  });

  it('round-trips disk images for both drive units', async () => {
    const p = await load();
    await p.persistDisk(0, new Uint8Array([0xAA, 0xBB]), 'A.dsk');
    await p.persistDisk(1, new Uint8Array([0xCC, 0xDD]), 'B.dsk');
    const a = await p.restoreDisk(0);
    const b = await p.restoreDisk(1);
    expect(a).not.toBeNull();
    expect(a!.name).toBe('A.dsk');
    expect(Array.from(a!.data)).toEqual([0xAA, 0xBB]);
    expect(b).not.toBeNull();
    expect(b!.name).toBe('B.dsk');
    expect(Array.from(b!.data)).toEqual([0xCC, 0xDD]);
  });

  it('restoreDisk returns null when the stored blob is empty (post-clear sentinel)', async () => {
    // clearDisk writes an empty Uint8Array to IDB as a soft-delete. restoreDisk
    // must treat that as "no disk", not as "a zero-byte disk".
    const p = await load();
    await p.persistDisk(0, new Uint8Array([1, 2]), 'A.dsk');
    p.clearDisk(0);
    // Force the sentinel-but-name-present state: re-add the LS filename so
    // the early `!name` check doesn't short-circuit. This proves the empty-
    // array branch in restoreDisk is what actually rejects.
    storage.store.set('zx84-disk-a-file', 'A.dsk');
    await new Promise(r => queueMicrotask(() => r(null)));
    expect(await p.restoreDisk(0)).toBeNull();
  });

  it('clearDisk unit 1 removes the B-drive LS filename', async () => {
    const p = await load();
    await p.persistDisk(1, new Uint8Array([1]), 'B.dsk');
    p.clearDisk(1);
    expect(storage.store.has('zx84-disk-b-file')).toBe(false);
  });

  it('restoreDisk returns null when dbLoad throws (IDB error)', async () => {
    const p = await load();
    storage.store.set('zx84-disk-a-file', 'A.dsk');
    memDB.failGetKey = 'disk-a-file';
    expect(await p.restoreDisk(0)).toBeNull();
  });

  it('clearDisk swallows a dbSave failure without crashing', async () => {
    const p = await load();
    await p.persistDisk(0, new Uint8Array([1]), 'A.dsk');
    memDB.failPutKey = 'disk-a-file';
    p.clearDisk(0);
    await new Promise(r => queueMicrotask(() => r(null)));
    expect(storage.store.has('zx84-disk-a-file')).toBe(false);
  });

  it('restoreTape returns null when the stored blob is empty (matches restoreDisk)', async () => {
    const p = await load();
    await p.persistTape('spectrum', new Uint8Array(0), 'empty.tap');
    expect(await p.restoreTape('spectrum')).toBeNull();
  });
});

describe('persistPlusDDisk / restorePlusDDisk / clearPlusDDisk (MGT +D C:/D:)', () => {
  it('uses suffix c/d, distinct from the main FDC a/b keys', async () => {
    const p = await load();
    await p.persistPlusDDisk(0, new Uint8Array([1]), 'C.mgt');
    await p.persistPlusDDisk(1, new Uint8Array([2]), 'D.mgt');
    expect(storage.store.get('zx84-disk-c-file')).toBe('C.mgt');
    expect(storage.store.get('zx84-disk-d-file')).toBe('D.mgt');
    expect(memDB.store.get('disk-c-file')).toBeDefined();
    expect(memDB.store.get('disk-d-file')).toBeDefined();
  });

  it('does not collide with main-FDC unit 0/1 (a +D C: and a main A: coexist)', async () => {
    const p = await load();
    await p.persistDisk(0, new Uint8Array([0xAA]), 'A.dsk');
    await p.persistPlusDDisk(0, new Uint8Array([0xCC]), 'C.mgt');
    const a = await p.restoreDisk(0);
    const c = await p.restorePlusDDisk(0);
    expect(a!.name).toBe('A.dsk');
    expect(Array.from(a!.data)).toEqual([0xAA]);
    expect(c!.name).toBe('C.mgt');
    expect(Array.from(c!.data)).toEqual([0xCC]);
  });

  it('round-trips both +D units', async () => {
    const p = await load();
    await p.persistPlusDDisk(0, new Uint8Array([0x11, 0x22]), 'C.mgt');
    await p.persistPlusDDisk(1, new Uint8Array([0x33, 0x44]), 'D.img');
    const c = await p.restorePlusDDisk(0);
    const d = await p.restorePlusDDisk(1);
    expect(c!.name).toBe('C.mgt');
    expect(Array.from(c!.data)).toEqual([0x11, 0x22]);
    expect(d!.name).toBe('D.img');
    expect(Array.from(d!.data)).toEqual([0x33, 0x44]);
  });

  it('clearPlusDDisk removes the LS filename so the next restore skips it', async () => {
    const p = await load();
    await p.persistPlusDDisk(1, new Uint8Array([1]), 'D.mgt');
    p.clearPlusDDisk(1);
    expect(storage.store.has('zx84-disk-d-file')).toBe(false);
    expect(await p.restorePlusDDisk(1)).toBeNull();
  });
});

describe('migrateModelIds (Spectrum ids unified under a zx prefix)', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);

  it('moves a stored ROM, its pages and its labels to the new ids, locale suffixes included', async () => {
    memDB.store.set('rom-48k', bytes(1));
    memDB.store.set('rom-128k-page1', bytes(2));
    memDB.store.set('rom-+2A-es', bytes(3));
    memDB.store.set('rom-+3-page3', bytes(4));
    storage.setItem('zx84-rom-label-48k', 'my48.rom');
    storage.setItem('zx84-rom-label-128k-page1', 'basic.rom');
    const p = await load();
    await p.migrateModelIds();
    expect(memDB.store.get('rom-zx48k')).toEqual(bytes(1));
    expect(memDB.store.get('rom-zx128k-page1')).toEqual(bytes(2));
    expect(memDB.store.get('rom-zx128kplus2a-es')).toEqual(bytes(3));
    expect(memDB.store.get('rom-zx128kplus3-page3')).toEqual(bytes(4));
    expect(storage.getItem('zx84-rom-label-zx48k')).toBe('my48.rom');
    expect(storage.getItem('zx84-rom-label-zx128k-page1')).toBe('basic.rom');
    // Nothing left behind under the old ids.
    expect([...memDB.store.keys()].filter(k => /^rom-(16k|48k|128k|\+)/.test(k))).toEqual([]);
    expect(storage.getItem('zx84-rom-label-48k')).toBeNull();
    expect(storage.getItem('zx84-rom-label-128k-page1')).toBeNull();
  });

  it('never overwrites a ROM already stored under the new id', async () => {
    memDB.store.set('rom-48k', bytes(1));
    memDB.store.set('rom-zx48k', bytes(9));
    storage.setItem('zx84-rom-label-48k', 'old.rom');
    storage.setItem('zx84-rom-label-zx48k', 'new.rom');
    const p = await load();
    await p.migrateModelIds();
    expect(memDB.store.get('rom-zx48k')).toEqual(bytes(9));
    expect(storage.getItem('zx84-rom-label-zx48k')).toBe('new.rom');
    expect(memDB.store.has('rom-48k')).toBe(false);
  });

  it('leaves ROMs of other machines alone', async () => {
    memDB.store.set('rom-cpc6128', bytes(5));
    memDB.store.set('rom-hx-10', bytes(6));
    const p = await load();
    await p.migrateModelIds();
    expect(memDB.store.get('rom-cpc6128')).toEqual(bytes(5));
    expect(memDB.store.get('rom-hx-10')).toEqual(bytes(6));
  });

  it('runs once: a ROM stored under an old id afterwards is not touched', async () => {
    const p = await load();
    await p.migrateModelIds();
    memDB.store.set('rom-48k', bytes(7));
    await p.migrateModelIds();
    expect(memDB.store.get('rom-48k')).toEqual(bytes(7));
    expect(memDB.store.has('rom-zx48k')).toBe(false);
  });

  it('keeps the old record and retries next start when the copy fails', async () => {
    memDB.store.set('rom-48k', bytes(1));
    memDB.failPutKey = 'rom-zx48k';
    const p = await load();
    await p.migrateModelIds();
    expect(memDB.store.get('rom-48k')).toEqual(bytes(1));
    memDB.failPutKey = null;
    await p.migrateModelIds();
    expect(memDB.store.get('rom-zx48k')).toEqual(bytes(1));
    expect(memDB.store.has('rom-48k')).toBe(false);
  });
});

describe('migrateBbcRomSockets (BASIC moved from socket 15 to 12)', () => {
  const bytes = (...b: number[]) => new Uint8Array(b);

  it('swaps the images and labels of 12 and 15 on the Model A and B, once', async () => {
    memDB.store.set('rom-bbc-b-sideways-15', bytes(15));        // a replacement BASIC
    memDB.store.set('rom-bbc-b-sideways-12', bytes(12));        // a ROM beside it
    memDB.store.set('rom-bbc-a-sideways-15', bytes(1));
    memDB.store.set('rom-bbc-b-sideways-14', bytes(14));
    memDB.store.set('rom-bbc-b-plus-sideways-15', bytes(9));
    storage.setItem('zx84-rom-label-bbc-b-sideways-15', 'basic4.rom');
    storage.setItem('zx84-rom-label-bbc-a-sideways-15', 'basic1.rom');
    const p = await load();
    for (let start = 0; start < 2; start++) {
      await p.migrateBbcRomSockets();
      expect(memDB.store.get('rom-bbc-b-sideways-12')).toEqual(bytes(15));
      expect(memDB.store.get('rom-bbc-b-sideways-15')).toEqual(bytes(12));
      expect(memDB.store.get('rom-bbc-a-sideways-12')).toEqual(bytes(1));
      expect(memDB.store.has('rom-bbc-a-sideways-15')).toBe(false);
      expect(memDB.store.get('rom-bbc-b-sideways-14')).toEqual(bytes(14));
      expect(memDB.store.get('rom-bbc-b-plus-sideways-15')).toEqual(bytes(9));
      expect(storage.getItem('zx84-rom-label-bbc-b-sideways-12')).toBe('basic4.rom');
      expect(storage.getItem('zx84-rom-label-bbc-b-sideways-15')).toBeNull();
      expect(storage.getItem('zx84-rom-label-bbc-a-sideways-12')).toBe('basic1.rom');
    }
  });

  it('loses neither image when a write fails, and swaps them at the next start', async () => {
    memDB.store.set('rom-bbc-b-sideways-12', bytes(12));
    memDB.store.set('rom-bbc-b-sideways-15', bytes(15));
    memDB.failPutKey = 'rom-bbc-b-sideways-15';
    const p = await load();
    await p.migrateBbcRomSockets();
    expect(memDB.store.get('rom-bbc-b-sideways-12')).toEqual(bytes(12));
    expect(memDB.store.get('rom-bbc-b-sideways-15')).toEqual(bytes(15));
    memDB.failPutKey = null;
    await p.migrateBbcRomSockets();
    expect(memDB.store.get('rom-bbc-b-sideways-12')).toEqual(bytes(15));
    expect(memDB.store.get('rom-bbc-b-sideways-15')).toEqual(bytes(12));
  });
});
