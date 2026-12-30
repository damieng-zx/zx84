/**
 * SF-7000: the disk drive and 64K of RAM that plug into the SC-3000's cartridge
 * slot, in place of a cartridge.
 *
 *   0000-3FFF   its 8K start-up ROM, twice, until the program switches it off.
 *               A write goes to the RAM beneath either way
 *   0000-FFFF   its RAM, which takes the place of the SC-3000's own
 *
 *   E0, E1      uPD765A status, data
 *   E4-E7       8255. Port A in:  bit 0 the uPD765A's interrupt, 1 printer busy,
 *                                 2 the drive's index pulse
 *                     Port B out: printer data
 *                     Port C out: bit 0 drive in use (0 = yes), 1 motor (0 = on),
 *                                 2 terminal count, 3 uPD765A reset,
 *                                 6 the ROM (0) or RAM (1) at 0000-3FFF,
 *                                 7 printer strobe
 *   E8, E9      8251 data, control
 *
 * One 3" drive with one head. The serial and printer sockets have nothing in
 * them, so the printer is always busy and the 8251 is never clear to send.
 *
 * Ports, port bits and memory: Marc Le Dourain's SF-7000 page, and MAME's
 * sega/sg1000.cpp (BSD-3-Clause) for the sense of each bit.
 */

import { I8251 } from '@/cores/i8251.ts';
import { I8255 } from '@/cores/i8255.ts';
import { UPD765A } from '@/cores/upd765a.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { SG_CPU_CLOCK } from './constants.ts';

export const SF7000_ROM_SIZE = 0x2000;

const PC_MOTOR_OFF = 0x02;
const PC_TERMINAL_COUNT = 0x04;
const PC_FDC_RESET = 0x08;
const PC_RAM_LOW = 0x40;

const PA_FDC_INT = 0x01;
const PA_INDEX = 0x04;
/** Port A's other lines: the printer's BUSY, and five that go nowhere. */
const PA_IDLE = 0xFA;

/** The disk turns at 300 rpm, and its index hole takes about 4 ms to pass. */
const REVOLUTION_T = Math.round(SG_CPU_CLOCK / 5);
const INDEX_T = Math.round(SG_CPU_CLOCK * 0.004);

export class Sf7000 {
  readonly fdc = new UPD765A();
  readonly ppi = new I8255();
  readonly serial = new I8251();
  readonly ram = new Uint8Array(0x10000);
  /** The start-up ROM, or null until it has been loaded. */
  rom: Uint8Array | null = null;
  /** The user has plugged it in. It works once its ROM is there too. */
  enabled = false;
  /** uPD765A accesses this frame, for the status bar. */
  accesses = 0;
  /** Called when the ROM goes in or out of 0000-3FFF. */
  onPage: () => void = () => {};

  private motorOnT = 0;

  /** `now` is the CPU's clock. */
  constructor(private readonly now: () => number) {
    this.fdc.connected = [true, false];
    this.fdc.singleSided = [true, true];
    this.serial.setCts(false);
    this.ppi.onPortCWrite = () => this.portCChanged();
  }

  loadRom(data: Uint8Array): void {
    if (data.length !== SF7000_ROM_SIZE) throw new Error(`The SF-7000 ROM is 8K, and this is ${data.length} bytes`);
    this.rom = data.slice();
  }

  get fitted(): boolean { return this.enabled && this.rom !== null; }

  /** The ROM is at 0000-3FFF. The pin has to be driven high to remove it. */
  get romPaged(): boolean { return (this.ppi.driven(2) & PC_RAM_LOW) === 0; }

  get motorOn(): boolean { return this.fdc.motorOn; }

  /** Power on. The disk stays in the drive. */
  reset(): void {
    this.ram.fill(0);
    this.ppi.reset();
    this.serial.reset();
    this.fdc.reset();
    this.fdc.setMotor(false);
    this.accesses = 0;
    this.onPage();
  }

  private portCChanged(): void {
    const c = this.ppi.driven(2);
    const motor = (this.ppi.direction(2) & PC_MOTOR_OFF) !== 0 && (c & PC_MOTOR_OFF) === 0;
    // The controller's reset also forgets the motor, which it does not control.
    if ((c & PC_FDC_RESET) !== 0) this.fdc.reset();
    if (motor && !this.turning) this.motorOnT = this.now();
    this.turning = motor;
    this.fdc.setMotor(motor);
    this.fdc.setTerminalCount((c & PC_TERMINAL_COUNT) !== 0);
    this.onPage();
  }
  private turning = false;

  private get heldInReset(): boolean { return (this.ppi.driven(2) & PC_FDC_RESET) !== 0; }

  /** The index hole is passing: only a turning disk has one. */
  private get index(): boolean {
    return this.turning && this.fdc.getDiskImage(0) !== null
      && (this.now() - this.motorOnT) % REVOLUTION_T < INDEX_T;
  }

  // ── Ports (E0-FF) ────────────────────────────────────────────────────────

  /** The byte at a port, or -1 where nothing answers. */
  read(low: number): number {
    switch (low) {
      case 0xE0: this.accesses++; return this.heldInReset ? 0 : this.fdc.readStatus();
      case 0xE1: this.accesses++; return this.heldInReset ? 0xFF : this.fdc.readData();
      case 0xE4: case 0xE5: case 0xE6: case 0xE7:
        this.ppi.portAInput = PA_IDLE | (this.fdc.interruptLine ? PA_FDC_INT : 0) | (this.index ? PA_INDEX : 0);
        return this.ppi.read(low & 3);
      case 0xE8: return this.serial.readData();
      case 0xE9: return this.serial.readStatus();
    }
    return -1;
  }

  write(low: number, val: number): void {
    switch (low) {
      case 0xE1:
        this.accesses++;
        if (!this.heldInReset) this.fdc.writeData(val);
        break;
      case 0xE4: case 0xE5: case 0xE6: case 0xE7: this.ppi.write(low & 3, val); break;
      case 0xE8: this.serial.writeData(val); break;
      case 0xE9: this.serial.writeControl(val); break;
    }
  }

  // ── Snapshot state: everything but the disk and the ROM ──────────────────

  saveState(w: StateWriter): void {
    w.raw(this.ram);
    this.ppi.saveState(w);
    this.serial.saveState(w);
    w.bool(this.turning);
    w.f64(this.motorOnT);
    this.fdc.saveState(w);
  }

  /** The disk goes in the drive first (see `UPD765A.loadState`). */
  loadState(r: StateReader): void {
    r.rawInto(this.ram);
    this.ppi.loadState(r);
    this.serial.loadState(r);
    this.turning = r.bool();
    this.motorOnT = r.f64();
    this.fdc.loadState(r);
    this.onPage();
  }
}
