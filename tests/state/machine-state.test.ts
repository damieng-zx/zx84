/**
 * machine-state — localStorage-backed model persistence.
 *
 * The signal modules under src/state/ are mostly thin createSignal wrappers
 * with no logic worth pinning down. The exception is machine-state, which
 * loads/validates/migrates the saved SpectrumModel at module-init time and
 * exposes saveModel() for writing it back. That's the only place where a
 * test can plausibly surface a bug, so this file focuses there.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

class MemStorage {
  private store = new Map<string, string>();
  throwOnSet = false;
  getItem(k: string): string | null { return this.store.has(k) ? this.store.get(k)! : null; }
  setItem(k: string, v: string): void {
    if (this.throwOnSet) throw new Error('QuotaExceededError');
    this.store.set(k, String(v));
  }
  removeItem(k: string): void { this.store.delete(k); }
  clear(): void { this.store.clear(); }
  get raw(): Map<string, string> { return this.store; }
}

let storage: MemStorage;

beforeEach(() => {
  storage = new MemStorage();
  (globalThis as any).localStorage = storage;
  vi.resetModules();
});

afterEach(() => {
  delete (globalThis as any).localStorage;
});

async function freshImport() {
  return await import('@/state/machine-state.ts');
}

describe('machine-state — model load/save', () => {
  // The first import of this file transforms the whole module graph it pulls in
  // (machine-state reaches the registry and, behind it, every machine), which
  // alone takes over three seconds; the 5-second default leaves no head room
  // once the suite runs its workers in parallel.
  it('defaults to 128k when nothing is stored', async () => {
    const m = await freshImport();
    expect(m.currentModel()).toBe('zx128k');
    // Default should not leak back into storage — the module reads, not writes.
    expect(storage.getItem('zx84-model')).toBeNull();
  }, 15_000);

  it('accepts every valid SpectrumModel string on load', async () => {
    for (const model of ['zx16k', 'zx48k', 'zx128k', 'zx128kplus2', 'zx128kplus2a', 'zx128kplus3']) {
      storage.clear();
      storage.setItem('zx84-model', model);
      vi.resetModules();
      const m = await freshImport();
      expect(m.currentModel()).toBe(model);
    }
  });

  it('accepts every model the registry registers', async () => {
    const { registry } = await import('@/machines/registry.ts');
    const m = await freshImport();
    for (const entry of registry) {
      for (const model of entry.models) {
        expect(m.isKnownModel(model), model).toBe(true);
      }
    }
  });

  it('restores a saved Lynx model instead of falling back to the Spectrum', async () => {
    storage.setItem('zx84-model', 'lynx128');
    const m = await freshImport();
    expect(m.currentModel()).toBe('lynx128');
    // A known model must not be treated as corrupt and cleared.
    expect(storage.getItem('zx84-model')).toBe('lynx128');
  });

  it('migrates legacy "+2a" to "zx128kplus2a" and writes it back to storage', async () => {
    storage.setItem('zx84-model', '+2a');
    const m = await freshImport();
    expect(m.currentModel()).toBe('zx128kplus2a');
    expect(storage.getItem('zx84-model')).toBe('zx128kplus2a');
  });

  it('migrates every pre-unification Spectrum id and writes the new id back to storage', async () => {
    const legacy: [string, string][] = [
      ['16k', 'zx16k'], ['48k', 'zx48k'], ['128k', 'zx128k'],
      ['+2', 'zx128kplus2'], ['+2A', 'zx128kplus2a'], ['+3', 'zx128kplus3'],
    ];
    for (const [old, current] of legacy) {
      storage.clear();
      storage.setItem('zx84-model', old);
      vi.resetModules();
      const m = await freshImport();
      expect(m.currentModel(), old).toBe(current);
      expect(storage.getItem('zx84-model'), old).toBe(current);
    }
  });

  it('rejects unknown values and falls back to default 128k', async () => {
    storage.setItem('zx84-model', 'pentagon');
    const m = await freshImport();
    expect(m.currentModel()).toBe('zx128k');
  });

  it('is case-sensitive on load (rejects "48K", "+3 ", etc.)', async () => {
    for (const bad of ['48K', '128K', '+2 ', ' +3', '']) {
      storage.clear();
      storage.setItem('zx84-model', bad);
      vi.resetModules();
      const m = await freshImport();
      expect(m.currentModel()).toBe('zx128k');
    }
  });

  it('clears an invalid entry from storage on load', async () => {
    storage.setItem('zx84-model', 'pentagon');
    await freshImport();
    expect(storage.getItem('zx84-model')).toBeNull();
  });

  it('saveModel writes the model under "zx84-model"', async () => {
    const m = await freshImport();
    m.saveModel('zx128kplus3');
    expect(storage.getItem('zx84-model')).toBe('zx128kplus3');
    m.saveModel('zx48k');
    expect(storage.getItem('zx84-model')).toBe('zx48k');
  });

  it('saveModel swallows localStorage exceptions (e.g. quota)', async () => {
    const m = await freshImport();
    storage.throwOnSet = true;
    expect(() => m.saveModel('zx128kplus3')).not.toThrow();
  });

  it('load swallows localStorage exceptions and falls back to default', async () => {
    // Replace getItem with a thrower before the module runs.
    (globalThis as any).localStorage = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => {},
    };
    const m = await freshImport();
    expect(m.currentModel()).toBe('zx128k');
  });

  it('survives the absence of localStorage entirely', async () => {
    delete (globalThis as any).localStorage;
    // loadSavedModel references localStorage inside a try/catch, so a missing
    // global should be treated the same as a thrown access error.
    const m = await freshImport();
    expect(m.currentModel()).toBe('zx128k');
    // saveModel must also not throw in this environment.
    expect(() => m.saveModel('zx48k')).not.toThrow();
  });
});

describe('machine-state — initial signal values', () => {
  it('boots in "stopped, not yet running" state', async () => {
    const m = await freshImport();
    expect(m.statusText()).toBe('Load a ROM to start');
    expect(m.emulationPaused()).toBe(false);
    expect(m.turboMode()).toBe(false);
    expect(m.romStatusText()).toBe('');
    expect(m.auxRomFailure('multiface')).toBe('');
    expect(m.auxRomFailure('vtx5000')).toBe('');
  });
});
