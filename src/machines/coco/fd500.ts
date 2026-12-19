/**
 * The Radio Shack FD-500 disk controller (26-3022): a cartridge holding Disk
 * Extended Color BASIC 1.1 at $C000, a WD1793 and a drive control latch, in
 * the cartridge port's SCS space ($FF40-$FF5F).
 *
 *   $FF40-$FF47  DSKREG, write only:
 *                  bits 0-2  drive select 0-2
 *                  bit 3     motor on
 *                  bit 4     write precompensation (no effect here)
 *                  bit 5     double density; also lets INTRQ through to NMI
 *                  bit 6     drive select 3, or side 1 with another select
 *                  bit 7     halt enable
 *   $FF48-$FF4F  the WD1793: status/command, track, sector, data.
 * UNVERIFIED: the mirrors (A4 and A2 ignored) and DSKREG reading back as $FF.
 *
 * Disk BASIC moves a sector a byte per pass of a three-instruction loop that
 * never looks at DRQ. Its read loop at $D881 is
 *     LDB $FF4B / STB ,X+ / STA $FF40 / BRA $D881
 * (A holds DSKREG with halt enable set). While halt enable is set and DRQ is
 * low, the board holds the 6809's HALT, so the CPU stops until the next byte
 * is ready. After the last byte the 1793 checks the CRC and raises INTRQ,
 * which releases HALT and, with DSKREG bit 5 set, raises NMI; the NMI
 * handler at $D8A1 replaces the loop's return address with the one in $0983,
 * so the loop ends. The format loop ($D649) and write loop ($D86B) work the
 * same way.
 *
 * Two board details follow from that code rather than from a schematic:
 *  - INTRQ clears halt enable and holds it clear until the status is read:
 *    the write loop writes DSKREG again after its last byte (while INTRQ is
 *    up), and the handler then reads the status, which drops INTRQ. Were halt
 *    enable still set then, DRQ being low would halt the CPU for good.
 *  - INTRQ comes a little after the last byte (the controller reads the two
 *    CRC bytes first, 64 µs at double density), so the CPU has halted on the
 *    loop's next access before it arrives. The controller core moves bytes
 *    the moment they are asked for, so the board delays INTRQ by that much.
 * The 6809 runs one instruction after HALT is released before it takes the
 * NMI (mc6809.ts), which stores the last byte read.
 *
 * The controller core works its commands at once: DRQ is up again as soon as
 * a byte is taken, so the CPU halts only after a sector's last byte.
 */

import { WD179x } from '@/cores/wd179x.ts';
import type { MC6809 } from '@/cores/mc6809.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { COCO_CLOCK_HZ } from './constants.ts';

/** The drives the controller's cable carries. */
export const COCO_DRIVES = 4;

/** Disk Extended Color BASIC 1.1: one 8K chip. */
export const COCO_DISK_ROM_SIZE = 0x2000;

export const DSKREG_MOTOR = 0x08;
export const DSKREG_DENSITY = 0x20;
export const DSKREG_DRIVE3 = 0x40;
export const DSKREG_HALT = 0x80;

/** Half-cycles from a command's last byte to INTRQ: two byte times. */
export const FD500_INTRQ_DELAY = Math.round(COCO_CLOCK_HZ * 64e-6);

export class CocoFd500 {
  readonly fdc = new WD179x({ statusBit7: 'not-ready', formatSectorsPerTrack: 18 });
  /** Disk BASIC, $FF until its ROM arrives. */
  readonly rom = new Uint8Array(COCO_DISK_ROM_SIZE).fill(0xFF);
  romLoaded = false;

  /** The last byte written to DSKREG. */
  dskreg = 0;
  /** The halt-enable latch (DSKREG bit 7, cleared by INTRQ). */
  private haltEnable = false;
  /** INTRQ as the board sees it: up from the delayed rise until the status is
   *  read or a command is written. */
  intrq = false;
  /** The clock INTRQ is due at, or -1 when none is on its way. */
  private intrqAt = -1;
  /** The controller's completion line at the last look, for its rising edge. */
  private completion = false;
  /** Register accesses this frame, for the status bar's disk light. */
  accesses = 0;

  constructor(private readonly cpu: MC6809) {}

  loadRom(data: Uint8Array): void {
    this.rom.fill(0xFF);
    this.rom.set(data.subarray(0, COCO_DISK_ROM_SIZE));
    this.romLoaded = true;
  }

  /** The drive DSKREG selects, or -1 for none. Bit 6 alone is drive 3; with
   *  another select it is the side line of a double-sided drive. */
  get selectedDrive(): number {
    const v = this.dskreg;
    if (v & 0x01) return 0;
    if (v & 0x02) return 1;
    if (v & 0x04) return 2;
    return v & DSKREG_DRIVE3 ? 3 : -1;
  }

  get motorOn(): boolean { return (this.dskreg & DSKREG_MOTOR) !== 0; }

  /** Power-on: DSKREG clear, the controller reset. The disks stay in. */
  reset(): void {
    this.dskreg = 0;
    this.haltEnable = false;
    this.intrq = false;
    this.intrqAt = -1;
    this.fdc.reset();
    this.completion = false;
    this.fdc.selectDrive(0);
    this.fdc.setSide(0);
    this.updateHalt();
  }

  /** A CPU read in $FF40-$FF5F. */
  read(addr: number, clock: number): number {
    if ((addr & 0x08) === 0) return 0xFF;
    this.accesses++;
    let v: number;
    switch (addr & 3) {
      case 0:
        // The CPU has seen the command finish: INTRQ is up by now.
        if (this.intrqAt >= 0) this.deliver();
        v = this.fdc.readStatus();
        this.intrq = false;
        break;
      case 1: v = this.fdc.readTrack(); break;
      case 2: v = this.fdc.readSectorReg(); break;
      default: v = this.fdc.readData(); break;
    }
    this.afterAccess(clock);
    return v;
  }

  /** What `read` would return, without its side effects. */
  peek(addr: number): number {
    if ((addr & 0x08) === 0) return 0xFF;
    switch (addr & 3) {
      case 1: return this.fdc.readTrack();
      case 2: return this.fdc.readSectorReg();
      default: return 0xFF;
    }
  }

  /** A CPU write in $FF40-$FF5F. */
  write(addr: number, val: number, clock: number): void {
    if ((addr & 0x08) === 0) { this.writeDskreg(val); return; }
    this.accesses++;
    switch (addr & 3) {
      case 0:
        if (this.intrqAt >= 0) this.deliver();
        this.intrq = false;
        this.intrqAt = -1;
        this.fdc.writeCommand(val);
        // A new command starts its own completion edge.
        this.completion = false;
        break;
      case 1: this.fdc.writeTrack(val); break;
      case 2: this.fdc.writeSectorReg(val); break;
      default: this.fdc.writeData(val); break;
    }
    this.afterAccess(clock);
  }

  private writeDskreg(val: number): void {
    this.dskreg = val & 0xFF;
    this.haltEnable = (val & DSKREG_HALT) !== 0 && !this.intrq;
    const drive = this.selectedDrive;
    if (drive >= 0) this.fdc.selectDrive(drive);
    const sideSelect = (val & DSKREG_DRIVE3) !== 0 && (val & 0x07) !== 0;
    this.fdc.setSide(sideSelect ? 1 : 0);
    this.fdc.singleDensity = (val & DSKREG_DENSITY) === 0;
    if (this.motorOn) this.fdc.motorOn = true;
    this.updateHalt();
  }

  /** After a controller access: catch the completion edge and set HALT. */
  private afterAccess(clock: number): void {
    const c = this.fdc.interruptRequest;
    if (c && !this.completion && this.intrqAt < 0 && !this.intrq) this.intrqAt = clock + FD500_INTRQ_DELAY;
    this.completion = c;
    this.updateHalt();
  }

  /** Called after every CPU step while the controller is fitted. */
  tick(clock: number): void {
    if (this.intrqAt >= 0 && clock >= this.intrqAt) this.deliver();
  }

  /** INTRQ reaches the board: halt enable clears (releasing HALT) and, with
   *  DSKREG bit 5 set, NMI is raised. UNVERIFIED: bit 5 gating NMI (Disk
   *  BASIC always has it set while it works a drive). */
  private deliver(): void {
    this.intrqAt = -1;
    this.intrq = true;
    this.haltEnable = false;
    this.updateHalt();
    if (this.dskreg & DSKREG_DENSITY) this.cpu.nmi();
  }

  private updateHalt(): void {
    this.cpu.setHALT(this.haltEnable && !this.fdc.drq);
  }

  saveState(w: StateSink): void {
    w.u8(this.dskreg);
    w.bool(this.haltEnable);
    w.bool(this.intrq);
    w.f64(this.intrqAt);
    w.bool(this.completion);
    this.fdc.saveState(w);
  }

  loadState(r: StateSource): void {
    this.dskreg = r.u8();
    this.haltEnable = r.bool();
    this.intrq = r.bool();
    this.intrqAt = r.f64();
    this.completion = r.bool();
    this.fdc.loadState(r);
    this.fdc.singleDensity = (this.dskreg & DSKREG_DENSITY) === 0;
    this.updateHalt();
  }
}
