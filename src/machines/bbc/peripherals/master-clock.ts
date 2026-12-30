/**
 * The Master 128's clock and battery-backed RAM: an MC146818 on the System VIA.
 *
 * The chip shares the slow data bus (port A) with the keyboard and the sound
 * chip, and four other lines work it (Master Series Service Manual, 5.3):
 *
 *   port B bit 6     chip enable (an inverter makes it active high)
 *   port B bit 7     address strobe: the address is taken as it falls
 *   IC32 output 1    high to read, low to write
 *   IC32 output 2    data strobe: the chip drives the bus while it is high in a
 *                    read, and takes the byte as it falls in a write
 *
 * The chip can interrupt the CPU, but only once a link that Acorn left out is
 * fitted, so that is not wired here.
 *
 * Its fifty bytes of RAM are the machine's configuration (`*CONFIGURE`). What
 * they mean is in BeebWiki's "CMOS configuration RAM allocation"; how each is
 * read is in the OS's own start-up code.
 */

import { Mc146818 } from '@/cores/mc146818.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** The configuration a new machine has. The bytes' meanings are as `*STATUS`
 *  lists them. Acorn did not publish what the factory put there, so this is what
 *  suits the machine as it is here: BASIC and the DFS (most discs are DFS
 *  discs), Mode 7, no Tube and no hard disc, and the Model B's own defaults for
 *  the rest. */
export function defaultConfiguration(): Uint8Array {
  const ram = new Uint8Array(50);
  ram.set([
    0x01,        // 0       Econet station 1
    0xFE, 0x00,  // 1, 2    file server 254
    0xEB, 0x00,  // 3, 4    printer server 235
    0xC9,        // 5       language ROM 12 (BASIC), filing system ROM 9 (DFS)
    0xFF, 0xFF,  // 6, 7    every ROM plugged in
    0x00,        // 8       Edit
    0x00,        // 9       telecommunications
    0x17,        // 10      Mode 7; TV 0,1
    0xA0,        // 11      CAPS; the fastest drives; floppy; the ADFS mounts its disc
    0x32, 0x08,  // 12, 13  key repeat: after 50, every 8 hundredths of a second
    0x0A,        // 14      the printer ignores line feeds
    0x2C,        // 15      no Tube; printer 1; 1200 baud
    0xA6,        // 16      loud; no boot; scrolling; external Tube; data format 5
  ]);
  return ram;
}

/** Set what `*CONFIGURE TUBE` or `NOTUBE` does and, when there is one, what `INTUBE`
 *  or `EXTUBE` does: bit 0 of byte 15, and bit 2 of byte 16 for the external one
 *  (as MOS 3.20 reads them before it looks for a second processor). */
export function configureTube(ram: Uint8Array, tube: 'none' | 'internal' | 'external'): void {
  ram[15] = (ram[15] & ~1) | (tube === 'none' ? 0 : 1);
  if (tube !== 'none') ram[16] = (ram[16] & ~4) | (tube === 'external' ? 4 : 0);
}

export class MasterClock {
  readonly chip = new Mc146818();
  private enabled = false;
  private addressStrobe = false;
  private reading = true;
  private dataStrobe = false;
  /** The register selected, kept for a snapshot. */
  private address = 0;
  /** What the chip puts on the bus while it drives it. */
  private output = 0xFF;

  constructor() { this.chip.ram.set(defaultConfiguration()); }

  /** The fifty bytes the battery keeps. */
  get ram(): Uint8Array { return this.chip.ram; }

  /** The byte the chip drives onto the slow bus, or -1 when it is not. */
  get driven(): number { return this.enabled && this.reading && this.dataStrobe ? this.output : -1; }

  /** Port B bits 6 and 7 as they now stand; `bus` is the slow data bus. */
  setSelect(enable: boolean, addressStrobe: boolean, bus: number): void {
    this.enabled = enable;
    if (this.addressStrobe && !addressStrobe && enable) this.latch(bus);
    this.addressStrobe = addressStrobe;
  }

  /** IC32 output 1. */
  setRead(read: boolean): void { this.reading = read; }

  /** IC32 output 2; `bus` is the slow data bus. */
  setDataStrobe(high: boolean, bus: number): void {
    if (high === this.dataStrobe) return;
    this.dataStrobe = high;
    if (!this.enabled) return;
    if (high && this.reading) this.output = this.chip.readData();
    else if (!high && !this.reading) this.chip.writeData(bus);
  }

  private latch(address: number): void {
    this.address = address & 0x3F;
    this.chip.select(this.address);
  }

  /** The machine's reset: the lines go as the VIA and IC32 leave them. The chip
   *  is on its battery and keeps everything. */
  reset(): void {
    this.enabled = this.addressStrobe = this.dataStrobe = false;
    this.reading = true;
  }

  /** Give the machine the configuration it came with. */
  restoreConfiguration(): void { this.chip.ram.set(defaultConfiguration()); }

  /** Set the clock, in the format the OS keeps it in (BCD, 24-hour). */
  setTime(t: Parameters<Mc146818['setTime']>[0]): void {
    this.chip.select(0x0B);
    this.chip.writeData(0x02);
    this.chip.select(this.address);
    this.chip.setTime(t);
  }

  /** Snapshot: how the bus stands. The time and the configuration belong to the
   *  machine and not to the program running on it, so a snapshot leaves them. */
  saveState(w: StateWriter): void {
    w.bool(this.enabled); w.bool(this.addressStrobe); w.bool(this.reading); w.bool(this.dataStrobe);
    w.u8(this.address); w.u8(this.output);
  }

  loadState(r: StateReader): void {
    this.enabled = r.bool(); this.addressStrobe = r.bool(); this.reading = r.bool(); this.dataStrobe = r.bool();
    this.latch(r.u8());
    this.output = r.u8();
  }
}

