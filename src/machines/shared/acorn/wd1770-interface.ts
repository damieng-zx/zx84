/**
 * Acorn's WD1770 disc interface, as fitted to the Model B (the 1770 DFS
 * upgrade), inside the Electron's Plus 3 and in the Master 128: the controller,
 * and a drive-control latch whose outputs drive the drive, side, density and
 * reset lines. The first two boards lay the latch's bits out alike (the Master
 * has its own, `AcornLatchBits`); each differs in where it maps it and in how
 * the two drive-select bits combine.
 *
 *   bits 0, 1  drive select (see `selectedDrive`)
 *   bit 2      head
 *   bit 3      density: high = single density (it drives the 1770's /DDEN)
 *   bit 5      controller reset, active low (it drives the 1770's /MR)
 *
 * DRQ and command completion are wired to the CPU's NMI: both filing systems
 * move each byte from an NMI handler, so the controller offers the bytes on the
 * disc clock.
 */

import { WD179x } from '@/cores/wd179x.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { AcornDiscController } from './disc-controller.ts';

/** Which bits of the drive-control latch are which. */
export interface AcornLatchBits {
  readonly side: number;
  readonly singleDensity: number;
  readonly reset: number;
}

const MODEL_B_BITS: AcornLatchBits = { side: 0x04, singleDensity: 0x08, reset: 0x20 };

export abstract class AcornWd1770Interface implements AcornDiscController {
  readonly fdc: WD179x;
  /** The drive-control latch as last written. */
  control = 0;
  /** True while the latch is holding the controller in reset. */
  private resetting = false;
  /** The latch is holding the controller in reset (read-only, for the debugger). */
  get resetHeld(): boolean { return this.resetting; }

  constructor(
    formatSectorsPerTrack: number, onInterrupt?: (asserted: boolean) => void,
    protected readonly bits: AcornLatchBits = MODEL_B_BITS,
  ) {
    this.fdc = new WD179x({ statusBit7: 'motor-on', formatSectorsPerTrack, onInterrupt });
  }

  /** The drive (0 or 1) a latch value selects. */
  protected abstract selectedDrive(control: number): 0 | 1;

  /** A board reset is a power cycle, so the drives' mechanism is reset too. */
  reset(): void {
    this.control = 0;
    this.resetting = false;
    this.fdc.reset();
    this.fdc.setDensity(false);
  }

  /** Read 1770 register 0-3: status, track, sector, data. */
  protected readRegister(reg: number): number {
    switch (reg & 3) {
      case 0: return this.fdc.readStatus();
      case 1: return this.fdc.readTrack();
      case 2: return this.fdc.readSectorReg();
      default: return this.fdc.readData();
    }
  }

  /** Write 1770 register 0-3: command, track, sector, data. */
  protected writeRegister(reg: number, val: number): void {
    switch (reg & 3) {
      case 0: this.fdc.writeCommand(val); return;
      case 1: this.fdc.writeTrack(val); return;
      case 2: this.fdc.writeSectorReg(val); return;
      default: this.fdc.writeData(val);
    }
  }

  protected writeControl(val: number): void {
    this.control = val;
    // Reset is active low; only a fresh assertion (high->low) resets the chip.
    // This drives the controller's /MR pin, which resets the chip alone: the
    // drive heads stay where they are (the Acorn DFS relies on that, an
    // assertion during a seek must not send the head home).
    const run = (val & this.bits.reset) !== 0;
    if (!run && !this.resetting) this.fdc.masterReset();
    this.resetting = !run;
    this.fdc.selectDrive(this.selectedDrive(val));
    this.fdc.setSide((val & this.bits.side) ? 1 : 0);
    this.fdc.setDensity((val & this.bits.singleDensity) !== 0);
  }

  /** Advance the per-byte transfer cadence at the 1 MHz disc clock. */
  tick(cycles: number): void { this.fdc.tick(cycles); }
  tickFrame(): void { this.fdc.tickFrame(); }

  // Frame-probe indicators and media (delegated to the WD179x).
  get motorOn(): boolean { return this.fdc.motorOn; }
  get isExecuting(): boolean { return this.fdc.isExecuting; }
  get isWriting(): boolean { return this.fdc.isWriting; }
  get currentDrive(): number { return this.fdc.currentDrive; }
  get currentTrack(): number { return this.fdc.currentTrack; }
  get currentSector(): number { return this.fdc.currentSector; }
  getUnitTrack(unit: number): number { return this.fdc.getUnitTrack(unit); }
  get formattedUnit(): number { return this.fdc.formattedUnit; }
  set formattedUnit(unit: number) { this.fdc.formattedUnit = unit; }

  insertDisk(image: DskImage, unit = 0): void { this.fdc.insertDisk(image, unit); }
  ejectDisk(unit = 0): void { this.fdc.ejectDisk(unit); }
  getDiskImage(unit: number): DskImage | null { return this.fdc.getDiskImage(unit); }
  isDirty(unit: number): boolean { return this.fdc.isDirty(unit); }
  clearDirty(unit: number): void { this.fdc.clearDirty(unit); }
  get writeProtect(): boolean[] { return this.fdc.writeProtect; }
  get connected(): boolean[] { return this.fdc.connected; }
  setDriveCount(count: number): void {
    this.fdc.connected = this.fdc.connected.map((_, u) => u < count);
  }

  /** Snapshot: the drive-control latch and the controller (not the discs). */
  saveState(w: StateWriter): void {
    w.u8(this.control); w.bool(this.resetting);
    this.fdc.saveState(w);
  }

  loadState(r: StateReader): void {
    this.control = r.u8(); this.resetting = r.bool();
    this.fdc.loadState(r);
  }
}
