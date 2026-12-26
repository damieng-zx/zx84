/**
 * The EXDOS disk card: a WD1770, an eight-bit control latch, a four-bit
 * status buffer and the EXDOS ROM.
 *
 * Sources: Intelligent Software's description of the card (PER-18, issue 10,
 * September 1985) and its circuit diagram ("Enterprise 64/128 Disk Controller
 * Module, Schematic", drawing A3PER-6, issue 3, 1985), the disk interface
 * appendix of the EXDOS manual, and EXDOS 1.3's own disk driver (0xDC9F-0xDFC4
 * in the ROM's first segment). The drives' side of it is the Sony OA-D32W's:
 * its OEM manual (September 1983), sections 4-3-2-3 (write protect), 4-3-2-4
 * (ready), 4-3-2-7 and 4-3-2-8 (disk change) and figure 4-15 (timing), and its
 * service manual (November 1983), page 16, for the state at power-on.
 *
 * Ports (A7-A4 select the card, A3 the latch or the WD1770, A2 is not
 * decoded): 0x10-0x17 the WD1770's four registers, twice; 0x18-0x1F the
 * control latch when written and the status buffer when read. EXDOS uses
 * 0x18 for both, and takes its data bytes from 0x17.
 *
 * Control latch (U4, a 74LS273, cleared by the machine's reset line):
 *
 *   0-3  drive select 0-3 (A: to D:)
 *   4    side 1
 *   5    the WD1770's /DDEN pin: 1 is single density (FM)
 *   6    disk change reset, to the drives
 *   7    IN USE, to the drives (EXDOS never sets it)
 *
 * Status (U10, a 74LS126, does not invert):
 *
 *   0    /READY from the selected drive: 0 is ready
 *   1    the WD1770's INTRQ
 *   6    /DISK CHANGE from the selected drive: 0 is changed
 *   7    the WD1770's DRQ
 *   2-5  not driven
 *
 * The drives' outputs are open collector with pull-ups on the card, so with no
 * drive selected, or none on the selected line, /READY and /DISK CHANGE read 1.
 */

import { WD179x } from '@/cores/wd179x.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { EP_CPU_CLOCK } from './constants.ts';

/** Control latch bits. */
const LATCH_DRIVES = 0x0F;
export const LATCH_SIDE_1 = 0x10;
export const LATCH_SINGLE_DENSITY = 0x20;
export const LATCH_CHANGE_RESET = 0x40;
export const LATCH_IN_USE = 0x80;

/** Status bits. */
export const STATUS_NOT_READY = 0x01;
export const STATUS_INTRQ = 0x02;
export const STATUS_NOT_CHANGED = 0x40;
export const STATUS_DRQ = 0x80;
/** Nothing drives these: the bus buffer's open TTL inputs read as 1. EXDOS
 *  masks them off. */
const STATUS_UNDRIVEN = 0x3C;

/** WD1770 status bits, and the Force Interrupt command with no conditions. */
const FDC_BUSY = 0x01;
const FDC_MOTOR_ON = 0x80;
const FDC_FORCE_INTERRUPT = 0xD0;

/** A drive is ready 400 ms after MOTOR ON, and 1.6 s after a disk goes in
 *  (Sony OA-D32W OEM manual, figure 4-15). In T-states. */
const MOTOR_START_T = 0.4 * EP_CPU_CLOCK;
const DISK_SEAT_T = 1.6 * EP_CPU_CLOCK;
/** The WD1770 starting its motor for a command counts six index pulses first,
 *  unless the command's h bit is set (EXDOS always sets it). At 300 rpm. */
const SPIN_UP_T = 1.2 * EP_CPU_CLOCK;
const FDC_NO_SPIN_UP = 0x08;
const FDC_VERIFY = 0x04;
/** The times above stop counting here. */
const LONG_AGO_T = 2 * EP_CPU_CLOCK;

export class ExdosCard {
  /** A WD1770: status bit 7 is MOTOR ON. EXDOS formats 9 sectors a track. */
  readonly fdc = new WD179x({ statusBit7: 'motor-on', formatSectorsPerTrack: 9 });

  /** The control latch, as last written. */
  private latch = 0;
  /** Each drive's disk-change flip-flop: set at power-on and when its disk
   *  goes out, cleared by disk change reset. It is in the drive, so a machine
   *  reset leaves it. */
  private readonly changed = [true, true, true, true];
  /** A command waiting for a disk to turn, or -1 (see {@link writeCommand}). */
  private waiting = -1;
  /** How long that command still needs a turning disk before it starts. */
  private spinUpT = 0;
  /** Time since the motors started (one line turns them all), and since each
   *  drive's disk went in, as of {@link lastT}. */
  private motorT = 0;
  private readonly diskT = [LONG_AGO_T, LONG_AGO_T, LONG_AGO_T, LONG_AGO_T];
  private lastT = 0;

  /** `clock` is the CPU's T-state count. The drives go by it and not by the
   *  frame: a motor's timing has nothing to do with the picture's. Tied to it,
   *  whole sets of disks start their programs at one point in the frame, and
   *  EXOS 2.1 crashes if an interrupt falls due just as it starts a program. */
  constructor(private readonly clock: () => number) {
    this.fdc.emptyProtected = true;
    this.fdc.driveSelected = false;
  }

  /** The machine's reset line clears the latch and the WD1770. It does not go
   *  to the drives, so the heads stay where they are. */
  reset(): void {
    this.advance();
    this.waiting = -1;
    this.motorT = 0;
    this.fdc.masterReset();
    this.writeControl(0);
  }

  /** Once a 50 Hz frame: the WD1770 counts down to turning the motor off. */
  tickFrame(): void {
    this.advance();
    this.fdc.tickFrame();
    if (this.waiting >= 0) this.fdc.motorOn = true;   // busy, so the motor stays on
    if (!this.fdc.motorOn) this.motorT = 0;
  }

  /** Bring the drives up to the CPU's time, and start a waiting command once
   *  the disk is turning and has turned for as long as the command waits. */
  private advance(): void {
    const now = this.clock();
    const dt = now >= this.lastT ? now - this.lastT : now;   // a reset starts it from 0
    this.lastT = now;
    if (this.fdc.motorOn) this.motorT = Math.min(LONG_AGO_T, this.motorT + dt);
    for (let u = 0; u < 4; u++) this.diskT[u] = Math.min(LONG_AGO_T, this.diskT[u] + dt);
    if (this.waiting < 0 || !this.diskTurning()) return;
    // Of dt, only the part since the disk was up to speed counts.
    this.spinUpT -= Math.min(dt, this.motorT - MOTOR_START_T, this.diskT[this.fdc.currentDrive] - DISK_SEAT_T);
    if (this.spinUpT > 0) return;
    const cmd = this.waiting;
    this.waiting = -1;
    this.fdc.writeCommand(cmd);
  }

  /** The disk in drive `unit` (0-3) was taken out or replaced. */
  noteDiskChanged(unit: number): void {
    this.advance();
    this.changed[unit & 3] = true;
    this.diskT[unit & 3] = 0;
    this.applyChangeReset();
  }

  /** The control latch, for the debugger. */
  get control(): number { return this.latch; }

  /** The command waiting for a disk to turn, or -1, for the debugger. */
  get waitingCommand(): number { return this.waiting; }

  /** The WD1770 (registers and any command in flight) and the card's latch.
   *  Mount the disks before {@link loadState}. */
  saveState(w: StateWriter): void {
    this.advance();
    this.fdc.saveState(w);
    for (const changed of this.changed) w.bool(changed);
    w.bool((this.latch & LATCH_DRIVES) !== 0);
    w.u8(this.latch);
    w.i32(this.waiting);
    w.i32(this.spinUpT);
    w.i32(this.motorT);
    for (const t of this.diskT) w.i32(t);
  }

  /** Restore the CPU first too: its clock is where the drives go on from. */
  loadState(r: StateReader): void {
    this.lastT = this.clock();
    this.fdc.loadState(r);
    for (let u = 0; u < 4; u++) this.changed[u] = r.bool();
    const selected = r.bool();
    if (r.remaining > 0) {
      this.latch = r.u8();
      this.waiting = r.i32();
      this.spinUpT = r.i32();
      this.motorT = r.i32();
      for (let u = 0; u < 4; u++) this.diskT[u] = r.i32();
      this.fdc.driveSelected = (this.latch & LATCH_DRIVES) !== 0;
      return;
    }
    // States from before the latch itself was saved: the WD1770's drive, side
    // and density are the latch's, except that it has no "no drive". Disks
    // were always up to speed then.
    this.waiting = -1;
    this.spinUpT = 0;
    this.motorT = this.fdc.motorOn ? LONG_AGO_T : 0;
    this.diskT.fill(LONG_AGO_T);
    this.fdc.driveSelected = selected;
    this.latch = (selected ? 1 << this.fdc.currentDrive : 0)
      | (this.fdc.side ? LATCH_SIDE_1 : 0)
      | (this.fdc.singleDensity ? LATCH_SINGLE_DENSITY : 0);
  }

  readFdc(reg: number): number {
    if (this.waiting >= 0) this.advance();
    switch (reg) {
      case 0: return this.readFdcStatus();
      case 1: return this.fdc.trackReg;
      case 2: return this.fdc.sectorReg;
      default: return this.fdc.readData();
    }
  }

  writeFdc(reg: number, value: number): void {
    if (reg === 0 || this.waiting >= 0) this.advance();
    switch (reg) {
      case 0: this.writeCommand(value); break;
      case 1: this.fdc.trackReg = value; break;
      case 2: this.fdc.sectorReg = value; break;
      default: this.fdc.writeData(value); break;
    }
  }

  /** The WD1770's status register. EXDOS polls bit 7, MOTOR ON, while idle, and
   *  clears the latch once the motor has stopped. */
  private readFdcStatus(): number {
    if (this.waiting < 0) return this.fdc.readStatus();
    // The core sits idle in Type I status, whose other bits are the drive's.
    return (this.waiting & 0x80 ? 0 : this.fdc.readStatus()) | FDC_MOTOR_ON | FDC_BUSY;
  }

  /**
   * A write to the WD1770's command register. A Type II or III command, or a
   * Type I one that verifies, gives up on finding its track and sector after
   * five index pulses, and an empty drive sends none (nor does the bus with no
   * drive selected): the chip stays busy, without INTRQ, until a Force
   * Interrupt. EXDOS times out, reads INTRQ clear and says "Not ready"; with
   * INTRQ set it would say "Unformatted disk". The same goes for a command that
   * waits for the motor to spin up. The core ends such a command at once, so
   * the card holds it back and leaves the core idle.
   */
  private writeCommand(cmd: number): void {
    const forced = (cmd & 0xF0) === FDC_FORCE_INTERRUPT;
    if (this.waiting >= 0 && !forced) return;   // busy: the chip ignores it
    this.waiting = -1;
    if (!forced) {
      this.spinUpT = (cmd & FDC_NO_SPIN_UP) === 0 && !this.fdc.motorOn ? SPIN_UP_T : 0;
      if (this.spinUpT > 0 || (this.readsDisk(cmd) && !this.diskTurning())) this.waiting = cmd;
    }
    this.fdc.writeCommand(this.waiting >= 0 ? FDC_FORCE_INTERRUPT : cmd);
  }

  /** The command has to find something on the disk. A write to a protected one
   *  (or to an empty drive, which says it is) is refused before that. */
  private readsDisk(cmd: number): boolean {
    if ((cmd & 0x80) === 0) return (cmd & FDC_VERIFY) !== 0;
    const writes = (cmd & 0xE0) === 0xA0 || (cmd & 0xF0) === 0xF0;
    return !(writes && this.fdc.protectLine);
  }

  /** The drive the WD1770 is working on is selected and has a disk at speed. */
  private diskTurning(): boolean {
    const u = this.fdc.currentDrive;
    return this.selects(u) && this.atSpeed(u);
  }

  /** Drive `u` has a disk in, and it and the motor have had time to settle. */
  private atSpeed(u: number): boolean {
    return this.fdc.getDiskImage(u) !== null && this.fdc.motorOn
      && this.motorT >= MOTOR_START_T && this.diskT[u] >= DISK_SEAT_T;
  }

  /**
   * A write to the control latch. All eight bits are stored whatever drive is
   * selected. The WD1770 core works on one drive at a time: with several
   * selected it gets the lowest (EXDOS selects one, the lowest in its drive
   * mask).
   */
  writeControl(value: number): void {
    this.advance();
    this.latch = value & 0xFF;
    const drives = value & LATCH_DRIVES;
    this.fdc.driveSelected = drives !== 0;
    if (drives !== 0) this.fdc.selectDrive(31 - Math.clz32(drives & -drives));
    this.fdc.setSide(value & LATCH_SIDE_1 ? 1 : 0);
    this.fdc.setDensity((value & LATCH_SINGLE_DENSITY) !== 0);
    this.applyChangeReset();
  }

  /** The status byte for the debugger, disturbing nothing. */
  peekStatus(): number {
    this.advance();
    const { drq, intrq } = this.fdc.debugState();
    return this.statusByte(drq, intrq);
  }

  /** The status byte as the CPU reads it. INTRQ is the pin itself, which a
   *  read of the WD1770's status or a new command clears. */
  readStatus(): number {
    this.advance();
    return this.statusByte(this.fdc.drq, this.fdc.interruptRequest);
  }

  private statusByte(drq: boolean, intrq: boolean): number {
    let status = STATUS_UNDRIVEN | STATUS_NOT_READY | STATUS_NOT_CHANGED;
    if (intrq) status |= STATUS_INTRQ;
    if (drq) status |= STATUS_DRQ;
    // Any selected drive can pull a line low. A drive is ready with a disk in
    // and up to speed; one with no disk in goes on reporting a change.
    for (let u = 0; u < 4; u++) {
      if (!this.selects(u)) continue;
      const loaded = this.fdc.getDiskImage(u) !== null;
      if (this.atSpeed(u)) status &= ~STATUS_NOT_READY;
      if (!loaded || this.changed[u]) status &= ~STATUS_NOT_CHANGED;
    }
    return status;
  }

  /** Disk change reset clears a drive's flip-flop while the drive is selected
   *  and has a disk in. */
  private applyChangeReset(): void {
    if ((this.latch & LATCH_CHANGE_RESET) === 0) return;
    for (let u = 0; u < 4; u++) {
      if (this.selects(u) && this.fdc.getDiskImage(u) !== null) this.changed[u] = false;
    }
  }

  /** The latch selects drive `u` and there is a drive on that line. */
  private selects(u: number): boolean {
    return (this.latch & (1 << u)) !== 0 && this.fdc.connected[u];
  }
}
