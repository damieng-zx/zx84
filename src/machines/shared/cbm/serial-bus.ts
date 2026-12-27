/**
 * The Commodore serial (IEC) bus and the disk drives on it, as any Commodore
 * with a serial port (the C64, the VIC-20) sees them.
 *
 * Three open-collector lines, ATN, CLK and DATA: a line is low while the
 * computer or any drive pulls it. The computer owns how it drives its side
 * (CIA 2 port A on the 64, the two VIAs on the VIC-20) and hands the bus a
 * function that reads that side back; the bus tells the drives, and answers
 * which lines the drives pull.
 *
 * Up to four drives, devices 8 to 11, each a 1541, 1541-II, 1571 or 1581. A drive's
 * place on the bus is its device number. A Plus/4 or C16 can also have a 1551 as
 * device 8 or 9: it is kept in the same list, one drive to a number, and run in
 * step with the others, but it is on the expansion port, where the machine
 * reaches it, and leaves the serial lines alone. Each drive keeps its own clock; the
 * computer brings them up to its time (`syncTo`) at each bus access and at
 * frame end.
 *
 * That clock counts from the drive's own power-on, not the computer's: a drive
 * fitted, moved or given a new ROM while the computer runs starts then, and
 * has no past to catch up on.
 *
 * The C128 adds a fast serial (burst) bus: the computer's CIA 1 and a 1571's
 * CIA are wired SP to SP and CNT to CNT (the bus's DATA and SRQ lines), and
 * whichever end its direction pin makes the sender shifts bytes out for the
 * other to shift in (`attachFastSerial`). Each bit is handed across as its
 * sender shifts it, to the receiver at the moment it is delivered: both ends
 * are brought up to the same time at every bus access, so a bit is seen by
 * the receiver no later than the access that follows it.
 */

import type { Mos6526 } from '@/cores/mos6526.ts';
import type { AuxRomRequest } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { Drive1541 } from './drive/drive-1541.ts';
import { Drive1571 } from './drive/drive-1571.ts';
import { Drive1581 } from './drive/drive-1581.ts';
import {
  CBM_1551_DRIVES, CBM_DRIVE_ROM_SOURCES, CBM_MAX_DRIVES, driveFitsAt, isCbmDriveModel, type CbmDriveModel, type CbmDriveUnit,
} from './drive/drive-unit.ts';

/** The bits of the computer's side of the bus, as its `hostLines` reports
 *  them: a set bit is a line the computer holds low. */
export const IEC_ATN = 0x01;
export const IEC_CLK = 0x02;
export const IEC_DATA = 0x04;

/**
 * Cycles from a write to a CIA port until the drives can read it on the bus.
 * The 6526's data sheet gives its port pins up to 960 ns to follow a write, so
 * they are not there to be read until the next cycle. Loaders that send two
 * bits at a time with no handshake (Mega Starforce Remix's) are timed so
 * closely that a drive that saw the write at once would now and then answer a
 * bit pair too early, and one that saw it two cycles on, too late.
 */
const CIA_OUTPUT_DELAY = 1;

export class CbmSerialBus {
  private _drives: CbmDriveUnit[] = [];
  /** The drives the Drives pane has set up, one model each: what the next
   *  build fits (kept while the drives are unplugged). */
  driveModels: CbmDriveModel[] = ['1541'];

  /** The computer's fast serial end: its CIA, its clock in Hz, and whether its
   *  direction pin (the MMU's FSDIR) has it sending. Null on a machine without
   *  one. */
  private fastHost: { cia: Mos6526; hz: number } | null = null;
  fastHostTransmits = false;
  /** Each drive's hand-off function, made once so it can be told apart. */
  private readonly fastWires = new Map<CbmDriveUnit, (bit: number) => void>();
  /** When each drive was powered on: the computer's time, in the drive's own
   *  cycles. A drive with no entry has just been powered on, and starts at the
   *  time the computer next brings it up to. */
  private readonly startedAt = new WeakMap<CbmDriveUnit, number>();
  /** Each drive's power-on time and the cycle it is to run to, for `syncTo`. */
  private readonly starts = new Float64Array(CBM_MAX_DRIVES);
  private readonly goals = new Float64Array(CBM_MAX_DRIVES);

  /** `hostLines` reads which lines the computer holds low now
   *  (`IEC_ATN | IEC_CLK | IEC_DATA`). `make1551` builds a 1551, on a machine
   *  with the expansion port for one. */
  constructor(private readonly hostLines: () => number, private readonly make1551?: () => CbmDriveUnit) {}

  /** Whether a drive of `model` can be at `place` (0 is device 8) here. */
  canFit(model: CbmDriveModel, place: number): boolean {
    return driveFitsAt(model, place, this.make1551 !== undefined);
  }

  private makeDrive(model: CbmDriveModel, place: number): CbmDriveUnit {
    if (!this.canFit(model, place)) throw new Error(`a ${model} cannot be device ${8 + place} on this machine`);
    if (model === '1551') return this.make1551!();
    if (model === '1581') return new Drive1581();
    return model === '1571' ? new Drive1571() : new Drive1541(model);
  }

  /** Where a drive added at `at` can go: past the last 1551 when it would
   *  otherwise push that one down to device 10. */
  insertPlace(at: number): number {
    const last = this.driveModels.lastIndexOf('1551');
    return last >= at && last + 1 >= CBM_1551_DRIVES ? last + 1 : at;
  }

  /** Wire the computer's CIA (running at `hostHz`) to the fast serial pins of
   *  the drives on the bus, and the drives fitted later. */
  attachFastSerial(cia: Mos6526, hostHz: number): void {
    this.fastHost = { cia, hz: hostHz };
    cia.onShiftOut = (bit, t) => this.hostShiftedOut(bit, t);
    this.wireFastDrives();
  }

  private wireFastDrives(): void {
    if (!this.fastHost) return;
    for (const d of this._drives) {
      const cia = d.fastCia;
      if (!cia) continue;
      let wire = this.fastWires.get(d);
      if (!wire) {
        wire = (bit: number): void => this.driveShiftedOut(d, bit);
        this.fastWires.set(d, wire);
      }
      cia.onShiftOut = wire;
    }
  }

  /** The computer's CIA shifted a bit out at its cycle `t`: the drives that are
   *  listening shift it in. */
  private hostShiftedOut(bit: number, t: number): void {
    const host = this.fastHost;
    if (!host || !this.fastHostTransmits) return;
    for (const d of this._drives) {
      const cia = d.fastCia;
      if (!cia || d.fastTransmitting) continue;
      this.runDrive(d, t, host.hz);
      cia.cntEdge(cia.now, bit !== 0);
    }
  }

  /** A drive's CIA shifted a bit out: the computer, if it is listening, shifts
   *  it in. */
  private driveShiftedOut(d: CbmDriveUnit, bit: number): void {
    const host = this.fastHost;
    if (!host || this.fastHostTransmits || !d.fastTransmitting) return;
    host.cia.cntEdge(host.cia.now, bit !== 0);
  }

  /** The disk drives on the bus, device 8 first; none while unplugged. */
  get drives(): readonly CbmDriveUnit[] { return this._drives; }
  /** The first drive (device 8), or null when none is fitted. */
  get drive(): CbmDriveUnit | null { return this._drives[0] ?? null; }
  /** The model of the first drive in the setup. */
  get driveModel(): CbmDriveModel { return this.driveModels[0] ?? '1541'; }
  /** Any drive is on the bus. */
  get fitted(): boolean { return this._drives.length > 0; }

  /** A drive pulls CLK low. */
  get clkLow(): boolean { return this._drives.some(d => d.clkAsserted); }
  /** A drive pulls DATA low. */
  get dataLow(): boolean { return this._drives.some(d => d.dataAsserted); }

  /** Tell the drives which lines the computer pulls low (after it changed
   *  its side of the bus, or the drives changed). */
  update(): void {
    const lines = this.hostLines();
    const atn = (lines & IEC_ATN) !== 0, clk = (lines & IEC_CLK) !== 0, data = (lines & IEC_DATA) !== 0;
    for (const d of this._drives) d.setHostLines(atn, clk, data);
    this.wireFastDrives();
  }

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

  /** Bring the drives up to where they see a write the computer's CIA makes on
   *  its cycle `t`; the caller then makes it and calls `update`. */
  syncToWrite(t: number, hostHz: number): void { this.syncTo(t + CIA_OUTPUT_DELAY, hostHz); }

  /** What a drive's own clock reads when the computer's is at `t`. One that has
   *  just been powered on starts there. */
  private goalOf(d: CbmDriveUnit, t: number, hostHz: number): number {
    const now = Math.floor(t * d.clockHz / hostHz);
    let start = this.startedAt.get(d);
    if (start === undefined) this.startedAt.set(d, start = now);
    return now - start;
  }

  private runDrive(d: CbmDriveUnit, t: number, hostHz: number): void {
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
