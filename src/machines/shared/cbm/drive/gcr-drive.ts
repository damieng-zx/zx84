/**
 * The disk part of a Commodore 5.25" GCR drive (the 1541, 1571 and 1551): the
 * head, the stepper, the turning disk and the electronics that make bytes of
 * the bits passing under the head. There is no floppy controller chip, so the
 * DOS does the rest itself:
 *
 *  - Rotation. The disk turns at 300 rpm while the motor is on, and the bits of
 *    the track under the head pass at one of four rates (the speed zone): a bit
 *    cell is 3.25 to 4 microseconds, so a byte is 26 to 32.
 *  - Head. The stepper moves the head one half-track each time its 2-bit phase
 *    counts up or down by one.
 *  - Sync. Ten or more 1 bits in a row are sync, and hold the bit counter at
 *    zero, so the first bit after them starts a byte.
 *  - Byte ready. Every eight bits outside sync a byte is complete.
 *  - Write. The same eight-bit cycle the other way: the byte waiting on the
 *    port is shifted out to the head, one bit per cell, from the next byte
 *    boundary.
 *
 * What a drive's CPU sees of that differs from drive to drive (the 1541 and
 * 1571 have it on a 6522, the 1551 on its CPU's own port and a 6523), so a
 * subclass says which way the head is going (`writeMode`), what is on the port
 * the head writes from (`writeLatch`) and what a byte off the disk does
 * (`byteRead`, `byteSignal`), and passes the control lines on (`followControl`).
 */

import { M6502 } from '@/cores/m6502.ts';
import {
  C64_HALF_TRACKS, readC64Disk, speedZone, TRACK_BYTES_BY_ZONE, writeC64Disk, type C64Disk, type C64Track,
} from '@/media/floppy/c64-disk.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import {
  c64DiskImage, isC64DiskImage, parseC64Disk, serializeC64Disk,
} from '@/media/floppy/c64-disk.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import type { CbmDriveModel, CbmDriveUnit } from './drive-unit.ts';

/** Quarter microseconds per bit cell for speed zones 0-3 (8 bits in 32/30/28/26). */
const BIT_QUARTERS = [16, 15, 14, 13] as const;
/** After a disk is put in or taken out the write-protect sensor reads the
 *  opposite of its final value this long, so the DOS sees the change however
 *  the two disks' tabs compare. */
const SENSOR_FLIP_CYCLES = 40_000;

export abstract class GcrDrive implements CbmDriveUnit {
  abstract readonly model: CbmDriveModel;
  abstract readonly clockHz: number;
  abstract readonly romSize: number;
  readonly cpu = new M6502();
  readonly ram = new Uint8Array(0x800);
  abstract rom: Uint8Array;
  hasRom = false;
  unit = 0;
  peers: readonly CbmDriveUnit[] = [];

  disk: C64Disk | null = null;
  /** The file the disk came from, for the Drives pane and for saving. */
  mediaName = '';
  writeProtected = false;
  /** The mounted disk has been written to since it was put in or saved. */
  dirty = false;

  // Mechanics.
  protected halfTrack = 34;
  protected track: C64Track | null = null;
  protected bitPos = 0;
  protected quarters = 0;
  protected motor = false;
  protected led = false;
  protected zone = 0;
  protected lastPhase = 0;
  protected sensorFlipUntil = 0;
  /** How long the sensor flips for, in this drive's own clock ticks. */
  protected sensorFlipCycles = SENSOR_FLIP_CYCLES;

  // Read/write head electronics.
  protected syncShift = 0;
  protected shiftReg = 0;
  protected bitCount = 0;
  protected inSync = false;
  protected writeShift = 0x55;
  protected writing = false;

  /** Bytes the controller has moved since the last `takeActivity`. */
  protected activity = 0;
  /** A byte has come off the head since the DOS last read port A (the 1571 can
   *  read this on VIA 1). */
  protected byteReady = false;

  constructor() {
    this.cpu.read = (addr) => this.busRead(addr);
    this.cpu.write = (addr, value) => this.busWrite(addr, value);
  }

  // ── What a drive wires to the mechanism ─────────────────────────────────

  /** The head is writing. */
  protected abstract get writeMode(): boolean;
  /** What is on the port the head writes from. */
  protected abstract get writeLatch(): number;
  /** Quarter microseconds in one CPU cycle: 4 at 1 MHz, 2 at 2 MHz. */
  protected get quartersPerCycle(): number { return 4; }
  /** Eight bits read off the disk, for the port. */
  protected abstract byteRead(value: number): void;
  /** A byte boundary has gone by, reading or writing. */
  protected abstract byteSignal(): void;

  protected abstract busRead(addr: number): number;
  protected abstract busWrite(addr: number, value: number): void;
  abstract runTo(target: number): void;
  abstract setHostLines(atn: boolean, clk: boolean, data: boolean): void;
  abstract readonly clkAsserted: boolean;
  abstract readonly dataAsserted: boolean;
  abstract describe(): string[];
  abstract saveState(w: StateSink): void;
  abstract loadState(r: StateSource): void;

  // ── Power ───────────────────────────────────────────────────────────────

  /** Install the DOS ROM. */
  loadRom(data: Uint8Array): void {
    this.rom.fill(0xFF);
    this.rom.set(data.subarray(0, this.romSize));
    this.hasRom = data.length >= this.minRomSize;
    this.reset();
  }

  /** The least a ROM image may be and still start. */
  protected get minRomSize(): number { return this.romSize; }

  /** Power on: the ROM starts, the head stays where it was. */
  reset(): void {
    this.ram.fill(0);
    this.motor = this.led = false;
    this.zone = 0;
    this.lastPhase = 0;
    this.syncShift = this.shiftReg = this.bitCount = 0;
    this.inSync = false;
    this.writing = false;
    this.writeShift = 0x55;
    this.quarters = 0;
    this.sensorFlipUntil = 0;
    this.activity = 0;
    this.byteReady = false;
    this.cpu.reset();
  }

  get cycles(): number { return this.cpu.tStates; }

  // ── Media ───────────────────────────────────────────────────────────────

  get loaded(): boolean { return this.disk !== null; }

  mountImage(data: Uint8Array, name: string, silent = false): void {
    let disk: C64Disk;
    try {
      disk = parseC64Disk(data);
    } catch (e) {
      throw new Error(`a ${this.model} reads .d64 and .g64 disks; ${e instanceof Error ? e.message : String(e)}`);
    }
    this.insertDisk(disk, this.writeProtected, name, silent);
  }

  insertImage(image: DskImage, name: string): void {
    if (!isC64DiskImage(image)) throw new Error('not a Commodore 1541 disk');
    this.insertDisk(image.c64, this.writeProtected, name);
  }

  saveImage(): { data: Uint8Array; ext: string } | null {
    if (!this.disk) return null;
    const out = serializeC64Disk(this.disk);
    this.dirty = false;
    return out;
  }

  diskImage(): DskImage | null { return this.disk ? c64DiskImage(this.disk) : null; }

  /** Put a disk in. `silent` swaps the disk without the write-protect sensor
   *  flickering, for putting back the disk a restored snapshot already had. */
  insertDisk(disk: C64Disk, writeProtected = false, name = '', silent = false): void {
    this.disk = disk;
    this.mediaName = name;
    this.writeProtected = writeProtected;
    this.dirty = false;
    if (!silent) this.sensorFlipUntil = this.cpu.tStates + this.sensorFlipCycles;
    this.seatTrack();
  }

  ejectDisk(): void {
    this.disk = null;
    this.mediaName = '';
    this.dirty = false;
    this.sensorFlipUntil = this.cpu.tStates + this.sensorFlipCycles;
    this.seatTrack();
  }

  setWriteProtect(on: boolean): void {
    this.writeProtected = on;
    this.sensorFlipUntil = this.cpu.tStates + this.sensorFlipCycles;
  }

  /** The half-tracks under the head: a 1571's second side has its own. */
  protected get trackSet(): (C64Track | null)[] | null {
    return this.disk?.tracks ?? null;
  }

  /** The track under the head after the head or the disk changed. */
  protected seatTrack(): void {
    const next = this.trackSet?.[this.halfTrack] ?? null;
    const old = this.track;
    if (old && next && old.length !== next.length) {
      this.bitPos = Math.floor(this.bitPos * next.length / old.length);
    }
    if (next && this.bitPos >= next.length) this.bitPos %= next.length;
    this.track = next;
  }

  /** Write-protect sensor: set when a disk without a protect tab is in. */
  protected sensorWritable(): boolean {
    const writable = this.disk !== null && !this.writeProtected;
    return this.cpu.tStates < this.sensorFlipUntil ? !writable : writable;
  }

  // ── Mechanics ───────────────────────────────────────────────────────────

  /** Follow the drive's control lines, `out` on the pins `ddr` makes outputs:
   *  stepper phase (bits 0-1), motor (2), LED (3, set = lit) and speed zone
   *  (5-6). Every one of these drives has them on the same bits of a port. */
  protected followControl(out: number, ddr: number): void {
    if ((ddr & 0x03) === 0x03) {
      const phase = out & 3;
      if (phase !== this.lastPhase) {
        const delta = (phase - this.lastPhase) & 3;
        if (delta === 1) this.stepHead(1);
        else if (delta === 3) this.stepHead(-1);
        this.lastPhase = phase;
      }
    }
    if (ddr & 0x04) this.motor = (out & 0x04) !== 0;
    if (ddr & 0x08) this.led = (out & 0x08) !== 0;
    if ((ddr & 0x60) === 0x60) this.zone = (out >> 5) & 3;
  }

  protected stepHead(dir: number): void {
    const next = Math.min(C64_HALF_TRACKS - 1, Math.max(0, this.halfTrack + dir));
    if (next === this.halfTrack) return;
    this.halfTrack = next;
    this.seatTrack();
  }

  get currentHalfTrack(): number { return this.halfTrack; }
  /** The track number (1-based) the head is over, as the pane shows it. */
  get currentTrack(): number { return (this.halfTrack >> 1) + 1; }
  get motorOn(): boolean { return this.motor; }
  get ledOn(): boolean { return this.led; }
  get isWriting(): boolean { return this.writing && this.motor; }

  /** Bytes moved to or from the head since the last call. */
  takeActivity(): number {
    const n = this.activity;
    this.activity = 0;
    return n;
  }

  /** Turn the disk, bit cell by bit cell, for so many CPU cycles. */
  protected advanceHead(cycles: number): void {
    if (!this.motor) return;
    this.quarters += cycles * this.quartersPerCycle;
    let cell = BIT_QUARTERS[this.zone];
    while (this.quarters >= cell) {
      this.quarters -= cell;
      this.clockBit();
      cell = BIT_QUARTERS[this.zone];
    }
  }

  protected clockBit(): void {
    let track = this.track;
    this.writing = this.writeMode;
    if (this.writing) {
      // Writing on a track the image does not have formats it, as it would on a real disk.
      if (!track && this.disk && !this.writeProtected) track = this.createTrack();
      const bit = (this.writeShift >> 7) & 1;
      this.writeShift = (this.writeShift << 1) & 0xFF;
      if (track && !this.writeProtected) {
        const at = this.bitPos;
        const mask = 0x80 >> (at & 7);
        if (bit) track.bits[at >> 3] |= mask;
        else track.bits[at >> 3] &= ~mask;
        this.dirty = true;
      }
      this.syncShift = 0;
      this.inSync = false;
      if (++this.bitCount === 8) {
        this.bitCount = 0;
        this.writeShift = this.writeLatch & 0xFF;
        this.byteSignal();
      }
    } else {
      const bit = track ? (track.bits[this.bitPos >> 3] >> (7 - (this.bitPos & 7))) & 1 : 0;
      this.syncShift = ((this.syncShift << 1) | bit) & 0x3FF;
      this.shiftReg = ((this.shiftReg << 1) | bit) & 0xFF;
      if (this.syncShift === 0x3FF) {
        this.inSync = true;
        this.bitCount = 0;
      } else {
        this.inSync = false;
        if (++this.bitCount === 8) {
          this.bitCount = 0;
          this.byteRead(this.shiftReg);
          this.writeShift = 0x55;
          this.byteSignal();
        }
      }
    }
    if (track && ++this.bitPos >= track.length) this.bitPos = 0;
  }

  /** A new, empty track under the head, for the DOS to format. */
  protected createTrack(): C64Track | null {
    const set = this.trackSet;
    if (!set) return null;
    const zone = speedZone((this.halfTrack >> 1) + 1);
    const bytes = TRACK_BYTES_BY_ZONE[zone];
    const track: C64Track = { bits: new Uint8Array(bytes), length: bytes * 8, zone };
    set[this.halfTrack] = track;
    this.track = track;
    this.bitPos = 0;
    return track;
  }

  // ── Snapshot ────────────────────────────────────────────────────────────

  /** The head and its electronics, as every drive's snapshot carries them. */
  protected saveMechanics(w: StateSink): void {
    w.u8(this.halfTrack); w.u32(this.bitPos); w.u32(this.quarters);
    w.bool(this.motor); w.bool(this.led); w.u8(this.zone); w.u8(this.lastPhase);
    w.f64(this.sensorFlipUntil);
    w.u16(this.syncShift); w.u8(this.shiftReg); w.u8(this.bitCount);
    w.bool(this.inSync); w.u8(this.writeShift); w.bool(this.writing);
  }

  protected loadMechanics(r: StateSource): void {
    this.halfTrack = r.u8(); this.bitPos = r.u32(); this.quarters = r.u32();
    this.motor = r.bool(); this.led = r.bool(); this.zone = r.u8() & 3; this.lastPhase = r.u8() & 3;
    this.sensorFlipUntil = r.f64();
    this.syncShift = r.u16(); this.shiftReg = r.u8(); this.bitCount = r.u8();
    this.inSync = r.bool(); this.writeShift = r.u8(); this.writing = r.bool();
    this.seatTrack();
  }

  /** The disk with everything written to it, for the snapshot's media section. */
  saveDisk(w: StateSink): void {
    w.bool(this.disk !== null);
    if (!this.disk) return;
    w.str(this.mediaName);
    w.bool(this.writeProtected);
    w.bool(this.dirty);
    writeC64Disk(w, this.disk);
  }

  loadDisk(r: StateSource): void {
    if (!r.bool()) { this.disk = null; this.mediaName = ''; this.dirty = false; this.seatTrack(); return; }
    this.mediaName = r.str();
    this.writeProtected = r.bool();
    const dirty = r.bool();
    this.disk = readC64Disk(r);
    this.dirty = dirty;
    this.seatTrack();
  }
}
