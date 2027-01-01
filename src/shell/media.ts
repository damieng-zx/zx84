/**
 * Shell media orchestration: the machine-agnostic half of loading and saving
 * media. Zip unwrapping, the multi-file picker, download helpers, reflecting a
 * MediaService mount into the shell's state signals + persistence, the tape and
 * disk transport wrappers, the per-kind tape stash, and joystick/mouse routing.
 *
 * Everything "which device inside this machine" is the machine's business (its
 * services); the shell routes zips, reflects results, and persists. Behaviour
 * differences between machines are declared by their descriptors (zipPolicy,
 * persistMedia, bootDisk, tape family) — no machine-kind branches here.
 */

import { batch } from 'solid-js';
import type { DriveDescriptor, Machine, MountResult, TapeStashState } from '@/machines/machine.ts';
import type { MachineKind, SaveMenuItem } from '@/machines/machine.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { parseFloppyImage } from '@/media/floppy/hfe.ts';
import { unzip } from '@/media/zip.ts';
import { showFilePicker } from '@/ui/zip-picker.ts';
import * as settings from '@/store/settings.ts';
import {
  persistLastFile, persistTape, clearTape, restoreTape, persistDisk, restoreDisk, clearDisk,
  persistCartridge, restoreCartridge, clearCartridge,
} from '@/store/persistence.ts';
import { entryForModel } from '@/machines/registry.ts';
import {
  tapeName,
  setTapeLoaded, setTapeName, setTapeBlocks, setCasBlocks, setCasPosition,
  setTapePosition, setTapePaused, setTapePlaying, setTapeSeconds,
} from '@/state/tape-state.ts';
import {
  currentModel, emulationPaused,
  setTurboMode, setCartridgeName as setCartridgeNameSig, setDefaultCartridgeName,
} from '@/state/machine-state.ts';
import {
  currentDiskName, currentDiskNameB, currentDiskNameC, currentDiskNameD,
  setCurrentDiskInfo, setCurrentDiskName, setCurrentDiskInfoB, setCurrentDiskNameB,
  setDiskInfoHtml, setDiskSideA, setDiskSideB,
  setCurrentDiskInfoC, setCurrentDiskNameC, setCurrentDiskInfoD, setCurrentDiskNameD,
} from '@/state/disk-state.ts';
import { setTranscribeMode, transcribeMode } from '@/state/activity-state.ts';
import { setViewedPicture } from '@/state/display-state.ts';
import { machine, romData, setStatus, romManager, selectedFirmware } from '@/shell/context.ts';
import { autoBootLoad, switchModel, unpause } from '@/shell/lifecycle.ts';
import { downloadFile } from '@/shell/download.ts';
import { applyDisplaySettings } from '@/shell/settings.ts';
import { reflectPeripheralMount, restorePeripheralDrives } from '@/shell/peripheral-drives.ts';

// The Spectrum's add-on drives (+D, Beta Disk, microdrives) live in their own module.
export {
  loadPlusDDisk, ejectPlusDDisk, insertBlankPlusDDisk, savePlusDDisk,
  loadBetaDiskDisk, ejectBetaDiskDisk, insertBlankBetaDiskDisk, saveBetaDiskDisk,
  loadMicrodrive, ejectMicrodrive, insertBlankMicrodrive, saveMicrodrive, setMicrodriveWriteProtect,
} from '@/shell/peripheral-drives.ts';
export type { PlusDBlankGeometry, BetaDiskBlankGeometry } from '@/shell/peripheral-drives.ts';

// ── Tape counter ──────────────────────────────────────────────────────────

/** Turn the tape counter to where the tape now is. The frame loop does this as
 *  the tape plays; moving it by hand also works while the machine is paused. */
function syncTapeCounter(): void {
  setTapeSeconds(machine?.services.tape?.seconds ?? 0);
}

// ── Cassette / cartridge ──────────────────────────────────────────────────

/** Reflect a mounted instant-load cassette into the tape-pane signals + storage. */
function reflectInstantCassette(data: Uint8Array, name: string): void {
  const blocks = machine?.services.tape?.blocks ?? [];
  batch(() => {
    setTapeLoaded(true);
    setTapeName(name);
    setTapeBlocks([]);
    setCasBlocks([...blocks]);
    setCasPosition(0);   // highlight the first block, as TAP/TZX do on load
    setTapePosition(0);
    setTapePaused(true);
    setTapePlaying(false);
    syncTapeCounter();
  });
  // Persist under the machine's own platform key so a reload restores it.
  persistTape(machine!.kind, data, name);
}

/** Mount a logical instant-load cassette and reflect it in the tape signals. */
export function mountInstantCassette(data: Uint8Array, name: string): void {
  const tape = machine?.descriptor.ui.tape === 'instant' ? machine.services.tape : null;
  if (!tape) { setStatus('This machine has no instant cassette'); return; }
  void tape.mountBytes(data, name);   // instant mount — resolves synchronously
  reflectInstantCassette(data, name);
}

/** Remove the cartridge and reboot to the system ROM/BASIC. */
export function ejectCartridge(): void {
  const m = machine;
  const slot = m?.services.roms.cartridge;
  if (!m || !slot) return;
  slot.eject();   // power-cycles the machine (stop → eject → reset)
  setCartridgeNameSig('');
  syncDefaultCartridge();
  setStatus('Cartridge ejected');
  if (m.descriptor.ui.bootCartridge) {
    // Drop the persisted cartridge. A machine with no on-board ROM falls back to
    // the hidden default firmware cartridge (re-mounts + reboots), rather than a
    // blank slot; one that has none (the C64) just restarts without a cartridge.
    clearCartridge(m.kind);
    if (entryForModel(m.model).bootCartridgeSource?.(m.model, m.descriptor.locale)) void applyBootCartridge();
    else {
      if (romData) m.start();
      if (m.services.roms.bootCartridge) void applyBootCartridge();
    }
  } else if (romData) {
    m.start();
  }
}

// ── Tape / disk loading ────────────────────────────────────────────────────

export async function applyTape(data: Uint8Array, filename: string): Promise<void> {
  if (!machine) { setStatus('Load a ROM first'); return; }
  const result = await machine.services.media.mount(data, filename);
  await reflectMount(result, data, filename);
}

/**
 * File extensions the current machine can load, for the Load picker filter:
 * the machine's MediaService declares its loadable set; the shell appends .zip
 * when the machine's zip policy allows archives.
 */
export function loadableExtensions(): string[] {
  if (!machine) return ['.sna', '.z80', '.szx', '.sp', '.rzx', '.tap', '.tzx', '.csw', '.zip'];
  const exts = machine.services.media.accepts().map(t => t.ext);
  if (machine.descriptor.ui.zipPolicy !== 'none') exts.push('.zip');
  return exts;
}

/**
 * File extensions for the cartridge slot's picker: what the machine's
 * MediaService sends to a cartridge. A slot whose machine names none keeps the
 * common ones.
 */
export function cartridgeExtensions(): string[] {
  const own = machine?.services.media.accepts().filter(t => t.target === 'cartridge').map(t => t.ext) ?? [];
  const exts = own.length > 0 ? own : ['.rom', '.cpr', '.crt', '.dck'];
  if (machine?.descriptor.ui.zipPolicy !== 'none') exts.push('.zip');
  return exts;
}

/** One row of the Load/Save pane's Save menu: a label and what it runs. */
export interface SaveMenuItemView {
  readonly id: string;
  readonly label: string;
  run(): void;
}

/**
 * The Load/Save pane's Save menu for the running machine, in display order.
 *
 * Snapshot entries come straight from `SnapshotService.formats()` — one item per
 * saveable format, so a machine gains a menu entry by teaching its service the
 * format and nothing here changes. The descriptor's `ui.saveMenu` contributes
 * the non-snapshot exports (screens, RAM, recorded tape, printer) in its declared
 * order, appended after the snapshots.
 */
export function saveMenuItems(): SaveMenuItemView[] {
  const m = machine;
  if (!m) return [];
  const items: SaveMenuItemView[] = [];

  for (const fmt of m.services.snapshots?.formats() ?? []) {
    if (!fmt.canSave) continue;
    const token = fmt.save ?? fmt.ext;
    items.push({
      id: `snapshot:${fmt.ext}:${token}`,
      label: fmt.label ?? `Snapshot (${fmt.ext})`,
      run: () => { void saveSnapshot(token, fmt.ext); },
    });
  }

  const actions: Partial<Record<SaveMenuItem, { label: string; run: () => void }>> = {
    'screenshot-png': { label: 'Screenshot (.png)', run: () => saveScreenshot('png') },
    'screen-scr': { label: 'Screen (.scr)', run: () => saveScreenshot('scr') },
    'screen-mlt': { label: 'Multicolour screen (.mlt)', run: () => saveScreenshot('mlt') },
    'ram-bin': { label: 'RAM (.bin)', run: () => saveRAM() },
    'tape-tap': { label: 'Saved tape', run: () => saveRecordedTape() },
    'printer-txt': { label: 'Printer output (.txt)', run: () => savePrinterOutput() },
  };
  for (const id of m.descriptor.ui.saveMenu) {
    const action = actions[id];
    if (action) items.push({ id, label: action.label, run: action.run });
  }
  return items;
}

export interface LoadOptions {
  /** Load and drop request a boot when the mounted device supports it.
   *  Drive inserts only swap media. The library handles its own boot. */
  autoBoot?: boolean;
  /** Take the user's cartridge out for a disk that can only boot without it. For
   *  the library, where picking a disk is asking to run it. */
  swapCartridge?: boolean;
  /** Start the disk whatever the machine makes of it, with the default cartridge
   *  and no other, and type this once that is up. For a library that knows what
   *  the disk needs. */
  typed?: string;
  /** The file was already re-dispatched once after its drive was set to the
   *  model it needs (MountResult.needsDriveModel); not to be tried again. */
  driveFitted?: boolean;
}

export async function loadFile(data: Uint8Array, filename: string, unit?: number, options: LoadOptions = {}): Promise<void> {
  // Without its ROM (the download failed) a machine would take the file and
  // then sit there, so fetch that first. A machine that has no ROM of its own
  // holds an empty image rather than none. The file may be that very ROM.
  if (!romData && !machine?.services.media.isSystemRom?.(data, filename)) {
    await switchModel(currentModel());
    if (!romData) { setStatus(`Failed to download the ROM this machine needs to run ${filename}`); return; }
  }
  if (!machine) { setStatus('Load a ROM first'); return; }
  // ZIP archives are a machine-agnostic shell concern: unwrap, pick, re-dispatch.
  if (/\.zip$/i.test(filename)) {
    await handleZip(data, filename, unit, options);
    return;
  }
  // Everything else routes through the active machine's own MediaService.
  const result = await machine.services.media.mount(data, filename, unit !== undefined ? `unit:${unit}` : undefined);
  // A disk for a drive model that is not fitted: set the drive up (which may
  // rebuild the machine to fetch its DOS ROM), then mount the file again.
  const need = result.needsDriveModel;
  if (need && !options.driveFitted && machine.services.disks?.setDriveModel) {
    setStatus(`Setting drive ${need.index + 8} to a ${need.model}…`);
    await setBuiltinDriveModel(need.index, need.model);
    await loadFile(data, filename, unit, { ...options, driveFitted: true });
    return;
  }
  await reflectMount(result, data, filename, unit, options);
}

/**
 * Reflect a MediaService mount into the shell's signals / persistence / status.
 * Persistence policy is descriptor-declared: tapes persist for every machine
 * (per-kind keys). Disk and snapshot persistence requires `ui.persistMedia`.
 */
async function reflectMount(
  result: MountResult,
  data: Uint8Array,
  filename: string,
  unit?: number,
  options: LoadOptions = {},
): Promise<void> {
  if (result.replay) {
    // The mount triggered a model rebuild: the old machine is gone — re-dispatch.
    await loadFile(data, filename, unit, options);
    return;
  }
  if (!result.ok || !machine) { setStatus(result.message); return; }
  if (result.picture) {
    // A picture to look at: nothing was loaded, so nothing to reflect or persist.
    setViewedPicture(result.picture);
    setStatus(result.message);
    return;
  }
  const m = machine;
  const persistMedia = m.descriptor.ui.persistMedia;
  let message = result.message;
  const target = result.target ?? '';
  if (target === 'tape') {
    batch(() => {
      setTapeLoaded(true);
      setTapeName(filename);
      setTapeBlocks([...(m.services.tape?.rawBlocks ?? [])]);
      setTapePosition(0);
      setTapePaused(true);
      setTapePlaying(true);
      syncTapeCounter();
    });
    unpause();
    persistLastFile(data, filename);
    persistTape(m.kind, data, filename);
  } else if (DISK_UNITS.some(x => x.id === target)) {
    const unit = DISK_UNITS.findIndex(x => x.id === target);
    const u = DISK_UNITS[unit];
    // A real disk in drive 0 supersedes any hidden default boot disk.
    if (unit === 0) bootDiskPhantom = false;
    u.setInfo(m.services.disks?.image?.(target) ?? null);
    u.setName(filename);
    showSide(m, u);
    const hint = m.descriptor.ui.builtinDriveHints?.[unit];
    const told = options.typed !== undefined;
    const swaps = options.swapCartridge === true
      && (told ? m.services.roms.cartridge?.name !== '' : result.bootsWithDefaultCartridge === true);
    const boots = unit === 0 && options.autoBoot && (result.bootOnOpen || swaps || told) && m.armBootTrap !== undefined;
    if (boots && swaps) ejectCartridge();
    // A default cartridge still on its way is what the disk boots from.
    const canBoot = boots && (!m.services.roms.bootCartridge || await applyBootCartridge());
    if (machine !== m) return;
    if (canBoot) {
      // Reset clears the last-file entry, so boot before persisting this disk.
      autoBootLoad('disk', options.typed);
      message = `Booting ${filename}…`;
    } else if (hint) {
      message = hint;
    } else if (result.startsOnReset) {
      message += ' — to start it, reset the machine';
    }
    if (persistMedia) {
      if (unit === 0) persistLastFile(data, filename);
      persistDisk(unit, data, filename, m.kind);
    }
  } else if (reflectPeripheralMount(m, target, data, filename, options.autoBoot === true)) {
    // add-on drive (+D, Beta Disk, microdrive): reflected and persisted there
  } else if (target === 'cas') {
    reflectInstantCassette(data, filename);
  } else if (target === 'cartridge') {
    const held = result.cartridge ?? { data, name: filename };
    setCartridgeNameSig(held.name);
    syncDefaultCartridge();
    // A real user cartridge supersedes any hidden default-firmware cartridge and
    // is persisted across reloads (machines that declare bootCartridge only).
    if (m.descriptor.ui.bootCartridge) persistCartridge(m.kind, held.data, held.name);
    if (romData) { void m.start(); unpause(); }
  } else if (target === 'snapshot') {
    if (result.mediaChanged) syncMediaFromMachine(m);
    if (persistMedia) {
      persistLastFile(data, filename);
      unpause();
    }
  }
  if (result.cartridgeEjected) {
    setCartridgeNameSig('');
    if (m.descriptor.ui.bootCartridge) clearCartridge(m.kind);
    // Nothing is starting by itself, so put the default firmware back in the slot.
    if (!result.restarted) await applyBootCartridge();
  }
  if (result.restarted && romData) { void m.start(); unpause(); }
  setStatus(message);
}

/**
 * A snapshot that carried its own disks and cassette has changed
 * what is in the drives and on the tape behind the panes' backs: show it, and
 * persist it so a reload does not bring back what was there before.
 */
export function syncMediaFromMachine(m: Machine, persist = true): void {
  if (m.services.roms.cartridge) {
    setCartridgeNameSig(m.services.roms.cartridge.name);
    syncDefaultCartridge();
    // A snapshot with an empty slot must not bring a stale cartridge back on reload.
    if (persist && m.descriptor.ui.bootCartridge && !m.services.roms.cartridge.name) clearCartridge(m.kind);
  }
  const disks = m.services.disks;
  if (disks) {
    DISK_UNITS.forEach((u, unit) => {
      const drive = disks.drives.find(d => d.id === u.id);
      showSide(m, u);
      if (unit === 0 && m.descriptor.ui.bootDisk) {
        // The snapshot decides what is in drive 0 now. An unnamed disk there is
        // the hidden boot disk it was saved with, which stays hidden.
        bootDiskPhantom = drive !== undefined && drive.loaded && drive.mediaName === '';
        if (bootDiskPhantom) {
          u.setInfo(null);
          u.setName('');
          if (persist) clearDisk(unit, m.kind);
          return;
        }
      }
      const saved = persist && drive?.loaded ? disks.save(u.id) : null;
      u.setInfo(drive?.loaded ? disks.image?.(u.id) ?? null : null);
      u.setName(drive?.loaded ? drive.mediaName : '');
      if (!persist || !drive) return;
      if (saved && m.descriptor.ui.persistMedia) persistDisk(unit, saved.data, drive.mediaName || saved.name, m.kind);
      else if (!saved) clearDisk(unit, m.kind);
    });
  }
  const tape = m.services.tape;
  if (!tape) return;
  const source = tape.loaded ? tape.mountedBytes?.() ?? null : null;
  const state = tape.loaded && !source ? tape.stashState() : null;
  if (state?.casData) {
    reflectInstantCassette(state.casData, tape.name);
  } else if (source || state?.blocks?.length) {
    // A pulse deck holds the tape as blocks. Where it also kept the file they
    // came from, that is persisted. Otherwise a tape the snapshot left alone is
    // still the persisted one; any other cannot be persisted, so at least the
    // old one must not come back on a reload.
    const fileOf = (name: string): string => name.replace(/^.*[\\/]/, '');
    const same = fileOf(tape.name) === fileOf(tapeName());
    batch(() => {
      setTapeLoaded(true);
      if (source || !same) setTapeName(tape.name);
      setTapeBlocks([...tape.rawBlocks]);
      setCasBlocks([]);
      setCasPosition(-1);
      setTapePosition(tape.position);
      setTapePaused(tape.paused);
      setTapePlaying(tape.playing);
      syncTapeCounter();
    });
    if (persist) {
      if (source) persistTape(m.kind, source, tape.name);
      else if (!same) clearTape(m.kind);
    }
  } else {
    batch(() => {
      setTapeLoaded(false);
      setTapeName('');
      setTapeBlocks([]);
      setCasBlocks([]);
      setCasPosition(-1);
      setTapePosition(0);
      setTapePaused(true);
      setTapePlaying(false);
      syncTapeCounter();
    });
    if (persist) clearTape(m.kind);
  }
}

/** Unwrap a .zip and re-dispatch its (relevant) contents through loadFile. The
 *  archive is filtered by the machine's own MediaService declaration, so a
 *  format the machine accepts can never be dropped by the ZIP parser; the zip
 *  policy decides: offer every accepted entry ('all'), mount the first
 *  accepted entry ('media'), or reject archives outright ('none'). A machine
 *  that mounts whole archives (MediaService.mountArchive) is offered every
 *  file first. */
async function handleZip(data: Uint8Array, filename: string, unit: number | undefined, options: LoadOptions): Promise<void> {
  if (!machine) return;
  const policy = machine.descriptor.ui.zipPolicy;
  const accepted = machine.services.media.accepts().map(t => t.ext);
  if (policy === 'none') {
    setStatus(`ZIP archives are not supported here — load ${accepted.join(', ')} files directly`);
    return;
  }
  const media = machine.services.media;
  if (media.mountArchive) {
    let all;
    try { all = await unzip(data, ['']); } catch (e) { setStatus(`ZIP error: ${(e as Error).message}`); return; }
    const result = await media.mountArchive(all, filename);
    if (result) { await reflectMount(result, data, filename, unit, options); return; }
  }
  let entries;
  try { entries = await unzip(data, accepted); } catch (e) { setStatus(`ZIP error: ${(e as Error).message}`); return; }
  if (entries.length === 0) {
    setStatus(policy === 'media' ? `ZIP has no loadable media (${accepted.join('/')})` : 'ZIP is empty');
    return;
  }
  let picked = entries[0];
  if (entries.length > 1) {
    const name = await showFilePicker(entries.map(m => m.name));
    if (!name) { setStatus('No file selected'); return; }
    picked = entries.find(m => m.name === name)!;
  }
  await loadFile(picked.data, picked.name, unit, options);   // re-dispatch the extracted image
}

// ── Download / save ────────────────────────────────────────────────────────

/**
 * Save the running machine's snapshot in one of its formats.
 *
 * `format` is a token from one of the machine's `SnapshotService.formats()`
 * entries: `save` if the entry names one (the CPC's '2'/'3'), else its `ext`.
 * `ext` is the file extension to name the download with (the same format entry's
 * `ext`), so the CPC's version tokens still download as `.sna`. The service owns
 * how to serialise the format, so the shell needs no per-machine knowledge of
 * which formats exist or what to call them.
 */
export async function saveSnapshot(format: string, ext: string = format): Promise<void> {
  const m = machine;
  const snapshots = m?.services.snapshots;
  if (!m || !snapshots) { setStatus('No machine running'); return; }

  const wasPaused = emulationPaused();
  if (!wasPaused) m.stop();
  const filename = `zx84-${currentModel()}.${ext.replace(/^\./, '')}`;
  try {
    downloadFile(await snapshots.save(format), filename);
  } finally {
    if (!wasPaused) m.start();
  }
  setStatus(`Saved ${filename}`);
}

export function saveScreenshot(format: 'png' | 'scr' | 'mlt'): void {
  if (!machine) { setStatus('No machine running'); return; }

  if (format === 'scr' || format === 'mlt') {
    const screenData = machine.services.debug.screenExport(format);
    if (!screenData) {
      setStatus(format === 'mlt' ? 'No .mlt for the screen mode in use (hi-res has no attributes)' : '.scr not supported for this machine');
      return;
    }
    downloadFile(screenData, `screen.${format}`);
    setStatus(`Saved screen.${format}`);
  } else {
    if (!machine.display) { setStatus('No display available'); return; }
    const canvas = machine.display['canvas'] as HTMLCanvasElement;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'screen.png';
      a.click();
      URL.revokeObjectURL(url);
      setStatus('Saved screen.png');
    });
  }
}

/** Download what the machine has SAVEd to its cassette port. Offered only
 *  where the descriptor names 'tape-tap'; the machine owns what it recorded
 *  and what to call it. */
export function saveRecordedTape(): void {
  if (!machine) { setStatus('No machine running'); return; }
  const recorded = machine.services.tape?.recordedBytes?.() ?? null;
  if (!recorded) { setStatus('Nothing has been saved to tape yet'); return; }
  downloadFile(recorded.data, recorded.filename);
  setStatus(`Saved ${recorded.filename}`);
}

export function saveRAM(): void {
  if (!machine) { setStatus('No machine running'); return; }

  // Stop first, then read: the driver runs the machine between frames, so a
  // dump taken while it is live can land mid-instruction and catch banks or
  // paging half-updated. Every other export here has the same shape.
  const wasPaused = emulationPaused();
  if (!wasPaused) machine.stop();
  let ram;
  try {
    ram = machine.services.debug.ramExport();
    if (!ram) { setStatus('RAM save not supported for this machine'); return; }
    downloadFile(ram.data, ram.filename);
  } finally {
    if (!wasPaused) machine.start();
  }
  setStatus(`Saved ${ram.filename}`);
}

/** Download what the machine has sent its printer. Offered only where the
 *  descriptor names 'printer-txt'. */
export function savePrinterOutput(): void {
  if (!machine) { setStatus('No machine running'); return; }
  const out = machine.services.debug.printerExport?.() ?? null;
  if (!out) { setStatus('Nothing has been sent to the printer'); return; }
  downloadFile(out.data, out.filename);
  setStatus(`Saved ${out.filename}`);
}

// ── Tape transport ──────────────────────────────────────────────────────

export function tapeRewind(): void {
  if (!machine) return;
  machine.services.tape?.rewind();
  setTapePosition(0);
  syncTapeCounter();
}

export function tapePrev(): void {
  const svc = machine?.services.tape;
  if (!svc) return;
  const pos = svc.position;
  if (pos > 0) svc.seek(pos - 1);
  setTapePosition(svc.position);
  syncTapeCounter();
}

/** Press Play. A tape held by Pause carries on from where it is; one that is
 *  already running takes no notice. */
export function tapePlay(): void {
  const svc = machine?.services.tape;
  if (!svc) return;
  if (!svc.playing) svc.play();
  else if (svc.paused) svc.resume();
  setTapePaused(false);
  setTapePlaying(true);
  syncTapeCounter();
}

export function tapeStop(): void {
  const svc = machine?.services.tape;
  if (!svc) return;
  svc.stop();
  setTapePlaying(false);
  syncTapeCounter();
}

export function tapeTogglePause(): void {
  const svc = machine?.services.tape;
  if (!svc) return;
  if (svc.paused) svc.resume();
  else svc.pause();
  setTapePaused(svc.paused);
}

export function tapeNext(): void {
  const svc = machine?.services.tape;
  if (!svc) return;
  const pos = svc.position;
  if (pos < svc.rawBlocks.length) svc.seek(pos + 1);
  setTapePosition(svc.position);
  syncTapeCounter();
}

export function tapeSetPosition(pos: number): void {
  const svc = machine?.services.tape;
  if (!svc) return;
  svc.seek(pos);
  setTapePosition(pos);
  syncTapeCounter();
}

export function toggleAutoRewind(): void {
  settings.setTapeAutoRewind(!settings.tapeAutoRewind());
  settings.persistSetting('tape-auto-rewind', settings.tapeAutoRewind() ? 'on' : 'off');
}

export function ejectTape(): void {
  if (!machine) return;
  machine.services.tape?.eject();
  batch(() => {
    setTapeLoaded(false);
    setTapeName('');
    setTapeBlocks([]);
    setCasBlocks([]);
    setCasPosition(-1);
    setTapePosition(0);
    setTapePaused(true);
    setTapePlaying(false);
    syncTapeCounter();
  });
  clearTape(machine.kind);
  setStatus(machine.descriptor.ui.tape === 'instant' ? 'Cassette ejected' : 'Tape ejected');
}

/**
 * Download the currently loaded tape, byte-for-byte as it was loaded.
 */
export async function saveTape(): Promise<void> {
  if (!machine) { setStatus('No tape to save'); return; }
  const tape = await restoreTape(machine.kind);
  if (!tape) { setStatus('No tape to save'); return; }
  downloadFile(tape.data, tape.name);
}

// ── Disk transport (built-in drives A:..D:) ─────────────────────────────────

/** Per-unit pane signals for the built-in drives, indexed by unit number. */
interface DiskUnitSignals {
  readonly id: string;
  readonly setInfo: (v: DskImage | null) => void;
  readonly name: () => string;
  readonly setName: (v: string) => void;
  readonly setSide?: (v: number) => void;
}
const DISK_UNITS: readonly DiskUnitSignals[] = [
  { id: 'a', setInfo: setCurrentDiskInfo, name: currentDiskName, setName: setCurrentDiskName, setSide: setDiskSideA },
  { id: 'b', setInfo: setCurrentDiskInfoB, name: currentDiskNameB, setName: setCurrentDiskNameB, setSide: setDiskSideB },
  { id: 'c', setInfo: setCurrentDiskInfoC, name: currentDiskNameC, setName: setCurrentDiskNameC },
  { id: 'd', setInfo: setCurrentDiskInfoD, name: currentDiskNameD, setName: setCurrentDiskNameD },
];

/** Show which side of its disk drive `u` is reading. A disk always goes in
 *  side A up, so this follows every insert, not only a flip. */
function showSide(m: Machine, u: DiskUnitSignals): void {
  u.setSide?.(m.services.disks?.drives.find(d => d.id === u.id)?.side ?? 0);
}

/** One built-in drive's contents, carried across a machine rebuild. */
export interface CarriedDisk {
  readonly dirty?: boolean;
  readonly id: string;
  readonly image: DskImage;
  readonly name: string;
}

/**
 * Snapshot the built-in drives so a model switch can put them back.
 *
 * Switching *within* a family is the same discs in the same drives — a PCW8256
 * and a PCW8512 differ in RAM and drive count, not in what a disc is — and
 * ejecting them is never what was meant. Switching to another machine is a
 * different story, so the caller restores only when the kind is unchanged.
 * The hidden boot disk is not the user's and may be the wrong one for the new
 * model: the rebuilt machine fetches its own.
 */
export function captureBuiltinDisks(): CarriedDisk[] {
  const disks = machine?.services.disks;
  if (!disks) return [];
  const out: CarriedDisk[] = [];
  const drives = disks.drives;
  for (const u of DISK_UNITS) {
    if (u.id === 'a' && bootDiskPhantom) continue;
    const drive = drives.find(d => d.id === u.id);
    if (!drive) continue;
    const image = disks.image?.(u.id) ?? null;
    if (!image) continue;
    out.push({ id: u.id, image, name: u.name(), dirty: drive.dirty });
  }
  return out;
}

/** Show just one tip when several drives return together, preferring the boot drive. */
export function restoredDiskHint(): string | undefined {
  const hints = machine?.descriptor.ui.builtinDriveHints;
  if (!hints) return;
  const drives = machine?.services.disks?.drives;
  return hints.find((hint, i) => hint && drives?.some(d => d.id === DISK_UNITS[i]?.id && d.loaded));
}

/** Put `carried` back into the rebuilt machine's drives, and back on the pane.
 *  Drives the new model has not got (the 8512's B: on an 8256) are dropped. */
export function restoreBuiltinDisks(carried: readonly CarriedDisk[]): void {
  const m = machine;
  const disks = m?.services.disks;
  if (!m || !disks) return;
  for (const c of carried) {
    if (!disks.drives.some(d => d.id === c.id)) continue;
    const u = DISK_UNITS.find(x => x.id === c.id);
    if (!u) continue;
    disks.insert(c.id, c.image, c.name, c.dirty);
    if (c.id === 'a') bootDiskPhantom = false;   // it takes the hidden boot disk's place
    u.setInfo(disks.image?.(c.id) ?? null);
    u.setName(c.name);
    showSide(m, u);
  }
  const hint = restoredDiskHint();
  if (hint) setStatus(hint);
}

// ── Drives set up one at a time (ui.driveModels) ──────────────────────────

/**
 * Read the four pane slots back from the machine's drives, after the drive
 * list changed under them: each slot shows (and persists) whatever its drive
 * now holds, and a slot with no drive, or an empty one, is cleared. Without
 * this a removed drive's disk would come back on the next reload.
 */
function refreshBuiltinDrives(m: Machine): void {
  const disks = m.services.disks;
  if (!disks) return;
  DISK_UNITS.forEach((u, unit) => {
    const drive = disks.drives[unit];
    const saved = drive?.loaded ? disks.save(drive.id) : null;
    if (drive && saved) {
      u.setInfo(disks.image?.(drive.id) ?? null);
      u.setName(drive.mediaName);
      if (m.descriptor.ui.persistMedia) persistDisk(unit, saved.data, drive.mediaName, m.kind);
    } else {
      u.setInfo(null);
      u.setName('');
      u.setSide?.(0);
      clearDisk(unit, m.kind);
    }
  });
}

/** Record the machine's drive list as the user's setup for its kind. */
function saveDriveModels(m: Machine): void {
  const models = m.services.disks?.driveModels;
  if (models) settings.setDriveModelsFor(m.kind, models);
}

/** Add an empty drive below `unit`, of the same model; the drives under it
 *  move down, disks and all. */
export function addBuiltinDrive(unit: number): void {
  const m = machine;
  const disks = m?.services.disks;
  if (!m || !disks?.addDrive) return;
  if (!disks.addDrive(unit)) { setStatus('No room for another drive'); return; }
  saveDriveModels(m);
  refreshBuiltinDrives(m);
  setStatus(`Drive added below ${disks.drives[unit]?.label ?? ''}`.trim());
}

/** Remove a drive and its disk; the drives under it move up. */
export function removeBuiltinDrive(unit: number): void {
  const m = machine;
  const disks = m?.services.disks;
  if (!m || !disks?.removeDrive) return;
  const label = driveName(unit).replace(/^drive/, 'Drive');
  if (!disks.removeDrive(unit)) return;
  saveDriveModels(m);
  refreshBuiltinDrives(m);
  setStatus(`${label} removed`);
}

/** Set one drive's model; its disk stays in it. */
export async function setBuiltinDriveModel(unit: number, model: string): Promise<void> {
  const m = machine;
  const disks = m?.services.disks;
  if (!m || !disks?.setDriveModel) return;
  // A model whose ROM has to be fetched rebuilds the machine, after the choice
  // below is saved; the rebuild's promise is what the caller waits on.
  const rebuilt = disks.setDriveModel(unit, model);
  saveDriveModels(m);
  // A model that cannot keep the disk (a 1541's GCR disk in a 1581) empties its
  // drive: show that and drop the persisted copy.
  refreshBuiltinDrives(m);
  await rebuilt;
}

/** What a drive is called in a sentence: "drive A", "drive 8", "DSK1". The machine
 *  names its own drives. */
function driveName(unit: number): string {
  const id = DISK_UNITS[unit]?.id ?? '';
  const label = machine?.services.disks?.drives.find(d => d.id === id)?.label
    ?? machine?.descriptor.ui.builtinDriveLabels?.[unit] ?? `${id.toUpperCase()}:`;
  const name = label.replace(/^drive /i, '').replace(/:$/, '');
  return /^(?:[A-Z]|:?\d+)$/.test(name) ? `drive ${name}` : name;
}

/** The same at the start of a message. A lettered drive's disk has its letter. */
const diskIn = (unit: number): string =>
  driveName(unit).replace(/^drive (?=[A-Z]$)/, 'Disk ').replace(/^drive/, 'Drive');

export function ejectDisk(unit: number = 0): void {
  const disks = machine?.services.disks;
  const u = DISK_UNITS[unit];
  if (!machine || !disks || !u) return;
  disks.eject(u.id);
  clearDisk(unit, machine.kind);
  u.setInfo(null);
  u.setName('');
  u.setSide?.(0);
  if (unit === 0) setDiskInfoHtml('');
  setStatus(`${diskIn(unit)}: ejected`);
  // Ejecting a real disk from drive 0 may re-expose the hidden boot disk.
  if (unit === 0 && machine.descriptor.ui.bootDisk) {
    bootDiskPhantom = false;
    void applyBootDisk();
  }
}

export function insertBlankDisk(image: DskImage, name: string, unit: number): void {
  const disks = machine?.services.disks;
  const u = DISK_UNITS[unit];
  if (!machine || !disks || !u) return;
  disks.insert(u.id, image, name);
  if (unit === 0) bootDiskPhantom = false;   // a real disk now occupies drive 0
  let file = name;
  if (machine.descriptor.ui.persistMedia) {
    // Persist it like any other disk, or a reload would bring back whatever was
    // in the drive before. It is read back as a file, so it needs a file's name:
    // the menu's label ("Blank 720K DS/80T") with the format's extension.
    const saved = disks.save(u.id);
    if (saved) {
      const ext = saved.name.slice(saved.name.lastIndexOf('.'));
      const stem = name.toLowerCase().endsWith(ext.toLowerCase()) ? name.slice(0, -ext.length) : name;
      file = `${stem.replace(/[\\/]/g, ' ')}${ext}`;
      if (file !== name) disks.insert(u.id, image, file);
      persistDisk(unit, saved.data, file, machine.kind);
    } else {
      clearDisk(unit, machine.kind);
    }
  }
  u.setInfo(image);
  u.setName(file);
  showSide(machine, u);
}

// ── RAM-card drive ────────────────────────────────────────────────────────
//
// The machine keeps the card's contents itself, so nothing here is persisted.

/** The machine's RAM-card drive as it stands, or null when it has none. */
export function cardDrive(): DriveDescriptor | null {
  return machine?.services.disks?.drives.find(d => d.id === 'card') ?? null;
}

export function insertBlankCard(bytes: number): void {
  const disks = machine?.services.disks;
  if (!disks || !cardDrive()) return;
  disks.insert('card', new Uint8Array(bytes), 'blank.card');
  setStatus(`Blank ${bytes >> 10}K memory card inserted`);
}

export function ejectCard(): void {
  machine?.services.disks?.eject('card');
  setStatus('Memory card: ejected');
}

export function saveCard(): void {
  const saved = machine?.services.disks?.save('card');
  if (!saved) { setStatus('No memory card in the slot'); return; }
  downloadFile(saved.data, saved.name);
}

// ── Hidden default boot disk ──────────────────────────────────────────────

let bootDiskPhantom = false;

/** Reset the phantom flag (a fresh FDC on the new machine). Called by lifecycle
 *  on every machine (re)build. */
export function resetBootDiskPhantom(): void { bootDiskPhantom = false; }

/** Reconcile the machine-declared boot disk with its profile and drive 0. */
export async function applyBootDisk(): Promise<void> {
  const m = machine;
  const disks = m?.services.disks;
  const request = disks?.bootDisk ?? null;
  if (!m || !disks || !m.descriptor.ui.bootDisk) { bootDiskPhantom = false; return; }
  const want = request !== null && currentDiskName() === '';
  if (want && !bootDiskPhantom) {
    const data = await romManager.fetchBootDisk(request.source, request.cacheKey);
    if (!data) return;                         // unavailable → option is a no-op
    const current = machine?.services.disks?.bootDisk ?? null;
    if (
      machine === m &&
      current?.cacheKey === request.cacheKey &&
      currentDiskName() === ''
    ) {
      try {
        disks.insert('a', current.parse(data.slice()), '');
        bootDiskPhantom = true;
      } catch {
        return;
      }
    }
  } else if (!want && bootDiskPhantom) {
    disks.eject('a');
    bootDiskPhantom = false;
  }
}

// ── Phantom default boot cartridge (machines with no on-board ROM) ─────────

/**
 * Boot the cartridge slot for machines that declare `ui.bootCartridge` (CPC
 * Plus / GX4000). Restores a persisted user cartridge if one exists; otherwise
 * hidden-mounts the machine's default firmware cartridge with an empty name, so
 * the ROM pane shows the slot as unoccupied (a real cartridge is the only thing
 * with a name). A user cartridge later supersedes it (see reflectMount);
 * ejecting re-exposes it. Machine-agnostic — the image source comes from the
 * machine entry's `bootCartridgeSource` hook, or from `RomService.bootCartridge`
 * for a machine whose user can turn it off.
 *
 * True when the slot has a cartridge in it. Calls made while one is being fetched
 * share it.
 */
export function applyBootCartridge(): Promise<boolean> {
  const m = machine;
  if (!m || !m.descriptor.ui.bootCartridge) return Promise.resolve(false);
  if (bootCartridgeJob?.machine === m) return bootCartridgeJob.done;
  const job = { machine: m, done: fitBootCartridge(m) };
  bootCartridgeJob = job;
  return job.done.finally(() => { if (bootCartridgeJob === job) bootCartridgeJob = null; });
}

let bootCartridgeJob: { readonly machine: Machine; readonly done: Promise<boolean> } | null = null;

/** Show in the ROM pane whether the machine's default cartridge is in. */
export function syncDefaultCartridge(): void {
  setDefaultCartridgeName(machine?.services.roms.cartridge?.defaultName ?? '');
}

async function fitBootCartridge(m: Machine): Promise<boolean> {
  const slot = m.services.roms.cartridge;
  if (!slot) return false;
  if (slot.name !== '' || slot.defaultName) return true;   // a cartridge is already in

  // A user cartridge persisted from a previous session takes precedence.
  const saved = await restoreCartridge(m.kind);
  if (saved && machine === m && slot.name === '') {
    try {
      slot.insert(saved.data, saved.name);
      setCartridgeNameSig(saved.name);
      setStatus(`Cartridge: ${saved.name}`);
      return true;
    } catch { /* corrupt persisted cart → fall through to the default firmware */ }
  }

  // Otherwise hidden-mount the machine's default firmware cartridge.
  const request = m.services.roms.bootCartridge;
  const source = entryForModel(m.model).bootCartridgeSource?.(m.model, m.descriptor.locale, selectedFirmware(m.model));
  if (!request && !source) return false;
  const data = request
    ? await romManager.fetchBootCartridge(request.sources, request.unpack, () => setStatus(`Fetching ${request.label}…`))
    : await romManager.fetchBootCartridge([source!]);
  if (machine !== m) return false;
  if (slot.name !== '') return true;
  // The user may have picked another meanwhile, or none.
  if (request && m.services.roms.bootCartridge?.label !== request.label) return fitBootCartridge(m);
  if (!data) {
    if (request) setStatus(`${request.label} could not be downloaded`);
    return false;
  }
  slot.insert(data, '');   // empty name → the slot is still the user's to fill
  syncDefaultCartridge();
  return true;
}

/** Pick the cartridge the TI-99/4A has in its port while the user has none in it
 *  ('none' for an empty one), and change them over at once. */
export function setTi99Cartridge(id: string): void {
  settings.setTextSetting('ti99-cartridge', id);
  applyDisplaySettings();
  const roms = machine?.kind === 'ti99' ? machine.services.roms : null;
  const inside = roms?.cartridge?.defaultName;
  if (inside && inside !== roms?.bootCartridge?.label) roms!.cartridge!.eject();
  syncDefaultCartridge();
  void applyBootCartridge();
}

/** Toggle the "Xtal DOS" hardware option and apply it immediately. */
export function setEinsteinXtalDosEnabled(on: boolean): void {
  settings.setEinsteinXtalDos(on);
  settings.persistSetting('einstein-xtaldos', on ? 'on' : 'off');
  machine?.services.disks?.setBootDiskEnabled?.(on);
  void applyBootDisk();
}

/** Toggle the TRS-80's "LDOS" hardware option and apply it immediately: the
 *  system disk goes into an empty drive :0 (or comes out again). */
export function setTrs80LdosEnabled(on: boolean): void {
  settings.setTrs80Ldos(on);
  settings.persistSetting('trs80-ldos', on ? 'on' : 'off');
  machine?.services.disks?.setBootDiskEnabled?.(on);
  void applyBootDisk();
}

/** Toggle the Osborne 1's "CP/M" hardware option and apply it immediately. */
export function setOsborneCpmEnabled(on: boolean): void {
  settings.setOsborneCpm(on);
  settings.persistSetting('osborne-cpm', on ? 'on' : 'off');
  machine?.services.disks?.setBootDiskEnabled?.(on);
  void applyBootDisk();
}

/** Fit the Osborne 1's "CP/M" and put its disk in an empty drive A, ready to
 *  start from. */
export async function fitOsborneCpm(): Promise<void> {
  setOsborneCpmEnabled(true);
  await applyBootDisk();
}

/**
 * Flip a combined "flippy" disk in drive `unit` (0 = A:, 1 = B:) to its other side.
 */
export function flipDisk(unit: number): void {
  const disks = machine?.services.disks;
  const u = DISK_UNITS[unit];
  if (!disks?.flipSide || !u) return;
  const newSide = disks.flipSide(u.id);
  if (newSide === null) return;
  u.setSide?.(newSide);
  setStatus(`${diskIn(unit)}: flipped to Side ${newSide ? 'B' : 'A'}`);
}

export function saveDisk(unit: number): void {
  const disks = machine?.services.disks;
  const u = DISK_UNITS[unit];
  if (!machine || !disks || !u) return;
  const saved = disks.save(u.id);
  if (!saved) { setStatus(`No disk in ${driveName(unit)}`); return; }
  // Keep the pane's mounted name (the service falls back to a generic base).
  const name = u.name();
  const base = name.replace(/\.[^.]+$/, '');
  const ext = saved.name.slice(saved.name.lastIndexOf('.'));
  downloadFile(saved.data, base ? `${base}${ext}` : saved.name);
}

export function loadDiskToUnit(data: Uint8Array, filename: string, unit: number): void {
  const disks = machine?.services.disks;
  const u = DISK_UNITS[unit];
  if (!machine || !disks || !u) { setStatus('Load a ROM first'); return; }
  const wasPaused = emulationPaused();
  machine.stop();
  try {
    const image = parseFloppyImage(data);
    disks.insert(u.id, image, filename);
    if (unit === 0) bootDiskPhantom = false;
    u.setInfo(image);
    u.setName(filename);
    showSide(machine, u);
    if (machine.descriptor.ui.persistMedia) {
      if (unit === 0) persistLastFile(data, filename);
      persistDisk(unit, data, filename, machine.kind);
    }
    setStatus(`${diskIn(unit)}: loaded: ${filename}`);
  } catch (e) {
    setStatus(`Disk error: ${(e as Error).message}`);
  } finally {
    if (!wasPaused) machine.start();
  }
}

// ── Joystick / mouse routing ────────────────────────────────────────────

export function joyPressForType(dir: string, pressed: boolean, mode: string, player = 0, source?: string): void {
  machine?.services.input.joystick?.press(dir, pressed, mode, player, source);
}

/** The id of the captured mouse interface, from `ui.mouseTypes`, or null. */
export type MouseMode = string | null;

export function setMouseMode(mode: MouseMode): void {
  machine?.services.input.mice?.setMode(mode);
}

export function updateMousePosition(dx: number, dy: number, mode: MouseMode): void {
  machine?.services.input.mice?.motion(dx, dy, mode);
}

export function setMouseButton(button: number, pressed: boolean, mode: MouseMode): void {
  machine?.services.input.mice?.button(button, pressed, mode);
}

/** Point the light gun or pen at a place on the picture shown (fractions from its top
 *  left), or away from the screen. */
export function aimLightSensor(point: { x: number; y: number } | null): void {
  machine?.services.input.lightSensor?.aim(point);
}

export function setLightSensorTrigger(pulled: boolean): void {
  machine?.services.input.lightSensor?.trigger(pulled);
}

// ── Per-kind tape stash (family-independent decks) ─────────────────────────

/** A loaded tape parked while another machine family is active. Decks are kept
 *  independent per platform *kind*: switching across incompatible families
 *  stashes the outgoing tape under its own kind and restores the incoming
 *  kind's own tape (if any). The state itself is machine-provided
 *  (TapeService.stashState — deck blocks or cassette bytes). */
interface TapeStash {
  name: string;
  state: TapeStashState;
}
const tapeStashes: Partial<Record<MachineKind, TapeStash>> = {};

/** Stash the outgoing machine's tape under its own platform kind. */
export function stashOutgoingTape(m: Machine): void {
  const state = m.services.tape?.stashState() ?? null;
  tapeStashes[m.kind] = state ? { name: tapeName(), state } : undefined;
}

/** Restore the tape stashed for the NEW machine's platform kind (if any). */
export function restoreTapeForMachine(m: Machine): void {
  const stash = tapeStashes[m.kind];
  const svc = m.services.tape;
  const clearTapeSignals = () => batch(() => {
    setTapeLoaded(false);
    setTapeName('');
    setTapeBlocks([]);
    setCasBlocks([]);
    setCasPosition(-1);
    setTapePosition(0);
    setTapePaused(true);
    setTapePlaying(false);
    syncTapeCounter();
    setTurboMode(false);
  });
  if (svc && stash?.state.casData) {
    // Instant cassette: re-mount and reflect the machine-parsed block list.
    svc.restoreStash(stash.state, stash.name);
    reflectInstantCassette(stash.state.casData, stash.name);
    setTurboMode(false);
  } else if (svc && stash?.state.blocks && stash.state.blocks.length > 0) {
    svc.restoreStash(stash.state, stash.name);
    // A model change always rewinds: the rebuilt machine boots from scratch, so
    // a tape carried across restarts at its first block rather than resuming
    // mid-load against a loader that never queued it.
    svc.seek(0);
    batch(() => {
      setTapeLoaded(true);
      setTapeName(stash.name);
      setTapeBlocks([...stash.state.blocks!]);
      setTapePosition(0);
      setTapePaused(stash.state.paused ?? true);
      setTapePlaying(false);
      syncTapeCounter();
      setTurboMode(false);
    });
  } else {
    clearTapeSignals();
  }
}

// ── Restore persisted media (tape + disks) without resetting ─────────

export async function restoreMedia(): Promise<void> {
  if (!machine) return;
  const m = machine;

  // Restore the tape persisted for THIS platform (kept isolated per machine
  // kind). The machine's TapeService parses its own formats.
  const tape = await restoreTape(machine.kind);
  const tapeSvc = machine.services.tape;
  if (tape && tapeSvc) {
    if (machine.descriptor.ui.tape === 'instant') {
      mountInstantCassette(tape.data, tape.name);
    } else if (await tapeSvc.mountBytes(tape.data, tape.name)) {
      batch(() => {
        setTapeLoaded(true);
        setTapeName(tape.name);
        setTapeBlocks([...tapeSvc.rawBlocks]);
        setTapePosition(0);
        setTapePaused(true);
        setTapePlaying(false);
        syncTapeCounter();
      });
    }
  }

  // Restore disks into the built-in drives (uPD765A / WD1772 machines).
  const disks = machine.services.disks;
  if (disks) {
    for (let unit = 0; unit < (machine.descriptor.ui.builtinDrives ?? 2); unit++) {
      const u = DISK_UNITS[unit];
      if (!u) continue;
      const id = u.id;
      // A machine with a variable drive list restores only into drives it has, and
      // so does one whose drives are not all floppies: the disks are kept for the
      // whole family, and an NC100 must not be handed an NC200's.
      const { driveModels, cardDrive } = m.descriptor.ui;
      if ((driveModels || cardDrive) && !disks.drives.some(d => d.id === id)) continue;
      const disk = await restoreDisk(unit, m.kind);
      if (!disk) continue;
      // Re-mount through the machine's OWN media service, exactly as a fresh
      // load does. Parsing here instead meant a restore only understood the
      // formats the generic detector knows — enough for a +3 .dsk, but not for
      // a disk image that is routed by content and routinely arrives
      // gzipped or zipped inside a name that says `.dsk`. The machine is the declared
      // owner of "what is this file and which drive does it belong in", and a
      // reload has no business deciding that differently from a drag-drop.
      let result: MountResult | null = null;
      try {
        result = await m.services.media.mount(disk.data, disk.name, id);
      } catch { /* ignore corrupt data */ }
      if (machine !== m || !result?.ok || result.target !== id) continue;
      u.setInfo(disks.image?.(id) ?? null);
      u.setName(disk.name);
      showSide(m, u);
    }

    await restorePeripheralDrives(disks);
    const hint = machine === m && restoredDiskHint();
    if (hint) setStatus(hint);
  }
}

// ── Transcribe / renderer ──────────────────────────────────────────────────

export function toggleTranscribeMode(mode: 'text'): void {
  if (transcribeMode() === mode) {
    setTranscribeMode('off');
  } else {
    setTranscribeMode(mode);
  }
}

export function switchRenderer(mode: 'webgl' | 'canvas'): void {
  settings.setRenderer(mode);
  settings.persistSetting('renderer', mode);
}
