/**
 * Shell context — the shared, mutable machine handle and the low-level plumbing
 * the four shell action modules (lifecycle / media / settings / rom) all reach.
 *
 * `emulator.ts` was a single god-module holding this state as top-level `let`
 * bindings. Splitting it into src/shell/* means several modules now reassign the
 * same handles (rom.ts sets `romData`, lifecycle.ts sets `machine`, …), which
 * ESM live bindings forbid across module boundaries — so the state lives here,
 * behind setters, and every shell module imports it. This module imports nothing
 * from the other shell modules, so it is the dependency root of the shell.
 */

import type { Machine, MachineLocale } from '@/machines/machine.ts';
import { entryForModel } from '@/machines/registry.ts';
import type { MachineModel } from '@/models.ts';
import { WebGLRenderer } from '@/display/webgl-renderer.ts';
import { CanvasRenderer } from '@/display/canvas-renderer.ts';
import type { FloppySound } from '@/media/floppy/floppy-sound.ts';
import * as settings from '@/store/settings.ts';
import { setStatusText, setRomStatusText, currentModel } from '@/state/machine-state.ts';
import { ROMManager } from '@/managers/rom-manager.ts';
import { DebugManager } from '@/managers/debug-manager.ts';

// ── Manager instances (shared machinery) ─────────────────────────────────
export const romManager = new ROMManager();
export const debugManager = new DebugManager();

// ── Mutable machine handles ──────────────────────────────────────────────

/** The active machine. Canonical handle for lifecycle/driver. The shell reaches
 *  machine internals ONLY through `machine.services` and the SPI — there is no
 *  concrete-machine narrowing here (dissolved in Phase 8). */
export let machine: Machine | null = null;
export let romData: Uint8Array | null = null;
export let floppySound: FloppySound | null = null;
export let canvasEl: HTMLCanvasElement | null = null;

/** Install the active machine. */
export function setMachine(m: Machine | null): void {
  machine = m;
}
export function setRomData(data: Uint8Array | null): void { romData = data; }
export function setFloppySound(fs: FloppySound | null): void { floppySound = fs; }
export function setCanvasEl(el: HTMLCanvasElement | null): void { canvasEl = el; }

// ── Status line ──────────────────────────────────────────────────────────

export function setStatus(msg: string): void { setStatusText(msg); }
export function setRomStatus(msg: string): void { setRomStatusText(msg); }

// ── ROM model aliasing ───────────────────────────────────────────────────

/**
 * Returns the ROM model key to use when loading ROMs for a given machine model.
 * The +3 always uses the +2A's ROM set (v4.1) — the only difference between
 * the two is the FDC; upload a v4.0 image via the ROM pane if one is needed.
 */
export function effectiveROMModel(model: MachineModel): MachineModel {
  return model === 'zx128kplus3' ? 'zx128kplus2a' : model;
}

/**
 * Returns the model key for ROM cache + persistence. When the machine has
 * locale-specific ROM sources, appends the locale suffix (e.g. '48k-es').
 * Falls back to the bare model when the locale is 'uk' or the machine has no
 * locale ROM variant. The +3 → +2A aliasing from effectiveROMModel is applied first.
 * A firmware set other than the machine's default adds its own suffix
 * ('atari800-atari'), so the sets, and the user's images over them, stay apart.
 */
export function effectiveROMKey(
  model: MachineModel, locale?: MachineLocale, firmware = selectedFirmware(model),
): string {
  const entry = entryForModel(model);
  const defaults = entry.romSources(model).join('|');
  const differs = (sources: readonly string[]) => sources.join('|') !== defaults;
  let key: string = effectiveROMModel(model);
  if (locale && locale !== 'uk' && differs(entry.romSources(model, locale))) key += `-${locale}`;
  if (firmware && differs(entry.romSources(model, undefined, firmware))) key += `-${firmware}`;
  return key;
}

/** The firmware set the user has picked for a model, or undefined for a machine
 *  with only one. */
export function selectedFirmware(model: MachineModel): string | undefined {
  const choice = entryForModel(model).firmware?.(model);
  if (!choice) return undefined;
  const value = settings.settingValue(choice.setting);
  return choice.options.find(o => o.value === value)?.value ?? choice.default;
}

// ── Display ──────────────────────────────────────────────────────────────

export function createDisplay(
  el: HTMLCanvasElement, w: number, h: number, liveAspectX?: number,
) {
  // Pixel aspect is machine metadata (the CPC's buffer is 2× oversampled
  // horizontally and displays at half width to restore ~4:3). A machine that
  // changes geometry at runtime passes its current aspect.
  const model = currentModel();
  const pixelAspectX = liveAspectX
    ?? entryForModel(model).descriptor(model).screen.pixelAspectX;
  if (settings.renderer() === 'webgl' && settings.webglAvailable()) {
    try {
      return new WebGLRenderer(el, w, h, pixelAspectX);
    } catch (err) {
      console.warn('WebGL unavailable, falling back to Canvas:', err);
      settings.setWebglAvailable(false);
      settings.setRenderer('canvas');
      settings.persistSetting('renderer', 'canvas');
      setStatus('WebGL unavailable — using Canvas renderer');
    }
  }
  return new CanvasRenderer(el, w, h, pixelAspectX);
}
