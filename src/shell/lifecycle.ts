/**
 * Shell lifecycle: machine construction and model switching, the MachineHost the
 * shell hands each machine, pause / turbo / focus-pause, the debugger step and
 * trace wrappers, the boot-loader auto-trap, refresh-state save/restore, and init.
 */

import type { Machine, MachineFactory, MachineHost } from '@/machines/machine.ts';
import { entryForModel } from '@/machines/registry.ts';
import type { MachineModel } from '@/models.ts';
import { FloppySound } from '@/media/floppy/floppy-sound.ts';
import type { RomPage } from '@/managers/rom-manager.ts';
import { type TraceMode } from '@/managers/debug-manager.ts';
import * as settings from '@/store/settings.ts';
import {
  clearLastFile, clearNonVolatile, migrateBbcRomSockets, migrateDiskStorage, migrateModelIds,
  persistNonVolatile, restoreNonVolatile,
} from '@/store/persistence.ts';
import { decideFocusPause } from '@/focus-pause.ts';
import {
  currentModel, setCurrentModel, saveModel, emulationPaused, setEmulationPaused,
  speedStep, setSpeedStep, setTurboMode, currentLocale, setScreenGeometry,
} from '@/state/machine-state.ts';
import {
  setDisasmText, setSysvarHtml, setBasicListing, setBasicVars, setTracing,
} from '@/state/debug-state.ts';
import { transcribeMode, setTranscribeMode } from '@/state/activity-state.ts';
import {
  setCurrentDiskInfo, setCurrentDiskName, setCurrentDiskInfoB, setCurrentDiskNameB,
  setDiskSideA, setDiskSideB,
} from '@/state/disk-state.ts';
import {
  onFrame, updateRegsOnce, resetSpeedTracking, resetLedActivity, forceSpeedUpdate,
} from '@/frame-bridge.ts';
import {
  machine, romData, floppySound, canvasEl,
  romManager, debugManager,
  setMachine, setRomData, setFloppySound, setCanvasEl,
  setStatus, setRomStatus, effectiveROMModel, effectiveROMKey, selectedFirmware, createDisplay,
} from '@/shell/context.ts';
import {
  persistROM, restoreROM, fetchDefaultROM, ensure128kROM, updateRomPaneInfo, fulfillAuxRoms,
  assembleSystemRom, applySidewaysRomOverrides,
} from '@/shell/rom.ts';
import {
  stashOutgoingTape, restoreTapeForMachine, restoreMedia, syncMediaFromMachine,
  applyBootDisk, resetBootDiskPhantom,
  applyBootCartridge, syncDefaultCartridge,
  captureBuiltinDisks, restoreBuiltinDisks, restoredDiskHint,
} from '@/shell/media.ts';
import { applyDisplaySettings, buildSettingsView } from '@/shell/settings.ts';

// Re-export TraceMode + font helpers for compatibility (font capture lives in
// frame-bridge; the shell surfaces it to the UI).
export type { TraceMode };
export { fontDataHash, updateFontPreview, loadFontStore, saveFontStore, capturedFontData } from '@/frame-bridge.ts';
export type { FontEntry } from '@/frame-bridge.ts';

export const SPEED_MULTIPLIERS: readonly (number | null)[] = [
  0, 0.1, 0.25, 0.5, 1, 2, 4, 8, 16, null,
];
export const SPEED_LABELS = [
  '0%', '10%', '25%', '50%', '100%', '2×', '4×', '8×', '16×', 'max',
] as const;

function applySpeedMultiplier(target: Machine, multiplier: number | null): void {
  // The fallback keeps lightweight test/third-party machine doubles compatible
  // while all built-in machines use the driver method above.
  if (typeof target.setSpeedMultiplier === 'function') {
    target.setSpeedMultiplier(multiplier);
  } else {
    target.speedMultiplier = multiplier;
    target.turbo = multiplier === null;
  }
}

// ── MachineHost ────────────────────────────────────────────────────────────

/**
 * The operator's panel handed to each machine via attachHost(): status line,
 * model-upgrade requests (128K snapshot on a 48K), and the EPROM box backing
 * the machine's RomService. All shell-owned state stays behind this seam.
 */
function buildMachineHost(kind: Machine['kind']): MachineHost {
  return {
    setStatus,
    async requestModel(model, _reason) {
      if (model === 'zx128k') {
        // Any 128K-class machine with a restorable ROM satisfies a 128K
        // snapshot — same fallback chain ensure128kROM always used.
        return await ensure128kROM();
      }
      return selectModel(model);
    },
    persistMedia(key, data, name) {
      // Machine-owned non-volatile state (battery-backed RAM, a memory card).
      // The disks, tapes and cartridges of the older machines are persisted by
      // the shell's own reflection (reflectMount and the pane helpers), under
      // their own keys, and do not come through here.
      if (data) void persistNonVolatile(key, data, name);
      else clearNonVolatile(key);
    },
    setDriveCount(count) {
      settings.setDriveCountFor(kind, count);
    },
    setFlagSetting(key, on) {
      // The machine has already applied it; re-pushing the settings keeps every
      // other reader of the key in step.
      if (settings.setFlagSetting(key, on)) applyDisplaySettings();
    },
    setTextSetting(key, value) {
      if (settings.setTextSetting(key, value)) applyDisplaySettings();
    },
    restoreMedia: (key) => restoreNonVolatile(key),
    roms: {
      persistFull: (data, label) => persistROM(effectiveROMKey(currentModel(), currentLocale()), data, label),
      clearFull: () => romManager.clearROM(effectiveROMKey(currentModel(), currentLocale())),
      persistPage: (page, data, label) => romManager.persistROMPage(effectiveROMKey(currentModel(), currentLocale()), page as RomPage, data, label),
      clearPage: (page) => romManager.clearROMPage(effectiveROMKey(currentModel(), currentLocale()), page as RomPage),
      persistSideways: (index, data, label) => romManager.persistSidewaysRom(effectiveROMKey(currentModel(), currentLocale()), index, data, label),
      clearSideways: (index) => romManager.clearSidewaysRom(effectiveROMKey(currentModel(), currentLocale()), index),
      cached: () => {
        const e = romManager.getCached(effectiveROMKey(currentModel(), currentLocale()));
        return e ? { label: e.label, size: e.data.length, isCustom: e.isCustom } : null;
      },
      cachedPage: (page) => {
        const e = romManager.getCachedPage(effectiveROMKey(currentModel(), currentLocale()), page as RomPage);
        return e ? { label: e.label, size: e.data.length } : null;
      },
      rebuild: () => switchModel(currentModel()),
    },
  };
}

// ── Machine construction ─────────────────────────────────────────────────

let machineBuildGeneration = 0;

export async function createMachine(factory?: MachineFactory): Promise<boolean> {
  if (!canvasEl) return false;
  const generation = ++machineBuildGeneration;
  const selection = modelSwitchGeneration;
  const systemRom = romData;
  const model = currentModel();
  const locale = currentLocale();
  const entry = entryForModel(model);
  const stillSelected = () => generation === machineBuildGeneration && selection === modelSwitchGeneration
    && model === currentModel() && locale === currentLocale();
  // ROM file loads and rebuilds can come directly here. Never tear down the
  // running machine or allocate its replacement renderer across an import.
  const pending = factory ?? entry.load();
  const create = typeof pending === 'function' ? pending : await pending;
  if (!stillSelected() || !canvasEl) return false;

  // Stash the outgoing machine's tape under its own platform kind so tapes for
  // different systems stay independent (see stashOutgoingTape).
  if (machine) stashOutgoingTape(machine);
  if (machine) {
    // The canvas is reused by the next machine's renderer, so release only
    // this renderer's GPU resources — not the shared WebGL context.
    machine.display?.dispose?.();
    machine.destroy();
  }

  const { width: w, height: h } = entry.descriptor(model, locale).screen;
  const display = canvasEl ? createDisplay(canvasEl, w, h) : null;
  const built = create(model, display, locale);
  setMachine(built);
  const isCurrent = () => machine === built && stillSelected();
  applySpeedMultiplier(built, SPEED_MULTIPLIERS[speedStep()] ?? 1);
  built.attachHost?.(buildMachineHost(built.kind));
  resetBootDiskPhantom();   // fresh FDC on the new machine
  built.onStatus = (msg: string) => setStatus(msg);
  built.onFrame = onFrame;
  setScreenGeometry(null);
  built.onScreenChange = () => setScreenGeometry(built.descriptor.screen);
  applyDisplaySettings();
  resetLedActivity();   // clear old indicators before the first speed sample
  resetSpeedTracking();

  const view = buildSettingsView();

  // Fit the machine's own peripherals (VTX-5000, Multiface, +D, IF1, Beta on the
  // Spectrum; Multiface Two on the CPC) and load their ROMs BEFORE loadROM/reset
  // so they are paged when the machine boots. Which peripherals, which ROMs, and
  // the enable/mutual-exclusion rules all live in the machine's prepare() hook;
  // the shell only fulfils the returned ROM requests.
  await fulfillAuxRoms(built.prepare?.(view) ?? [], isCurrent);
  if (!isCurrent()) return false;

  // Battery-backed state goes back before the firmware is installed and runs.
  await built.restorePersisted?.();
  if (!isCurrent()) return false;

  let refreshRestored = false;
  // Machines with no on-board ROM (CPC Plus / GX4000) have empty romData — they
  // boot from the cartridge slot (applyBootCartridge, below) instead.
  if (systemRom && systemRom.length > 0) {
    built.services.roms.installSystemRom(systemRom);

    // Persisted sideways-socket overrides go on after the system ROM so an
    // override of the language socket still wins; before reset so the chips
    // are present when the machine boots.
    await applySidewaysRomOverrides(built, isCurrent);
    if (!isCurrent()) return false;

    built.reset();

    // Post-reset ROM overlays (CPC ParaDOS in upper-ROM 7) — applied after the
    // firmware ROM set is in place, on machine build only.
    await fulfillAuxRoms(built.bootRoms?.(view) ?? [], isCurrent);
    if (!isCurrent()) return false;

    // Only machines with a synchronous unload save can resume after refresh.
    if (built.services.snapshots?.saveSync) refreshRestored = await restoreRefreshState(isCurrent);
    if (!isCurrent()) return false;
    if (!refreshRestored) {
      built.start();
    }
  }

  // Fresh drive-pane signals; floppy sound synth only for machines with a
  // built-in controller (write-protects/force-ready are applied by each
  // machine's prepare() from the same settings keys).
  setCurrentDiskInfo(null);
  setCurrentDiskName('');
  setCurrentDiskInfoB(null);
  setCurrentDiskNameB('');
  setDiskSideA(0);
  setDiskSideB(0);
  if (built.descriptor.ui.builtinDisk) {
    if (!floppySound) setFloppySound(new FloppySound());
    floppySound!.reset();
  } else {
    floppySound?.destroy();
    setFloppySound(null);
  }

  // A refresh that bound device state to remounted media already has the
  // right deck position and drive contents. Reflect them without a rewind.
  if (refreshRestored && built.services.snapshots?.remountBeforeRestore) syncMediaFromMachine(built, false);
  else restoreTapeForMachine(built);

  // Mount a machine-declared hidden boot disk when its profile is enabled and
  // drive 0 is empty. Explicit user media always takes precedence.
  void applyBootDisk();

  // CPC Plus / GX4000: boot the cartridge slot — restore a persisted user
  // cartridge, or hidden-mount the default firmware cartridge. This is the
  // Plus's only boot path (no on-board system ROM), so it is awaited.
  // A machine that starts without one is not held up by the download.
  syncDefaultCartridge();
  if (!built.services.roms.bootCartridge) await applyBootCartridge();
  else void applyBootCartridge();
  if (!isCurrent()) return false;

  // Only now has a machine that starts from its cartridge slot been reset and
  // started, so its resume waits until here. (A PCW has no ROM either, but it
  // starts from its disk, which restoreMedia puts back later.)
  if (systemRom?.length === 0 && built.descriptor.ui.bootCartridge) {
    // An add-on in the slot (the SF-7000) boots from its own ROM.
    if (!built.services.roms.cartridge) {
      built.reset();
      built.start();
    }
    if (built.services.snapshots?.saveSync) refreshRestored = await restoreRefreshState(isCurrent);
    if (!isCurrent()) return false;
  }

  // Refresh the ROM pane (system ROM label/size; a fresh machine has no cart).
  updateRomPaneInfo();

  if (autoPausedByBlur) {
    // Focus went while the machine was being built, maybe before it was started.
    built.stop();
    setEmulationPaused(true);
    syncFocusPause();
  } else {
    unpause();
  }
  return refreshRestored;
}

export function createMachineSync(): void {
  createMachine().catch(err => console.error('createMachine error:', err));
}

export function unpause(): void {
  setEmulationPaused(false);
}

function clearDebugPanels(): void {
  setDisasmText('');
  setSysvarHtml('');
  setBasicListing([]);
  setBasicVars([]);
}

// ── Pause / focus-pause ────────────────────────────────────────────────────

// True while emulation is paused solely because the tab/window lost focus, so
// syncFocusPause() knows it may auto-resume. Any manual pause/unpause clears it.
let autoPausedByBlur = false;

/**
 * Pause when the tab is hidden or the window loses focus; resume on return.
 */
export function syncFocusPause(): void {
  if (!machine) return;
  const active = document.visibilityState === 'visible' && document.hasFocus();
  const action = decideFocusPause({
    active,
    settingOn: settings.pauseOnFocusLost(),
    paused: emulationPaused(),
    autoPaused: autoPausedByBlur,
  });
  if (action === 'pause') {
    machine.stop();
    updateRegsOnce();
    setEmulationPaused(true);
    autoPausedByBlur = true;
  } else if (action === 'resume') {
    autoPausedByBlur = false;
    clearDebugPanels();
    machine.start();
    setEmulationPaused(false);
  }
}

export function togglePause(): void {
  if (!machine) return;
  autoPausedByBlur = false;
  if (emulationPaused()) {
    clearDebugPanels();
    machine.start();
  } else {
    machine.stop();
    updateRegsOnce();
  }
  setEmulationPaused(!emulationPaused());
}

// ── Stepping ────────────────────────────────────────────────────────────

export function stepInto(): void {
  if (!machine) return;
  if (!emulationPaused()) { machine.stop(); setEmulationPaused(true); }
  debugManager.stepInto(machine, updateRegsOnce);
}

export function stepOver(): void {
  if (!machine) return;
  if (!emulationPaused()) { machine.stop(); setEmulationPaused(true); }
  debugManager.stepOver(machine, updateRegsOnce);
}

export function stepOut(): void {
  if (!machine) return;
  if (!emulationPaused()) { machine.stop(); setEmulationPaused(true); }
  debugManager.stepOut(machine, updateRegsOnce);
}

export function stepFrame(): void {
  if (!machine) return;
  if (!emulationPaused()) { machine.stop(); setEmulationPaused(true); }
  debugManager.stepFrame(machine, updateRegsOnce);
}

// ── Editing CPU state while paused ──────────────────────────────────────

/** Redraw every paused-state debug view (registers, disassembly, sysvars, BASIC,
 *  memory map) after something outside the frame loop changed the machine. */
export function refreshDebugViews(): void {
  updateRegsOnce();
}

/**
 * Poke a CPU register from the Debugger pane. Refuses while running — a write
 * would race the frame loop — and returns false for an unknown register name.
 * Shares `DebugService.setReg` with the MCP `set_register` tool, so the browser
 * and MCP behave the same.
 */
export function pokeRegister(name: string, value: number): boolean {
  if (!machine || !emulationPaused()) return false;
  const ok = machine.services.debug.setReg(name, value);
  if (ok) updateRegsOnce();
  return ok;
}

// ── Reset / boot ──────────────────────────────────────────────────────────

export function resetMachine(): void {
  floppySound?.reset();
  if (machine) {
    setEmulationSpeed(4);
    machine.reset();
    if (romData) machine.start();
    unpause();
  }
  if (transcribeMode() !== 'off') {
    setTranscribeMode('off');
  }
  clearLastFile();
}

/**
 * Reset the machine and arm a one-shot trap to kick off its loader once the ROM
 * reaches its menu/editor key-wait loop. Used by the software library's
 * one-click play. The media must already be mounted. The machine owns the trap
 * address for its own ROM family (Machine.armBootTrap); machines without a
 * ROM-loader auto-boot leave the method unimplemented and this is a no-op.
 */
export function autoBootLoad(method: 'menu' | 'rom48k' | 'disk' | 'trdos' | 'plusd', typed?: string): void {
  resetMachine();
  machine?.armBootTrap?.(method, typed);
}

export function toggleTurbo(): void {
  if (!machine) return;
  setEmulationSpeed(machine.turbo ? 4 : SPEED_MULTIPLIERS.length - 1);
}

export function setEmulationSpeed(step: number): void {
  const index = Math.max(0, Math.min(SPEED_MULTIPLIERS.length - 1, Math.round(step)));
  const multiplier = SPEED_MULTIPLIERS[index];
  setSpeedStep(index);
  if (machine) applySpeedMultiplier(machine, multiplier);
  setTurboMode(multiplier === null);
  forceSpeedUpdate();
}

// ── Debug wrappers ─────────────────────────────────────────────────────────

export function toggleBreakpoint(addr: number): void {
  if (!machine) return;
  debugManager.toggleBreakpoint(machine, addr, setStatus, updateRegsOnce);
}

export function runTo(addr: number): void {
  if (!machine) return;
  debugManager.runTo(machine, addr, emulationPaused(), () => {
    clearDebugPanels();
    setEmulationPaused(false);
  });
}

export function getPendingRunTo(): number {
  return debugManager.getPendingRunTo();
}

export function clearPendingRunTo(): void {
  debugManager.clearPendingRunTo();
}

export function copyCpuState(): void {
  if (!machine) return;
  debugManager.copyCpuState(machine, setStatus);
}

export function startTrace(mode: TraceMode = 'full'): void {
  if (!machine) return;
  debugManager.startTrace(machine, mode, () => setTracing(true));
}

export function stopTrace(): void {
  if (!machine) return;
  debugManager.stopTrace(machine, (text, lineCount) => {
    setTracing(false);
    navigator.clipboard.writeText(text);
    setStatus(`Trace copied to clipboard (${lineCount.toLocaleString()} lines)`);
  });
}

// ── Model switching ─────────────────────────────────────────────────────

let modelSwitchGeneration = 0;

/** What the Hardware pane says for as long as a machine has no ROM to run. */
const romMissing = (key: string): string =>
  `The ${key.toUpperCase()} ROM could not be downloaded. Load a file to try again.`;

export async function switchModel(model: MachineModel): Promise<void> {
  await selectModel(model);
}

// Start the module request alongside ROM I/O. A failed import (for example,
// an uncached machine offline) must leave the previous board and ROM intact.
async function loadModel(model: MachineModel, stale: () => boolean) {
  const romModel = effectiveROMModel(model);
  const locale = currentLocale();
  const firmware = selectedFirmware(model);
  const key = effectiveROMKey(model, locale, firmware);
  async function loadRom() {
    const entry = await restoreROM(key) ?? await fetchDefaultROM(romModel, key, locale, firmware);
    if (stale()) return null;
    return assembleSystemRom(entry?.data ?? null, romModel, key);
  }
  const [create, data] = await Promise.all([
    Promise.resolve(entryForModel(model).load()).catch(error => {
      if (!stale()) {
        if (machine) {
          setCurrentModel(machine.model);
          saveModel(machine.model);
        }
        setStatus(`Could not load ${model}. Check your connection and try again.`);
        console.error('Machine load failed', error);
      }
      return null;
    }),
    loadRom(),
  ]);
  return !create || stale() ? null : { create, data, key };
}

async function selectModel(model: MachineModel): Promise<boolean> {
  const generation = ++modelSwitchGeneration;
  setCurrentModel(model);
  saveModel(model);
  // A newer selection may complete while this ROM is loading.
  const stale = () => generation !== modelSwitchGeneration || currentModel() !== model;
  const loaded = await loadModel(model, stale);
  if (!loaded || stale()) return false;
  const { create, data, key } = loaded;
  setRomData(data);
  setRomStatus(data ? '' : romMissing(key));
  if (stale()) return false;

  // Capture just before rebuilding to include writes made while loading
  // firmware. Built-in media follows a machine family. +D and Beta Disk
  // media follows the peripheral whenever the new board has it fitted.
  const disksSvc = machine?.services.disks;
  const previousKind = machine?.kind ?? null;
  const carriedBuiltin = captureBuiltinDisks();
  const carriedPlusD = disksSvc?.drives.some(d => d.id === 'plusd:0')
    ? [disksSvc.image?.('plusd:0') ?? null, disksSvc.image?.('plusd:1') ?? null]
    : null;
  const carriedBeta = disksSvc?.drives.some(d => d.id === 'beta:0')
    ? [disksSvc.image?.('beta:0') ?? null, disksSvc.image?.('beta:1') ?? null]
    : null;

  await createMachine(create);

  if (stale()) return false;

  if (previousKind && machine?.kind === previousKind) restoreBuiltinDisks(carriedBuiltin);

  const newDisks = machine?.services.disks;
  if (carriedPlusD && newDisks?.drives.some(d => d.id === 'plusd:0')) {
    if (carriedPlusD[0]) newDisks.insert('plusd:0', carriedPlusD[0], '');
    if (carriedPlusD[1]) newDisks.insert('plusd:1', carriedPlusD[1], '');
  }
  if (carriedBeta && newDisks?.drives.some(d => d.id === 'beta:0')) {
    if (carriedBeta[0]) newDisks.insert('beta:0', carriedBeta[0], '');
    if (carriedBeta[1]) newDisks.insert('beta:1', carriedBeta[1], '');
  }
  return machine?.model === model;
}

// ── Canvas / display ──────────────────────────────────────────────────────

export function setCanvas(el: HTMLCanvasElement): void {
  setCanvasEl(el);
  if (machine) {
    // The old renderer's canvas is being discarded (a fresh element was
    // mounted), so its WebGL context can be released outright — leaving it
    // alive would count against the browser's per-page context limit.
    machine.display?.dispose?.({ loseContext: true });
    // The machine reports its live frame-buffer geometry (the Spectrum's
    // shrinks with the border-size setting).
    machine.display = createDisplay(
      el, machine.frameWidth, machine.frameHeight, machine.descriptor.screen.pixelAspectX,
    );
    const oversample = machine.descriptor.screen.oversample ?? 1;
    if (oversample > 1) machine.display.setOversample(oversample);
    applyDisplaySettings();
  }
}

// ── Init ────────────────────────────────────────────────────────────────

export async function init(): Promise<void> {
  const generation = ++modelSwitchGeneration;
  await migrateDiskStorage();
  await migrateModelIds();
  await migrateBbcRomSockets();
  if (generation !== modelSwitchGeneration) return;
  const model = currentModel();
  const stale = () => generation !== modelSwitchGeneration || currentModel() !== model;
  const loaded = await loadModel(model, stale);
  if (!loaded || stale()) return;
  const { create, data, key } = loaded;
  if (data) {
    setRomData(data);
    setRomStatus('');
    const resumed = await createMachine(create);
    if (generation !== modelSwitchGeneration || currentModel() !== model) return;

    // Some refresh formats must mount the media before restoring the CPU.
    if (!resumed || !machine?.services.snapshots?.remountBeforeRestore) await restoreMedia();
  } else {
    setRomStatus(romMissing(key));
  }
}

export function initAudio(): void {
  machine?.initAudio();
}

// ── Refresh-state preservation ───────────────────────────────────────────

const REFRESH_STATE_KEY = 'zx84-refresh-state';

/** Base64-encode bytes in chunks — String.fromCharCode(...all) overflows the
 *  call stack for large snapshots, so feed it 32KB at a time. */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * Snapshot machine state to localStorage so a page refresh resumes where it
 * left off. MUST be fully synchronous (runs from a `beforeunload` handler).
 */
export function saveRefreshState(): void {
  const snapshots = machine?.services.snapshots;
  if (!snapshots?.saveSync || !romData) return;

  try {
    if (!emulationPaused()) machine!.stop();

    const snapshotData = snapshots.saveSync();
    if (!snapshotData) return;

    const state = {
      snapshot: bytesToBase64(snapshotData),
      model: currentModel(),
      timestamp: Date.now(),
    };

    localStorage.setItem(REFRESH_STATE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Failed to save refresh state:', err);
  }
}

export async function restoreRefreshState(isCurrent: () => boolean = () => true): Promise<boolean> {
  try {
    const raw = localStorage.getItem(REFRESH_STATE_KEY);
    if (!raw) return false;

    const state = JSON.parse(raw);
    const age = Date.now() - state.timestamp;

    // Only restore if less than 60 seconds old (avoid restoring stale state)
    // Only restore into the machine it was taken from — a `?model=` URL can
    // boot a different model than the one that was running before the reload.
    if (age > 60000 || state.model !== currentModel()) {
      localStorage.removeItem(REFRESH_STATE_KEY);
      return false;
    }

    const b64 = state.snapshot;
    const binary = atob(b64);
    const data = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      data[i] = binary.charCodeAt(i);
    }

    const snapshots = machine?.services.snapshots;
    if (!snapshots?.restoreSync || !romData) return false;

    if (snapshots.remountBeforeRestore) {
      await restoreMedia();
      if (!isCurrent()) return false;
    }
    const ok = await snapshots.restoreSync(data);
    if (!isCurrent()) return false;
    if (!ok) { localStorage.removeItem(REFRESH_STATE_KEY); return false; }

    localStorage.removeItem(REFRESH_STATE_KEY);

    setStatus(restoredDiskHint() ?? 'Refresh: State restored');
    return true;
  } catch (err) {
    if (!isCurrent()) return false;
    console.warn('Failed to restore refresh state:', err);
    localStorage.removeItem(REFRESH_STATE_KEY);
    return false;
  }
}

// ── Teardown ────────────────────────────────────────────────────────────

export function destroy(): void {
  ++machineBuildGeneration;
  ++modelSwitchGeneration;
  floppySound?.destroy();
  setFloppySound(null);
  if (machine) {
    machine.display?.dispose?.({ loseContext: true });
    machine.destroy();
    setMachine(null);
  }
}
