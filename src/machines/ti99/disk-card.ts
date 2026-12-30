/**
 * TI's disk controller card (PHP1240), in the peripheral expansion box: an FD1771
 * for up to three single-density drives, and the ROM with its programs.
 *
 *   4000-5FEF  the card's ROM, while CRU bit 0 has it switched in
 *   5FF0-5FF6  FD1771 read: status, track, sector, data
 *   5FF8-5FFE  FD1771 write: command, track, sector, data
 *
 * The controller's data bus is wired inverted, and it is at even addresses only.
 *
 * Its CRU bits, from >1100. Written:            Read:
 *   0  switch the ROM in                          the head is asked for (HLD)
 *   1  start the motor, on a rising edge          drive 1 selected and there
 *   2  hold the CPU for the controller            drive 2
 *   3  load the head                              drive 3
 *   4-6  select drive 1, 2, 3                     4: the motor is off
 *   7  the disk's second side                     5: 0, 6: 1, 7: the side
 * UNVERIFIED: what bits 1-3 read, and two drives selected at once (the first one
 * is used here).
 *
 * While bit 2 is set, the CPU stops at the data register until the controller has a
 * byte, or has ended its command. That is how a program keeps time with the disk:
 * nothing it could look at tells it that a byte is ready, and no interrupt reaches
 * the console.
 */

import { WD179x } from '@/cores/wd179x.ts';
import type { TMS9900 } from '@/cores/tms9900.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { WdDiskController } from '@/machines/shared/wd-disk-service.ts';
import { TI99_CPU_CLOCK } from './constants.ts';
import { patchDiskRom, TI99_DISK_ROM_SIZE } from './disk-rom.ts';

export const TI99_DRIVES = 3;
/** The card's CRU base, >1100, as a bit number. */
export const DISK_CRU = 0x1100 >> 1;

const CRU_ROM = 0, CRU_MOTOR = 1, CRU_WAIT = 2, CRU_DRIVE = 4, CRU_SIDE = 7;
const REGISTERS = 0x1FF0;
const DATA_READ = 0x1FF6;
/** How long the motor runs on after its last start: 4.23 seconds. */
const MOTOR_RUN = Math.round(4.23 * TI99_CPU_CLOCK);
/** Frames the turbo stays on after the controller was last used: a program working
 *  on one record before it reads the next. */
const LOADING_HOLD = 25;
/** Clocks the CPU is held at a time while it waits. */
const HOLD = 8;

export class Ti99DiskCard implements WdDiskController {
  /** The card is in the box. It does nothing until its ROM is there too. */
  fitted = false;
  romLoaded = false;
  readonly rom = new Uint8Array(TI99_DISK_ROM_SIZE);
  readonly fdc = new WD179x({
    // UNVERIFIED: the controller sees "not ready" for a drive with no disk in it.
    variant: '1771', statusBit7: 'not-ready', formatSectorsPerTrack: 9,
    // It moves a byte at a time, by `tick`. Its lines go nowhere but to `hold`.
    onInterrupt: () => {}, tickHz: TI99_CPU_CLOCK, deferFirstDrq: true,
  });
  /** Looks at the controller this frame, for the disk light. */
  accesses = 0;
  /** "Turbo while loading" is wanted. */
  turboEnabled = true;
  private loading = 0;

  /** What has been written to the CRU bits. */
  private latch = 0;
  private motorUntil = 0;
  /** The clock the controller has been brought up to. */
  private synced = 0;

  constructor(private readonly cpu: TMS9900) { this.fdc.pulseBusy = true; }

  loadRom(image: Uint8Array): void {
    this.rom.fill(0);
    this.rom.set(patchDiskRom(image));
    this.romLoaded = true;
  }

  get present(): boolean { return this.fitted && this.romLoaded; }
  /** Its ROM and the controller are in the address space. */
  get paged(): boolean { return this.present && this.bit(CRU_ROM); }
  get motorOn(): boolean { return this.cpu.tStates < this.motorUntil; }
  get holdsCpu(): boolean { return this.bit(CRU_WAIT); }

  /** A program is using a disk, and turbo is wanted for it. */
  get turbo(): boolean { return this.turboEnabled && this.loading > 0; }

  /** Once a frame. A drive with no disk in it does not count, as a program can
   *  look at one for ever. */
  frame(): void {
    const drive = this.selectedDrive;
    if (this.accesses > 0 && drive >= 0 && this.fdc.getDiskImage(drive)) this.loading = LOADING_HOLD;
    else if (this.loading > 0) this.loading--;
    this.accesses = 0;
  }

  private bit(n: number): boolean { return (this.latch & (1 << n)) !== 0; }

  /** The drive selected, or -1. */
  get selectedDrive(): number {
    for (let unit = 0; unit < TI99_DRIVES; unit++) if (this.bit(CRU_DRIVE + unit)) return unit;
    return -1;
  }

  /** Power on. The disks stay in their drives. */
  reset(): void {
    this.latch = 0;
    this.motorUntil = 0;
    this.accesses = this.loading = 0;
    this.synced = this.cpu.tStates;
    this.fdc.reset();
    this.select();
  }

  /** Run the controller up to the CPU's clock. */
  sync(): void {
    const now = this.cpu.tStates;
    this.fdc.tick(now - this.synced);
    this.synced = now;
  }

  private select(): void {
    const drive = this.selectedDrive;
    this.fdc.driveSelected = drive >= 0;
    if (drive >= 0) this.fdc.selectDrive(drive);
    this.fdc.setSide(this.bit(CRU_SIDE) ? 1 : 0);
  }

  cruOut(bit: number, value: number): void {
    const before = this.latch;
    this.latch = value ? before | (1 << bit) : before & ~(1 << bit);
    if (bit === CRU_MOTOR && value && !(before & (1 << CRU_MOTOR))) {
      this.motorUntil = this.cpu.tStates + MOTOR_RUN;
      this.fdc.motorOn = true;
    }
    if (bit >= CRU_DRIVE) this.select();
  }

  cruIn(bit: number): number {
    switch (bit) {
      case 0: return this.fdc.motorOn ? 1 : 0;
      case 1: case 2: case 3: return this.selectedDrive === bit - 1 && this.fdc.connected[bit - 1] ? 1 : 0;
      case 4: return this.motorOn ? 0 : 1;
      case 6: return 1;
      case 7: return this.bit(CRU_SIDE) ? 1 : 0;
      default: return 0;
    }
  }

  /** The CPU stops for a byte. A command that never ends would hold it for good,
   *  but the motor's timer lets it go.
   *  UNVERIFIED: that the motor stopping frees the CPU. */
  private hold(): void {
    if (!this.bit(CRU_WAIT)) return;
    this.sync();
    while (!this.fdc.drq && !this.fdc.interruptRequest && this.motorOn) {
      this.cpu.tStates += HOLD;
      this.sync();
    }
  }

  /** A word the CPU reads at `addr`, 4000-5FFF. */
  readWord(addr: number): number {
    const at = addr & 0x1FFE;
    if (at < REGISTERS) return (this.rom[at] << 8) | this.rom[at + 1];
    if (at > DATA_READ) return 0xFFFF;
    this.accesses++;
    if (at === DATA_READ) this.hold();
    else this.sync();
    return ((this.register(at) ^ 0xFF) << 8) | 0xFF;
  }

  private register(at: number): number {
    switch (at & 6) {
      case 0: return this.fdc.readStatus();
      case 2: return this.fdc.readTrack();
      case 4: return this.fdc.readSectorReg();
      default: return this.fdc.readData();
    }
  }

  /** The high byte of a word the CPU writes at `addr`. */
  write(addr: number, value: number): void {
    const at = addr & 0x1FFE;
    if (at <= DATA_READ) return;
    this.accesses++;
    const byte = ~value & 0xFF;
    this.sync();
    switch (at & 6) {
      case 0: this.fdc.writeCommand(byte); break;
      case 2: this.fdc.writeTrack(byte); break;
      case 4: this.fdc.writeSectorReg(byte); break;
      default:
        this.hold();
        this.fdc.writeData(byte);
    }
  }

  /** What is at `addr`, for the debugger: the controller's side effects stay out. */
  peek(addr: number): number {
    const at = addr & 0x1FFF;
    if (at < REGISTERS) return this.rom[at];
    const { status, track, sector, data } = this.fdc.debugState();
    return (at & 1) !== 0 || at > DATA_READ ? 0xFF : [status, track, sector, data][(at & 6) >> 1] ^ 0xFF;
  }

  saveState(w: StateWriter): void {
    this.sync();
    w.u8(this.latch);
    w.f64(this.motorUntil);
    this.fdc.saveState(w);
  }

  /** The CPU's clock and the disks must be back first. */
  loadState(r: StateReader): void {
    this.latch = r.u8();
    this.motorUntil = r.f64();
    this.accesses = this.loading = 0;
    this.fdc.loadState(r);
    this.fdc.driveSelected = this.selectedDrive >= 0;
    this.synced = this.cpu.tStates;
  }
}
