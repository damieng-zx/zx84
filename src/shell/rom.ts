/**
 * Shell ROM orchestration: system-ROM fetch/cache/persist, the ROM-pane info
 * signals, per-model system-ROM overrides, and the generic peripheral-ROM
 * fulfiller (each machine declares WHICH ROMs via AuxRomRequest; the shell owns
 * the fetch/IndexedDB-cache/status/failure-signal mechanics).
 *
 * The fetch/cache/persist machinery is the shared ROMManager; this module is the
 * glue between it and the shell's state signals + the active machine.
 */

import type { AuxRomRequest, MachineLocale } from '@/machines/machine.ts';
import {
  type SpectrumModel, type MachineModel,
  romPageSlotCount, romSlotSize, romSlotOffset,
} from '@/models.ts';
import { registry } from '@/machines/registry.ts';
import { resolveRomSource, type RomPage } from '@/managers/rom-manager.ts';
import { dbSave, dbLoad } from '@/store/persistence.ts';
import {
  currentModel as currentModelValue, currentLocale as currentLocaleValue,
  setCurrentModel, saveModel,
  setRomSlots,
  setSidewaysRomSlots,
  setCartridgeName,
  setAuxRomFailure,
} from '@/state/machine-state.ts';
import {
  romManager, machine, setRomData,
  setStatus, setRomStatus, effectiveROMModel, effectiveROMKey,
} from '@/shell/context.ts';
import { createMachine, switchModel } from '@/shell/lifecycle.ts';

// Re-export ROMEntry type for compatibility
export type { ROMEntry } from '@/managers/rom-manager.ts';

/** Persist a ROM to cache and storage (delegates to ROMManager) */
export async function persistROM(key: string, data: Uint8Array, label: string): Promise<void> {
  await romManager.persistROM(key, data, label);
}

/** Restore a ROM from cache (delegates to ROMManager) */
export async function restoreROM(key: string) {
  return await romManager.restoreROM(key);
}

/** Fetch default ROM from CDN (delegates to ROMManager) */
export async function fetchDefaultROM(model: MachineModel, key: string, locale?: MachineLocale, firmware?: string) {
  return await romManager.fetchDefaultROM(model, key, locale, setStatus, firmware);
}

/** Assemble the ROM installed on every boot path, including browser startup.
 *  Overrides are separate stored chips: never mutate the cached base image.
 *  Slot stride is model-specific (Spectrum 16K; MTX 8K).
 *  `data` is null when there is no base image, as when it could not be
 *  downloaded: a file in every slot is then a whole ROM, and fewer are none. */
export async function assembleSystemRom(data: Uint8Array, model: MachineModel, key: string): Promise<Uint8Array>;
export async function assembleSystemRom(data: Uint8Array | null, model: MachineModel, key: string): Promise<Uint8Array | null>;
export async function assembleSystemRom(data: Uint8Array | null, model: MachineModel, key: string): Promise<Uint8Array | null> {
  const pageCount = romPageSlotCount(model);
  if (pageCount === 0) return data;
  const pages = await Promise.all(
    Array.from({ length: pageCount }, (_, page) => romManager.restoreROMPage(key, page as RomPage)),
  );
  if (!pages.some(p => p !== null)) return data;
  if (!data) {
    if (!pages.every(p => p !== null)) return null;
    data = new Uint8Array(Math.max(...pages.map((p, page) =>
      romSlotOffset(model, page) + Math.min(romSlotSize(model, page), p.data.length))));
  }
  const result = new Uint8Array(data);
  pages.forEach((p, page) => {
    // The last slot can be shorter than the stride (the C64's 4K character
    // ROM ends a 20K image), so never write past the image.
    const at = romSlotOffset(model, page);
    const size = romSlotSize(model, page);
    if (p) result.set(p.data.subarray(0, Math.min(size, result.length - at)), at);
  });
  return result;
}

// ── System ROM + MSX cartridge (ROM pane) ─────────────────────────────────

/** Refresh the ROM-pane signals from the current machine's ROM slots and any
 *  mounted cartridge. Called after every (re)build of the machine. The machine
 *  owns its slot layout (via RomService.systemSlots); the shell just mirrors it
 *  into a Solid signal for the pane. */
export function updateRomPaneInfo(): void {
  setRomSlots(machine?.services.roms.systemSlots ?? []);
  setCartridgeName(machine?.services.roms.cartridge?.name ?? '');

  // Sideways/aux sockets: the machine reports the socket layout and any image
  // it loads itself; a stored user override replaces the label/size and marks
  // the row overridden.
  const key = effectiveROMKey(currentModelValue(), currentLocaleValue());
  const slots = machine?.services.roms.sidewaysSlots ?? [];
  setSidewaysRomSlots(slots.map(s => {
    const stored = romManager.getCachedSidewaysRom(key, s.index);
    return stored
      ? { ...s, label: stored.label, size: stored.data.length, overridden: true }
      : s;
  }));
}

/**
 * Install every stored sideways-socket override onto a freshly built machine,
 * before it resets. The machine declares its sockets via RomService; the shell
 * supplies the persisted images. Called from createMachine() after the system
 * ROM is in place so an override of the language socket still wins.
 */
export async function applySidewaysRomOverrides(
  target: { services: { roms: { sidewaysSlots?: readonly { index: number }[]; installSidewaysRom?: (index: number, data: Uint8Array) => void } } },
  isCurrent: () => boolean = () => true,
): Promise<void> {
  const svc = target.services.roms;
  if (!svc.installSidewaysRom || !svc.sidewaysSlots?.length) return;
  const key = effectiveROMKey(currentModelValue(), currentLocaleValue());
  const slots = svc.sidewaysSlots;
  const entries = await Promise.all(slots.map(slot => romManager.restoreSidewaysRom(key, slot.index)));
  for (const [i, entry] of entries.entries()) {
    if (!isCurrent()) return;
    if (entry) svc.installSidewaysRom(slots[i].index, entry.data);
  }
}

/** Load a user image into a sideways socket and rebuild (persisted per socket,
 *  per model). Reverts to the machine's default when the override is cleared. */
export async function setSidewaysRom(index: number, data: Uint8Array, label: string): Promise<void> {
  if (machine) { await machine.services.roms.setSidewaysRom?.(index, data, label); return; }
  const key = effectiveROMKey(currentModelValue(), currentLocaleValue());
  await romManager.persistSidewaysRom(key, index, data, label);
  await switchModel(currentModelValue());
}

/** Drop a sideways socket's override and rebuild. */
export async function resetSidewaysRom(index: number): Promise<void> {
  if (machine) { await machine.services.roms.resetSidewaysRom?.(index); return; }
  const key = effectiveROMKey(currentModelValue(), currentLocaleValue());
  await romManager.clearSidewaysRom(key, index);
  await switchModel(currentModelValue());
}

/** Replace the current machine's system ROM (BIOS) with a user-supplied image
 *  and reboot into it. Persisted per model so the choice survives a reload.
 *  Generic across machines — the ROM pane calls this for any active model. */
export async function setSystemRom(data: Uint8Array, label: string): Promise<void> {
  if (machine) { await machine.services.roms.setSystemRom(data, label); return; }
  const key = effectiveROMKey(currentModelValue(), currentLocaleValue());
  await persistROM(key, data, label);
  await switchModel(currentModelValue());   // rebuild with the new ROM
}

/** Restore the current model's default system ROM (cleared, then re-fetched). */
export async function resetSystemRom(): Promise<void> {
  if (machine) { await machine.services.roms.resetSystemRom(); return; }
  const key = effectiveROMKey(currentModelValue(), currentLocaleValue());
  await romManager.clearROM(key);
  await switchModel(currentModelValue());   // restoreROM now misses → default is fetched
}

/**
 * Replace one 16K page of a multi-page model's system ROM (128K/+2 — 2 pages;
 * +2A/+3 — 4 pages; see romPageSlotCount). A combined image spanning every
 * page splits across all of them regardless of which slot triggered the
 * load — matching the real ROM's layout — so loading a full image into any
 * one slot "just works". Each page then shows the source filename with its
 * bank number, e.g. "plus3.rom (bank 2)", rather than a generic marker.
 */
export async function setSystemRomPage(page: RomPage, data: Uint8Array, label: string): Promise<void> {
  if (machine) { await machine.services.roms.setSystemRom(data, label, page); return; }
  const model = effectiveROMModel(currentModelValue());
  const key = effectiveROMKey(currentModelValue(), currentLocaleValue());
  const pageCount = romPageSlotCount(model);
  if (pageCount === 0) { setStatus('This model has a single System ROM'); return; }

  const total = romSlotOffset(model, pageCount - 1) + romSlotSize(model, pageCount - 1);
  if (data.length >= total) {
    for (let i = 0; i < pageCount; i++) {
      const at = romSlotOffset(model, i);
      await romManager.persistROMPage(key, i as RomPage, data.subarray(at, at + romSlotSize(model, i)), `${label} (bank ${i + 1})`);
    }
  } else {
    await romManager.persistROMPage(key, page, data.subarray(0, romSlotSize(model, page)), label);
  }
  await switchModel(currentModelValue());
}

/** Revert one page of a multi-page model's system ROM to its default. */
export async function resetSystemRomPage(page: RomPage): Promise<void> {
  if (machine) { await machine.services.roms.resetSystemRom(page); return; }
  const key = effectiveROMKey(currentModelValue(), currentLocaleValue());
  await romManager.clearROMPage(key, page);
  await switchModel(currentModelValue());
}

// ── ROM image loading ─────────────────────────────────────────────────────

export async function applyROM(data: Uint8Array, fileLabel: string): Promise<void> {
  setRomData(data);

  // First match wins. Exact ROM signatures precede size-based fallbacks in the registry.
  const current = currentModelValue();
  let detectedModel: MachineModel | null = null;
  for (const entry of registry) {
    detectedModel = entry.detectModelForRom?.(data, current) ?? null;
    if (detectedModel) break;
  }
  if (!detectedModel) {
    setStatus(`ROM too small (${data.length} bytes)`);
    return;
  }

  setCurrentModel(detectedModel);
  saveModel(detectedModel);

  await persistROM(detectedModel, data, fileLabel);
  setRomStatus('');

  await createMachine();
}

export async function loadRomFiles(files: Array<{ name: string; data: Uint8Array }>): Promise<void> {
  if (files.length === 0) return;

  const sorted = [...files].sort((a, b) => a.name.localeCompare(b.name));
  const sizes = sorted.map(f => f.data.length);

  if (sorted.length === 1 && sizes[0] === 16384) {
  } else if (sorted.length === 1 && sizes[0] === 32768) {
  } else if (sorted.length === 1 && sizes[0] === 65536) {
  } else if (sorted.length === 2 && sizes[0] === 16384 && sizes[1] === 16384) {
  } else if (sorted.length === 4 && sizes.every(s => s === 16384)) {
  } else {
    const sizeList = sizes.map(s => `${s}b`).join(', ');
    setStatus(`Invalid ROM: expected 1×16KB, 1×32KB, 1×64KB, 2×16KB, or 4×16KB — got ${sorted.length} file(s) (${sizeList})`);
    return;
  }

  const totalLen = sizes.reduce((s, n) => s + n, 0);
  const data = new Uint8Array(totalLen);
  let offset = 0;
  for (const f of sorted) {
    data.set(f.data, offset);
    offset += f.data.length;
  }
  const label = sorted.map(f => f.name).join(' + ');
  await applyROM(data, label);
}

/** Try to switch to a 128K-class machine (first model with a restorable ROM).
 *  createMachine() destroys the old machine and installs a new one; the caller
 *  re-reads the shell context. Returns false if no 128K ROM is available. */
export async function ensure128kROM(): Promise<boolean> {
  const models: SpectrumModel[] = ['zx128k', 'zx128kplus2', 'zx128kplus2a', 'zx128kplus3'];
  const locale = currentLocaleValue();
  for (const model of models) {
    const key = effectiveROMKey(model, locale);
    const entry = await restoreROM(key);
    if (entry) {
      const data = await assembleSystemRom(entry.data, model, key);
      setCurrentModel(model);
      setRomData(data);
      setRomStatus('');
      await createMachine();
      return machine !== null;
    }
  }
  return false;
}

// ── Generic peripheral-ROM fulfiller ───────────────────────────────────────
//
// Each machine's prepare()/bootRoms() hooks return AuxRomRequests; the shell
// fetches (IndexedDB-cached, CDN on miss), reports status, sets/clears the
// per-peripheral failure signal, and hands the bytes back via request.apply().
// The peripheral-specific knowledge (URL, cache key, chip wiring, messages)
// stays in the machine folder — this loop is machine-agnostic.

type AuxRomResult = { data: Uint8Array } | { error: unknown } | null;

async function readAuxRom(r: AuxRomRequest, isCurrent: () => boolean): Promise<AuxRomResult> {
  let data = await dbLoad(r.cacheKey);
  if (data && r.expectedBytes !== undefined && data.length !== r.expectedBytes) data = null;
  if (!isCurrent()) return null;
  if (!data) {
    try {
      setStatus(r.fetchingMsg);
      const resp = await fetch(resolveRomSource(r.source));
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      data = new Uint8Array(await resp.arrayBuffer());
      if (r.expectedBytes !== undefined && data.length !== r.expectedBytes) {
        throw new Error(`Expected ${r.expectedBytes} ROM bytes, received ${data.length}`);
      }
      await dbSave(r.cacheKey, data);
    } catch (error) {
      return { error };
    }
  }
  return { data };
}

function applyAuxRom(r: AuxRomRequest, result: AuxRomResult): boolean {
  if (!result) return false;
  if ('error' in result) {
    console.warn(`Failed to fetch ${r.failId} ROM:`, result.error);
    setStatus(r.failMsg);
    setAuxRomFailure(r.failId, r.failMsg);
    return false;
  }
  r.apply(result.data);
  setStatus(r.loadedMsg(result.data.length));
  setAuxRomFailure(r.failId, '');
  return true;
}

/** Fetch (IndexedDB-cached, CDN on miss) and wire in one peripheral ROM. */
export async function loadAuxRom(r: AuxRomRequest, isCurrent: () => boolean = () => true): Promise<boolean> {
  const result = await readAuxRom(r, isCurrent);
  return isCurrent() && applyAuxRom(r, result);
}

/** Read independent images concurrently. Wire reset-critical chips in declaration
 *  order, even on mixed cache hits and misses. Background ROMs (Multiface)
 *  never hold up reset. */
export async function fulfillAuxRoms(requests: AuxRomRequest[], isCurrent: () => boolean = () => true): Promise<void> {
  if (!requests.length || !isCurrent()) return;
  const required: AuxRomRequest[] = [];
  for (const r of requests) {
    if (r.awaitLoad) required.push(r);
    else loadAuxRom(r, isCurrent).catch(err => console.warn('Aux ROM load failed:', err));
  }
  const results = await Promise.all(required.map(r => readAuxRom(r, isCurrent)));
  for (const [i, result] of results.entries()) {
    if (!isCurrent()) return;
    applyAuxRom(required[i], result);
  }
}
