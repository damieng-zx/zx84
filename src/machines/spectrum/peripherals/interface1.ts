/**
 * ZX Interface 1 — Sinclair's official expansion: an 8KB shadow ROM that extends
 * BASIC (CAT/FORMAT/MOVE/OPEN#, microdrive LOAD/SAVE) plus up to eight
 * daisy-chained Microdrives. This build implements the microdrives; the RS-232
 * serial port and ZX Net are decoded but stubbed.
 *
 * Paging:
 *   • the 8KB IF1 ROM maps into 0x0000-0x1FFF on an M1 opcode fetch at 0x0008
 *     (error restart) or 0x1708 (channel handler), and unmaps on a fetch at
 *     0x0700. Only the bottom 8KB is overlaid — 0x2000-0x3FFF stays the
 *     Spectrum ROM, so the overlay is [IF1 ROM | Spectrum ROM upper half]
 *     (same shape as the VTX-5000, unlike the +D whose upper half is RAM).
 *
 * I/O ports (low-byte decode, high byte ignored):
 *   0xE7  microdrive data register (serial byte to/from the loop)
 *   0xEF  control (write) / status (read)
 *           write bits: b0 COMMS DATA, b1 COMMS CLK, b2 R/W, b3 ERASE,
 *                       b4 CTS, b5 WAIT
 *           read  bits: b0 WRITE-PROT, b1 SYNC, b2 GAP, b3 DTR, b4 BUSY
 *   0xF7  RS-232 / ZX Net — stubbed (returns idle-line values)
 *
 *   (Service Manual, section 1.4.6. The control lines ERASE, R/W and WAIT are
 *   active when 0.)
 *
 * Drive select: each drive holds one stage of a shift register. COMMS CLK goes to
 * all of them and COMMS OUT to the first, which hands its own state on to the
 * next (Service Manual, sections 2.4 and 2.5). The drive with a 1 in its stage
 * runs its motor and uses the bus. The port bit is upside down: the ROM writes
 * COMMS DATA as 0 for "on" (disassembly, SW_MOTOR).
 *
 * Note: the IF1 shares ports 0xE7/0xEF with the MGT +D. They are not used
 * together; io-ports.ts gates each on its own `enabled` flag.
 */

import type { SpectrumMemory } from '@/machines/spectrum/memory.ts';
import {
  Microdrive, STATUS_GAP, STATUS_SYNC, STATUS_WRITABLE,
} from '@/machines/spectrum/peripherals/microdrive.ts';

// Low-byte port addresses.
const PORT_DATA    = 0xE7;
const PORT_CONTROL = 0xEF; // control (write) / status (read)
const PORT_RS232   = 0xF7;
/** Idle value of port 0xF7: RXD (b7) and ZX Net (b0) low, other bits high. */
const IDLE_RS232   = 0x7E;

// Control port bits (write).
const CTL_COMMS_DATA = 0x01;
const CTL_COMMS_CLK  = 0x02;
const CTL_READ       = 0x04; // R/W: 0 to write
const CTL_NO_ERASE   = 0x08; // ERASE: 0 to erase
/** Clock high, reading, nothing erased: what the ROM leaves there at rest. */
const CONTROL_REST   = 0xEE;

/**
 * The status bits that are not from the drives, all high. DTR (b3) high says that
 * the other end of the RS-232 cable is ready: an assumption, so that printing to
 * the stubbed port ends (the ROM's TEST_DTR waits for it). BUSY (b4) and the
 * unused bits 5-7 are assumed high; the ROM does not look at them.
 */
const STATUS_OTHER = 0xF8;

export class Interface1 {
  enabled = false;
  pagedIn = false;
  romLoaded = false;

  /** 8KB shadow ROM (mapped to 0x0000-0x1FFF when paged in). */
  readonly rom = new Uint8Array(8192);
  /** 16KB slot-0 overlay: [IF1 ROM | snapshot of the Spectrum ROM upper half]. */
  private readonly overlay = new Uint8Array(16384);

  /** The eight daisy-chained microdrives (index 0 = drive 1). */
  readonly drives: Microdrive[] = Array.from({ length: 8 }, () => new Microdrive());

  /** Bumped on every microdrive byte transfer — drives the activity LED. */
  accesses = 0;

  /** Last value written to the control port. */
  private control = CONTROL_REST;

  reset(): void {
    this.pagedIn = false;
    this.control = CONTROL_REST;
    for (const d of this.drives) {
      d.setHeads(false, false);
      d.motorOn = false;
    }
  }

  loadROM(data: Uint8Array): void {
    this.rom.fill(0);
    this.rom.set(data.subarray(0, 8192));
    this.romLoaded = true;
  }

  // ── Shadow ROM paging ───────────────────────────────────────────────────
  /**
   * M1 opcode-fetch trap — page IN only. Called once per instruction from the
   * frame loop BEFORE the instruction executes, so the instruction at 0x0008 /
   * 0x1708 is fetched from the IF1 ROM. Page-OUT is handled separately AFTER the
   * instruction at 0x0700 executes (see pageOutAt below) — the byte at 0x0700 in
   * the IF1 ROM is a RET (the clean exit), so it must run from the IF1 ROM, not
   * be replaced by the underlying Spectrum ROM before it executes. (Paging out
   * too early was the cause of CAT silently failing.)
   */
  checkM1Page(pc: number, memory: SpectrumMemory): void {
    if (this.romLoaded && !this.pagedIn && (pc === 0x0008 || pc === 0x1708)) {
      this.pageIn(memory);
    }
  }

  /** True if the instruction about to run is the IF1 ROM's page-out exit (0x0700). */
  shouldPageOut(pc: number): boolean {
    return this.pagedIn && pc === 0x0700;
  }

  pageIn(memory: SpectrumMemory): void {
    if (this.pagedIn) return;
    // Preserve the Spectrum ROM's upper half (0x2000-0x3FFF); only the bottom
    // 8KB carries the IF1 ROM.
    const spectrumRom = memory.romPages[memory.currentROM];
    this.overlay.set(spectrumRom.subarray(0x2000, 0x4000), 0x2000);
    this.overlay.set(this.rom, 0);
    memory.setSlot0(this.overlay);
    this.pagedIn = true;
  }

  pageOut(memory: SpectrumMemory): void {
    if (!this.pagedIn) return;
    memory.restoreSlot0();
    this.pagedIn = false;
  }

  // ── Port decode ─────────────────────────────────────────────────────────
  matchPort(port: number): boolean {
    switch (port & 0xFF) {
      case PORT_DATA: case PORT_CONTROL: case PORT_RS232:
        return true;
      default:
        return false;
    }
  }

  readPort(port: number): number {
    switch (port & 0xFF) {
      case PORT_DATA:    return this.readData();
      case PORT_CONTROL: return this.readStatus();
      // RS-232 / Net idle line — stubbed. The IF1 ROM waits for RXD (bit 7)
      // to go high as a start bit (0x0BAF: RLCA / JR NC) and treats ZX Net
      // bit 0 high as a busy line (0x0FCC: RRCA / RET C), so an idle line
      // reads both low; a permanent 0xFF looks like constant traffic.
      case PORT_RS232:   return IDLE_RS232;
      default:           return 0xFF;
    }
  }

  writePort(port: number, val: number): void {
    switch (port & 0xFF) {
      case PORT_DATA:    this.writeData(val); break;
      case PORT_CONTROL: this.writeControl(val); break;
      case PORT_RS232:   break; // stubbed
    }
  }

  /** Read of the data port (0xE7). With no drive running, the bus stays high. */
  readData(): number {
    let val = 0xFF;
    for (const d of this.drives) {
      if (!d.motorOn) continue;
      val &= d.readByte();
      this.accesses++;
    }
    return val;
  }

  /** Write to the data port (0xE7). */
  writeData(val: number): void {
    for (const d of this.drives) {
      if (!d.motorOn) continue;
      d.writeByte(val);
      this.accesses++;
    }
  }

  /**
   * Read of the status port (0xEF). GAP and SYNC are high unless a running drive
   * pulls them low. WR PROT is the other way round: it is low, meaning "do not
   * write", unless a running drive holds a cartridge with its tab in place
   * (Service Manual, section 2.7).
   */
  readStatus(): number {
    let signal = STATUS_GAP | STATUS_SYNC;
    let writable = 0;
    for (const d of this.drives) {
      if (!d.motorOn) continue;
      const status = d.readStatus();
      signal &= status;
      writable |= status & STATUS_WRITABLE;
    }
    return STATUS_OTHER | signal | writable;
  }

  /**
   * Write to the control port (0xEF). The drives shift when COMMS CLK falls: the
   * ROM changes COMMS DATA as it raises the clock, and keeps it steady as it
   * lowers it.
   */
  writeControl(val: number): void {
    const clockFell = (this.control & ~val & CTL_COMMS_CLK) !== 0;
    this.control = val;
    const writing = (val & CTL_READ) === 0;
    const erasing = (val & CTL_NO_ERASE) === 0;
    for (const d of this.drives) d.setHeads(writing, erasing);
    if (clockFell) {
      // COMMS DATA low selects. Each drive passes on what it had.
      let select = (val & CTL_COMMS_DATA) === 0;
      for (const drive of this.drives) {
        const had = drive.motorOn;
        drive.motorOn = select;
        select = had;
      }
    }
  }

  /** True while any drive's motor is selected (for the activity indicator). */
  get anyMotorOn(): boolean {
    return this.drives.some((d) => d.motorOn);
  }
}
