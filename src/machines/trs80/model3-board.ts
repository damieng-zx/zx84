/**
 * The TRS-80 Model III's I/O: its interrupt and NMI glue, the real-time
 * clock, the FD1793 and the drive select latch, all on the motherboard and
 * all on Z80 ports (Model III Technical Reference Manual, read against the
 * ROM's own use of them):
 *
 *   E0  write: INT mask. Bit 0 cassette rising edge, 1 cassette falling
 *       edge, 2 real-time clock, 3 I/O bus, 4-6 RS-232.
 *       read: INT status, the same bits, active low. The ROM's IM 1 handler
 *       (35C2) shifts them out from bit 0 and dispatches on each 0.
 *   E4  write: NMI mask. Bit 7 the FDC's INTRQ, bit 6 the drive motor
 *       time-out.
 *       read: NMI status, active low: bit 7 INTRQ, bit 6 the motor time-out,
 *       bit 5 the reset button (the ROM's NMI handler at 3039 restarts at
 *       0000 when it reads 0 there).
 *   E8-EB  RS-232: not fitted. Reads 0xFF, which is how the ROM tells (35FC).
 *   EC  write: bit 1 cassette motor (1 = on: the ROM ORs in 02 to start the
 *       tape, 31E8), bit 2 32 characters a line, bit 3 the character bank
 *       for codes C0-FF (set: special symbols, as the ROM starts; clear:
 *       katakana; the ROM toggles it with XOR 08 at 056B, see video.ts),
 *       bit 4 the I/O bus, bit 5 video wait states.
 *       read: clears the clock interrupt (the ROM's clock handler at 352D).
 *   F0-F3  FD1793: command/status, track, sector, data.
 *   F4  write: drive select. Bits 0-3 drives 0-3, bit 4 side, bit 5 write
 *       precompensation, bit 6 WAIT, bit 7 MFM. Every write retriggers the
 *       drive motors' one-shot.
 *   F8  printer: reads the status (nothing attached: ready), drops writes.
 *   FF  the cassette (cassette.ts); reading it clears the cassette edge
 *       interrupts.
 *
 * The clock is vertical drive ÷ 2: 30 Hz on a 60 Hz machine. It latches only
 * while enabled in the mask, and INT is held while any enabled bit is
 * latched. The FD1793's INTRQ goes to NMI through the E4 mask, so the CPU
 * takes an NMI on the rising edge of (INTRQ and mask bit 7).
 *
 * WAIT (F4 bit 6) holds the CPU until the controller raises DRQ or INTRQ, so
 * a DOS can move a sector with a bare INI loop. The controller here has no
 * byte clock: each data byte is ready the moment it is read, so the wait
 * always ends at once and nothing needs holding.
 *
 * The disk drives are an option: a cassette-only Model III has no controller
 * fitted, F0-F4 read 0xFF, and the ROM goes straight to BASIC (3492). Putting
 * a disk in a drive fits them (services/disks.ts).
 */

import { WD179x } from '@/cores/wd179x.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { TRS80_PRINTER_READY } from './memory.ts';

/** INT mask and status bits (port E0). */
export const M3_INT_CASS_RISE = 0x01;
export const M3_INT_CASS_FALL = 0x02;
export const M3_INT_RTC = 0x04;
/** NMI mask and status bits (port E4). */
export const M3_NMI_INTRQ = 0x80;
export const M3_NMI_MOTOR = 0x40;
/** E4 status bit 5: the RESET button, active low. */
export const M3_NMI_RESET = 0x20;

/** Port EC bits. */
export const M3_EC_MOTOR = 0x02;
export const M3_EC_WIDE = 0x04;
export const M3_EC_SPECIALS = 0x08;

/** The drives the Model III's cable carries. */
export const M3_DRIVES = 4;

/** Frames the drive motors run after the last F4 write before they time out
 *  *(the manual gives the one-shot as about 2 s; not measured)*. */
const MOTOR_FRAMES = 120;

export class Trs80M3Board {
  readonly fdc = new WD179x({ variant: '179x', statusBit7: 'not-ready', formatSectorsPerTrack: 18 });
  /** The controller and drives are fitted. */
  disksFitted = false;

  /** Port E0 as written. */
  intMask = 0;
  /** Interrupts latched, active high (E0 reads their complement). */
  private intLatch = 0;
  /** Port E4 as written. */
  nmiMask = 0;
  /** Port EC as written. */
  ec = 0;
  /** Port F4 as written. */
  driveSelect = 0;
  /** Vertical drive count, for the ÷ 2. */
  private fields = 0;
  /** Frames until the motors time out; 0 once they have. */
  private motorFrames = 0;
  private motorTimedOut = false;
  /** The NMI gate's output last time it was looked at (NMI is edge-triggered). */
  private nmiLevel = false;
  /** The orange RESET button above the keypad is held down. It raises NMI
   *  without a mask, and E4 bit 5 reads 0 while it is down, which is how the
   *  ROM's NMI handler (3039) tells it from the disk and restarts at 0000. */
  resetButton = false;

  /** Power-on: masks and latches clear, the controller reset. */
  reset(): void {
    this.intMask = 0;
    this.intLatch = 0;
    this.nmiMask = 0;
    this.ec = 0;
    this.driveSelect = 0;
    this.fields = 0;
    this.motorFrames = 0;
    this.motorTimedOut = false;
    this.nmiLevel = false;
    this.resetButton = false;
    this.fdc.reset();
    // A master reset makes the 1793 run a RESTORE, as on the Model I's 1771.
    if (this.disksFitted) this.fdc.writeCommand(0x03);
  }

  /** Port EC's 32-column bit. */
  get wide(): boolean { return (this.ec & M3_EC_WIDE) !== 0; }
  /** Codes C0-FF show katakana (port EC bit 3 clear). */
  get kana(): boolean { return (this.ec & M3_EC_SPECIALS) === 0; }
  /** Port EC's cassette motor bit. */
  get cassetteMotor(): boolean { return (this.ec & M3_EC_MOTOR) !== 0; }

  /** The level on the Z80's INT pin. */
  get intLine(): boolean { return (this.intLatch & this.intMask) !== 0; }

  /** Interrupts latched (active high), for the debugger. */
  get pendingInts(): number { return this.intLatch & this.intMask; }

  /** A field has started: count it, and every second one ticks the clock. */
  vsync(): void {
    this.fields ^= 1;
    if (this.fields === 0 && (this.intMask & M3_INT_RTC)) this.intLatch |= M3_INT_RTC;
    if (this.motorFrames > 0 && --this.motorFrames === 0) {
      this.motorTimedOut = true;
      this.fdc.motorOn = false;
    }
  }

  /** A cassette edge (see Trs80Cassette.onEdge). */
  cassetteEdge(rising: boolean): void {
    const bit = rising ? M3_INT_CASS_RISE : M3_INT_CASS_FALL;
    if (this.intMask & bit) this.intLatch |= bit;
  }

  /** Port FF was read: the cassette edge interrupts are acknowledged. */
  clearCassetteInts(): void { this.intLatch &= ~(M3_INT_CASS_RISE | M3_INT_CASS_FALL); }

  /** The NMI gate: INTRQ and the motor time-out, each through its mask, and
   *  the RESET button. */
  private nmiGate(): boolean {
    return this.resetButton
      || ((this.nmiMask & M3_NMI_INTRQ) !== 0 && this.disksFitted && this.fdc.interruptRequest)
      || ((this.nmiMask & M3_NMI_MOTOR) !== 0 && this.motorTimedOut);
  }

  /** True once per rising edge of the NMI line (call after each instruction). */
  takeNmi(): boolean {
    const level = this.nmiGate();
    const edge = level && !this.nmiLevel;
    this.nmiLevel = level;
    return edge;
  }

  /** IN from ports E0-F8 (FF is the cassette's); null for a port nothing answers. */
  read(port: number): number | null {
    switch (port) {
      case 0xE0: case 0xE1: case 0xE2: case 0xE3:
        return ~(this.intLatch & this.intMask) & 0xFF;
      case 0xE4: case 0xE5: case 0xE6: case 0xE7: {
        // Bit 5 reads 0 while the RESET button is down.
        let v = this.resetButton ? 0xFF & ~M3_NMI_RESET : 0xFF;
        if (this.disksFitted && this.fdc.interruptRequest) v &= ~M3_NMI_INTRQ;
        if (this.motorTimedOut) v &= ~M3_NMI_MOTOR;
        return v;
      }
      case 0xEC: case 0xED: case 0xEE: case 0xEF:
        this.intLatch &= ~M3_INT_RTC;
        return 0xFF;
      case 0xF0: return this.disksFitted ? this.fdc.readStatus() : 0xFF;
      case 0xF1: return this.disksFitted ? this.fdc.readTrack() : 0xFF;
      case 0xF2: return this.disksFitted ? this.fdc.readSectorReg() : 0xFF;
      case 0xF3: return this.disksFitted ? this.fdc.readData() : 0xFF;
      case 0xF8: case 0xF9: case 0xFA: case 0xFB:
        return TRS80_PRINTER_READY;
      default: return null;
    }
  }

  /** What `read` would return, without its side effects (the debugger). */
  peek(port: number): number | null {
    switch (port) {
      case 0xEC: case 0xED: case 0xEE: case 0xEF: return 0xFF;
      case 0xF0: case 0xF3: return 0xFF;
      default: return this.read(port);
    }
  }

  /** OUT to ports E0-F8. Returns true when the port is one of the board's. */
  write(port: number, val: number): boolean {
    val &= 0xFF;
    switch (port) {
      case 0xE0: case 0xE1: case 0xE2: case 0xE3: this.intMask = val; return true;
      case 0xE4: case 0xE5: case 0xE6: case 0xE7: this.nmiMask = val; return true;
      case 0xEC: case 0xED: case 0xEE: case 0xEF: this.ec = val; return true;
      case 0xF0: if (this.disksFitted) this.fdc.writeCommand(val); return true;
      case 0xF1: if (this.disksFitted) this.fdc.writeTrack(val); return true;
      case 0xF2: if (this.disksFitted) this.fdc.writeSectorReg(val); return true;
      case 0xF3: if (this.disksFitted) this.fdc.writeData(val); return true;
      case 0xF4: case 0xF5: case 0xF6: case 0xF7: this.selectDrives(val); return true;
      case 0xF8: case 0xF9: case 0xFA: case 0xFB: return true;
      default: return false;
    }
  }

  /** Bits 0-3 pick a drive (the lowest set), bit 4 the side, bit 7 MFM. */
  private selectDrives(val: number): void {
    this.driveSelect = val;
    if (!this.disksFitted) return;
    const fdc = this.fdc;
    for (let u = 0; u < M3_DRIVES; u++) {
      if (val & (1 << u)) { fdc.selectDrive(u); break; }
    }
    fdc.setSide((val >> 4) & 1);
    fdc.setDensity((val & 0x80) === 0);
    if (val & 0x0F) {
      fdc.motorOn = true;
      this.motorFrames = MOTOR_FRAMES;
      this.motorTimedOut = false;
    }
  }

  saveState(w: StateSink): void {
    w.bool(this.disksFitted);
    w.u8(this.intMask); w.u8(this.intLatch); w.u8(this.nmiMask);
    w.u8(this.ec); w.u8(this.driveSelect); w.u8(this.fields);
    w.u16(this.motorFrames); w.bool(this.motorTimedOut); w.bool(this.nmiLevel);
  }

  loadState(r: StateSource): void {
    this.disksFitted = r.bool();
    this.intMask = r.u8(); this.intLatch = r.u8(); this.nmiMask = r.u8();
    this.ec = r.u8(); this.driveSelect = r.u8(); this.fields = r.u8();
    this.motorFrames = r.u16(); this.motorTimedOut = r.bool(); this.nmiLevel = r.bool();
  }
}
