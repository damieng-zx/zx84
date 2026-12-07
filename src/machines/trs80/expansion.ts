/**
 * The TRS-80 Model I Expansion Interface (26-1140): the box under the monitor
 * that adds RAM, the floppy-disk controller, a printer port and the only
 * interrupt source a Model I has.
 *
 *   37E0-37E3  read: interrupt latch. Bit 7 the real-time clock, bit 6 the
 *              FD1771's INTRQ; the other bits read 0. Reading clears the clock
 *              bit; INTRQ is the controller's own pin, cleared by reading its
 *              status or giving it a command.
 *              write: drive select. Bits 0-3 pick drives 0-3, and every write
 *              retriggers the drive motors' one-shot.
 *   37E4-37E7  cassette select (a second recorder): no effect here.
 *   37E8-37EB  printer: reads the status. No printer is attached, so it reads
 *              0x30 — not busy, paper present, selected, no fault — and
 *              anything printed is dropped.
 *   37EC-37EF  FD1771: command/status, track, sector, data.
 *
 * The interrupt latch drives the Z80's INT, which the ROM takes in IM 1:
 * INT is asserted while either latch bit is set. The real-time clock is a
 * 40 Hz heartbeat (25 ms), counted here from the CPU clock rather than the
 * video, as the hardware does not tie it to the frame.
 *
 * Without the interface the whole 3000-37FF range is empty and reads 0xFF,
 * which is how the Level II ROM decides at power-up not to boot a disk (it
 * boots one when 37EC reads anything but 0x00 or 0xFF). With it fitted and no
 * disk in drive 0, the ROM waits forever for the boot sector: the real
 * machine needs BREAK held at power-up to reach BASIC, and so does this one.
 */

import { WD179x } from '@/cores/wd179x.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';

export const EI_LATCH_RTC = 0x80;
export const EI_LATCH_FDC = 0x40;

/** Printer status with nothing on the port: ready, so output is dropped. */
const PRINTER_READY = 0x30;

/** The drives the Expansion Interface's cable can carry. */
export const EI_DRIVES = 4;

export class Trs80Expansion {
  /** The interface is plugged in. */
  fitted = false;
  readonly fdc = new WD179x({ variant: '1771', statusBit7: 'not-ready', formatSectorsPerTrack: 10 });

  /** The clock bit of the interrupt latch. */
  private rtcPending = false;
  /** T-state of the next 40 Hz clock tick. */
  private nextRtcT: number;
  private readonly rtcPeriod: number;
  /** The last byte written to the drive select latch. */
  driveSelect = 0;

  constructor(cpuClock: number) {
    this.rtcPeriod = Math.round(cpuClock / 40);
    this.nextRtcT = this.rtcPeriod;
  }

  /** Power-on: the latch clear, no drive selected, the controller reset. The
   *  disks stay in their drives. */
  reset(tStates: number): void {
    this.rtcPending = false;
    this.nextRtcT = tStates + this.rtcPeriod;
    this.driveSelect = 0;
    this.fdc.reset();
    // A master reset makes the FD1771 run a RESTORE (command 03), so its
    // status reads head loaded and track 0 at power-up, not zero. The ROM
    // relies on that: a status of 00 or FF means "no disk system".
    this.fdc.writeCommand(0x03);
  }

  /** Keep the clock running up to `tStates` (called once per instruction). */
  advanceTo(tStates: number): void {
    if (tStates < this.nextRtcT) return;
    this.rtcPending = true;
    // A long stall (the debugger) does not owe a burst of ticks.
    this.nextRtcT = tStates >= this.nextRtcT + this.rtcPeriod
      ? tStates + this.rtcPeriod
      : this.nextRtcT + this.rtcPeriod;
  }

  /** Move the clock's schedule with the CPU's T-state base (snapshots). */
  rebase(tStates: number): void {
    this.nextRtcT = tStates + this.rtcPeriod;
  }

  /** The level on the Z80's INT pin. */
  get intLine(): boolean {
    return this.fitted && (this.rtcPending || this.fdc.interruptRequest);
  }

  /** The interrupt latch as the CPU sees it, without the read's side effect. */
  peekLatch(): number {
    return (this.rtcPending ? EI_LATCH_RTC : 0) | (this.fdc.interruptRequest ? EI_LATCH_FDC : 0);
  }

  /** A CPU read in 37E0-37EF. */
  read(addr: number): number {
    const reg = addr & 0x0F;
    if (reg < 4) {
      const v = this.peekLatch();
      this.rtcPending = false;
      return v;
    }
    if (reg < 8) return 0xFF;
    if (reg < 12) return PRINTER_READY;
    switch (reg) {
      case 12: return this.fdc.readStatus();
      case 13: return this.fdc.readTrack();
      case 14: return this.fdc.readSectorReg();
      default: return this.fdc.readData();
    }
  }

  /** What `read` would return, for the debugger: no latch or status side effects. */
  peek(addr: number): number {
    const reg = addr & 0x0F;
    if (reg < 4) return this.peekLatch();
    if (reg < 8) return 0xFF;
    if (reg < 12) return PRINTER_READY;
    switch (reg) {
      case 12: return 0xFF;
      case 13: return this.fdc.readTrack();
      case 14: return this.fdc.readSectorReg();
      default: return 0xFF;
    }
  }

  /** A CPU write in 37E0-37EF. */
  write(addr: number, val: number): void {
    const reg = addr & 0x0F;
    if (reg < 4) { this.selectDrives(val); return; }
    if (reg < 12) return;   // cassette select, printer data
    switch (reg) {
      case 12: this.fdc.writeCommand(val); break;
      case 13: this.fdc.writeTrack(val); break;
      case 14: this.fdc.writeSectorReg(val); break;
      default: this.fdc.writeData(val); break;
    }
  }

  /** Bits 0-3 select drives 0-3. With several set the controller talks to the
   *  lowest; with none, drive 0's line is not raised and nothing answers. */
  private selectDrives(val: number): void {
    this.driveSelect = val & 0xFF;
    const bits = val & 0x0F;
    for (let u = 0; u < EI_DRIVES; u++) {
      if (bits & (1 << u)) { this.fdc.selectDrive(u); break; }
    }
    // The select latch also starts the drive motors (their one-shot).
    if (bits !== 0) this.fdc.motorOn = true;
  }

  saveState(w: StateSink): void {
    w.bool(this.fitted);
    w.bool(this.rtcPending);
    w.f64(this.nextRtcT);
    w.u8(this.driveSelect);
  }

  loadState(r: StateSource): void {
    this.fitted = r.bool();
    this.rtcPending = r.bool();
    this.nextRtcT = r.f64();
    this.driveSelect = r.u8();
  }
}
