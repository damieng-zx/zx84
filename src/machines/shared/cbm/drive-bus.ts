/**
 * The disk drives plugged into a Commodore, whichever bus carries them: the
 * serial (IEC) bus of the C64 and its relations (`serial-bus.ts`), or the
 * PET's IEEE-488 (`ieee-bus.ts`).
 *
 * Up to four drives, devices 8 to 11: a drive's place in the list is its device
 * number. Each drive is a computer with its own clock, and the machine brings
 * them up to its time (`syncTo`) at each bus access and at frame end.
 *
 * That clock counts from the drive's own power-on, not the computer's: a drive
 * fitted, moved or given a new ROM while the computer runs starts then, and
 * has no past to catch up on.
 *
 * A bus says which models it takes, makes them, and tells them what the
 * computer does to its lines (`update`).
 */

import type { AuxRomRequest } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import {
  CBM_DRIVE_ROM_SOURCES, CBM_MAX_DRIVES, isCbmDriveModel, type CbmDriveModel, type CbmDriveUnit,
} from './drive/drive-unit.ts';

export abstract class CbmDriveBus {
  protected _drives: CbmDriveUnit[] = [];
  /** The drives the Drives pane has set up, one model each: what the next
   *  build fits (kept while the drives are unplugged). */
  driveModels: CbmDriveModel[];

  /** When each drive was powered on: the computer's time, in the drive's own
   *  cycles. A drive with no entry has just been powered on, and starts at the
   *  time the computer next brings it up to. */
  private readonly startedAt = new WeakMap<CbmDriveUnit, number>();
  /** Each drive's power-on time and the cycle it is to run to, for `syncTo`. */
  private readonly starts = new Float64Array(CBM_MAX_DRIVES);
  private readonly goals = new Float64Array(CBM_MAX_DRIVES);

  /** `defaultModel` is the drive a machine starts with, and what stands in for
   *  one this bus does not take. */
  protected constructor(readonly defaultModel: CbmDriveModel) {
    this.driveModels = [defaultModel];
  }

  /** Whether a drive of `model` can be at `place` (0 is device 8) here. */
  abstract canFit(model: CbmDriveModel, place: number): boolean;
  /** A new, empty drive of a model that `canFit`. */
  protected abstract buildDrive(model: CbmDriveModel): CbmDriveUnit;
  /** Tell the drives which lines the computer pulls low (after it changed
   *  its side of the bus, or the drives changed). */
  abstract update(): void;
  /** Where a drive added at `at` can go. */
  insertPlace(at: number): number { return at; }

  private makeDrive(model: CbmDriveModel, place: number): CbmDriveUnit {
    if (!this.canFit(model, place)) throw new Error(`a ${model} cannot be device ${8 + place} on this machine`);
    return this.buildDrive(model);
  }

  /** A drive list from a setting: one to four models, each one this bus can
   *  have at its place, else its usual drive, so the others keep their places. */
  normalizeModels(value: unknown): CbmDriveModel[] {
    const models = Array.isArray(value) ? value.filter(isCbmDriveModel).slice(0, CBM_MAX_DRIVES) : [];
    if (models.length === 0) return [this.defaultModel];
    return models.map((m, i) => (this.canFit(m, i) ? m : this.defaultModel));
  }

  /** The disk drives on the bus, device 8 first; none while unplugged. */
  get drives(): readonly CbmDriveUnit[] { return this._drives; }
  /** The first drive (device 8), or null when none is fitted. */
  get drive(): CbmDriveUnit | null { return this._drives[0] ?? null; }
  /** The model of the first drive in the setup. */
  get driveModel(): CbmDriveModel { return this.driveModels[0] ?? this.defaultModel; }
  /** Any drive is on the bus. */
  get fitted(): boolean { return this._drives.length > 0; }

  /** Bring the drives up to the computer's cycle `t`, at `hostHz`. More than
   *  one take turns, the furthest behind going next, since each can see what
   *  the others do to the lines. */
  syncTo(t: number, hostHz: number): void {
    const drives = this._drives;
    if (drives.length === 1) { this.runDrive(drives[0], t, hostHz); return; }
    const { starts, goals } = this;
    for (let i = 0; i < drives.length; i++) {
      goals[i] = this.goalOf(drives[i], t, hostHz);
      starts[i] = this.startedAt.get(drives[i])!;
    }
    for (;;) {
      let next: CbmDriveUnit | null = null;
      let behind = Infinity;
      for (let i = 0; i < drives.length; i++) {
        const d = drives[i];
        if (!d.hasRom || d.cycles >= goals[i]) continue;
        const at = (starts[i] + d.cycles) / d.clockHz;    // by the computer's clock
        if (at < behind) { behind = at; next = d; }
      }
      if (!next) return;
      next.runTo(next.cycles + 1);          // one instruction
    }
  }

  /** What a drive's own clock reads when the computer's is at `t`. One that has
   *  just been powered on starts there. */
  private goalOf(d: CbmDriveUnit, t: number, hostHz: number): number {
    const now = Math.floor(t * d.clockHz / hostHz);
    let start = this.startedAt.get(d);
    if (start === undefined) this.startedAt.set(d, start = now);
    return now - start;
  }

  protected runDrive(d: CbmDriveUnit, t: number, hostHz: number): void {
    d.runTo(this.goalOf(d, t, hostHz));
  }

  /** Every drive starts over with the computer, whose clock is back at 0. */
  reset(): void {
    if (this._drives.length === 0) return;
    for (const d of this._drives) {
      d.reset();
      this.startedAt.set(d, 0);
    }
    this.update();
  }

  /** Power one drive off and on while the computer runs. */
  private restart(d: CbmDriveUnit): void {
    d.reset();
    this.startedAt.delete(d);
  }

  /** Take every drive off the bus; the setup stays for the next build. */
  unplug(): void { this._drives = []; }

  /** Give each drive the device number its place dictates. A drive that moved
   *  starts over (the DOS reads its jumpers at power-on); write protect belongs
   *  to the place, as the pane's switch does, not to the drive that sits there. */
  private renumber(protect: readonly boolean[]): void {
    this._drives.forEach((d, i) => {
      const moved = d.unit !== i;
      d.unit = i;
      const want = protect[i] ?? false;
      if (d.writeProtected !== want) d.setWriteProtect(want);
      if (moved && d.hasRom) this.restart(d);
    });
    this.driveModels = this._drives.map(d => d.model);
    this.linkPeers();
    this.update();
  }

  /** Fit these drives, device 8 first. A drive already in its place keeps its
   *  disk if the model is the same; the others are new and empty. */
  fitDrives(models: readonly CbmDriveModel[]): void {
    const old = this._drives;
    this._drives = models.map((model, i) => {
      const drive = old[i]?.model === model ? old[i] : this.makeDrive(model, i);
      drive.unit = i;
      return drive;
    });
    if (models.length > 0) this.driveModels = [...models];
    this.linkPeers();
    this.update();
  }

  /** Show each drive the others, whose pulls it reads on the bus. */
  private linkPeers(): void {
    for (const d of this._drives) d.peers = this._drives.filter(other => other !== d);
  }

  /** Put the DOS ROM in every drive of that model. */
  installDriveRom(model: CbmDriveModel, rom: Uint8Array): void {
    for (const d of this._drives) {
      if (d.model !== model) continue;
      d.loadRom(rom);                            // which resets it
      this.startedAt.delete(d);
    }
    this.update();
  }

  /** Fit a drive running the DOS in `rom` (the 16K image of a 1541, the 32K
   *  of a 1571 or 1581), or take every drive off the bus (null). With no drive
   *  of that model fitted yet, it becomes the one drive. */
  installDrive(rom: Uint8Array | null, model: CbmDriveModel = this.driveModel): void {
    if (rom === null) { this.unplug(); return; }
    if (!this._drives.some(d => d.model === model)) this.fitDrives([model]);
    this.installDriveRom(model, rom);
  }

  /** The ROM of a fitted drive of `model`, to lend a new one. */
  private romOf(model: CbmDriveModel): Uint8Array | undefined {
    return this._drives.find(d => d.model === model && d.hasRom)?.rom;
  }

  /** Put an empty drive of `model` at place `at`, the drives from there moving
   *  down a device number. Needs a drive of that model fitted already, whose
   *  ROM it copies; false when there is no room. */
  insertDriveAt(at: number, model: CbmDriveModel): boolean {
    if (this._drives.length >= CBM_MAX_DRIVES) return false;
    const rom = this.romOf(model);
    if (!rom) return false;
    const place = Math.max(0, Math.min(at, this._drives.length));
    if (!this.canFit(model, place) || this._drives.some((d, i) => i >= place && !this.canFit(d.model, i + 1))) return false;
    const protect = this._drives.map(d => d.writeProtected);
    const drive = this.makeDrive(model, place);
    drive.loadRom(rom);
    this._drives.splice(place, 0, drive);
    this.renumber(protect);
    return true;
  }

  /** Take a drive out with its disk, the drives under it moving up. */
  removeDriveAt(index: number): boolean {
    if (this._drives.length <= 1 || index < 0 || index >= this._drives.length) return false;
    const protect = this._drives.map(d => d.writeProtected);
    this._drives.splice(index, 1);
    this.renumber(protect);
    return true;
  }

  /** Swap one drive for another model, with its ROM from a drive of that model
   *  already fitted; false when there is none (the machine must be rebuilt). */
  replaceDriveAt(index: number, model: CbmDriveModel): boolean {
    const rom = this.romOf(model);
    if (!rom || index < 0 || index >= this._drives.length || !this.canFit(model, index)) return false;
    const protect = this._drives.map(d => d.writeProtected);
    const drive = this.makeDrive(model, index);
    drive.loadRom(rom);
    this._drives[index] = drive;
    this.renumber(protect);
    return true;
  }

  /** The DOS ROMs the fitted drives need, one request per model, fetched
   *  before the machine starts. `keyPrefix` names the cache entries and the
   *  failure signals (`<prefix><model>-rom`, `<prefix><model>`). */
  romRequests(keyPrefix: string): AuxRomRequest[] {
    return [...new Set(this._drives.map(d => d.model))].map((model): AuxRomRequest => ({
      cacheKey: `${keyPrefix}${model}-rom`,
      source: CBM_DRIVE_ROM_SOURCES[model],
      fetchingMsg: `Fetching ${model} DOS ROM...`,
      loadedMsg: (bytes) => `${model} DOS ROM loaded (${bytes} bytes)`,
      failMsg: `Failed to load the ${model} DOS ROM: disk drive unavailable`,
      failId: keyPrefix + model,
      apply: (data) => this.installDriveRom(model, data),
      awaitLoad: true,
    }));
  }

  // ── Snapshots ────────────────────────────────────────────────────────────

  /** One DRVM (the model, and when it was powered on: -1 for just now), DRV
   *  and MEDA (the disk, when `withMedia`) section for each drive with a ROM,
   *  device 8 first. */
  saveState(w: StateWriter, withMedia: boolean): void {
    for (const drive of this._drives) {
      if (!drive.hasRom) continue;
      w.section('DRVM', () => { w.str(drive.model); w.f64(this.startedAt.get(drive) ?? -1); });
      w.section('DRV ', () => drive.saveState(w));
      w.section('MEDA', () => {
        w.bool(withMedia);
        if (withMedia) drive.saveDisk(w);
      });
    }
  }

  /** Read the drive sections back into the drives fitted (which must match
   *  them, model for model); drives the snapshot did not have start over.
   *  Returns whether the snapshot carried its disks (true when it has no
   *  drives). A missing DRVM section (states from before the 1581) is a 1541;
   *  one with no power-on time is from when every drive started with the
   *  computer. */
  loadState(r: StateReader): boolean {
    let withMedia = true;
    let n = 0;
    while (r.peekSection('DRVM') || r.peekSection('DRV ')) {
      let model: CbmDriveModel = '1541';
      let start = 0;
      if (r.peekSection('DRVM')) {
        const drvm = r.section('DRVM');
        const named = drvm.str();
        if (isCbmDriveModel(named)) model = named;
        if (drvm.remaining > 0) start = drvm.f64();
      }
      const state = r.section('DRV ');
      const media = r.section('MEDA');
      withMedia = media.bool();
      if (this._drives.length > 0) {
        const drive = this._drives[n];
        if (!drive) {
          throw new Error(`This snapshot has more drives than are set up: add drives in the Drives pane first (it has ${n + 1} or more)`);
        }
        if (drive.model !== model) {
          throw new Error(`This snapshot has a ${model} drive as device ${8 + n}: set that drive to a ${model} in the Drives pane first`);
        }
        if (drive.hasRom) {
          drive.loadState(state);
          if (start < 0) this.startedAt.delete(drive); else this.startedAt.set(drive, start);
          if (withMedia) drive.loadDisk(media);
        }
      }
      n++;
    }
    for (let i = n; i < this._drives.length; i++) if (this._drives[i].hasRom) this.restart(this._drives[i]);
    this.update();
    return withMedia;
  }
}
