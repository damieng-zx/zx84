/**
 * The Starpath Supercharger: a cartridge with 6K of RAM, loaded from cassette
 * through a lead to the tape player's earphone socket, and 2K of ROM to do it.
 * Facts from docs/plans/atari-2600.md §6.5.
 *
 * The 4K window shows two of the four 2K banks, three of RAM and the ROM, as the
 * control byte says:
 *
 *   bits 5-7  the length of a pulse in the tape loader (not needed here)
 *   bits 2-4  the banks
 *   bit 1     the RAM can be written
 *   bit 0     the ROM is switched off to save power (no effect here)
 *
 * The slot has no read/write line, so a byte is written by two accesses. One
 * anywhere in $F000-$F0FF puts the low byte of its address in a latch. The place
 * reached five changes of address later is where it goes, and answers with it. An
 * access to $FFF8
 * makes the latch the control byte.
 *
 * A `.bin` image is what the ROM would have had off the tape: for each load, 8K
 * of memory (the last 2K unused) and a 256-byte header. The ROM itself is
 * Starpath's and is not here. `LOADER` is our own short program in its place,
 * which has the image copied to RAM at once and starts it as the ROM would.
 *
 * The image stands for the tape, which stays where it is when the console is
 * switched off. So switching on again goes on to the next load that can start by
 * itself: that is how the games of *Party Mix* are reached.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const BANK = 0x800;
export const SUPERCHARGER_RAM = 3 * BANK;
/** The bytes in an image for each load. */
export const LOAD_BYTES = 0x2100;

/** Which bank is in each half of the window, by the control byte's bits 2-4. */
export const ROM_BANK = 3;
const LOWER: readonly number[] = [2, 0, 2, 0, 2, 1, 2, 1];
const UPPER: readonly number[] = [ROM_BANK, ROM_BANK, 0, 2, ROM_BANK, ROM_BANK, 1, 2];
const CAN_WRITE = 0x02;

const CONTROL_HOTSPOT = 0xFF8;
/** Changes of address from a byte being latched to it being written. */
const WRITE_DELAY = 5;

/** The header's fields, from its start in a load. */
const HEADER = 0x2000;
const START = 0, CONTROL = 2, BLOCKS = 3, NUMBER = 5, BLOCK_PLACES = 0x10;
const BLOCK = 0x100, MOST_BLOCKS = SUPERCHARGER_RAM / BLOCK;

/** Where in the ROM the loader keeps what it needs from the load, and the
 *  addresses it stores to, to have one brought in. */
const START_JUMP = 0x7D0, CONTROL_COPY = 0x7D6, FOUND = 0x7D7;
const LOAD_FIRST = 0xFE0, LOAD_NUMBERED = 0xFE1, LOAD_NEXT = 0xFE2;

/**
 * Our program for the ROM. A game that comes in parts calls it as it would
 * Starpath's: at $F800 to load the part whose number is in $FA, and at $F80A to
 * ask for the tape to be wound back, which here starts again from the first.
 *
 * It starts the program just loaded with the registers and memory Starpath's
 * leaves: $80 holds the control byte, $81-$9D are zero, $FA has the
 * two instructions that switch banks and jump, X is $FF and Y is 0.
 */
const LOADER: readonly (readonly [at: number, bytes: readonly number[]])[] = [
  [0x000, [
    0xA5, 0xFA,               // F800 LDA $FA
    0x8D, 0xE1, 0xFF,         //      STA LOAD_NUMBERED
    0x4C, 0x20, 0xF8,         //      JMP begin
  ]],
  [0x00A, [
    0x8D, 0xE0, 0xFF,         // F80A STA LOAD_FIRST
    0x4C, 0x20, 0xF8,         //      JMP begin
  ]],
  [0x010, [
    0x78, 0xD8,               // F810 SEI, CLD          power on
    0xA2, 0x00, 0x8A,         //      LDX #0, TXA
    0x95, 0x00, 0xE8,         // F815 STA $00,X, INX    the TIA and the RAM
    0xD0, 0xFB,               //      BNE F815
    0x8D, 0xE2, 0xFF,         //      STA LOAD_NEXT
    0x4C, 0x20, 0xF8,         //      JMP begin
  ]],
  [0x020, [
    0xA2, 0xFF, 0x9A,         // F820 LDX #$FF, TXS     begin
    0xA9, 0x00,               //      LDA #0
    0xA2, 0x28,               //      LDX #$28
    0x95, 0x04, 0xCA,         // F827 STA $04,X, DEX    the TIA from NUSIZ0 on
    0x10, 0xFB,               //      BPL F827
    0xAD, 0xD7, 0xFF,         //      LDA FOUND
    0xF0, 0x2F,               //      BEQ missing (F860)
    0xA9, 0x00,               //      LDA #0
    0xA2, 0x1C,               //      LDX #$1C
    0x95, 0x81, 0xCA,         // F835 STA $81,X, DEX
    0x10, 0xFB,               //      BPL F835
    0xA2, 0x05,               //      LDX #5
    0xBD, 0xD0, 0xFF,         // F83C LDA START_JUMP,X
    0x95, 0xFA, 0xCA,         //      STA $FA,X, DEX
    0x10, 0xF8,               //      BPL F83C
    0xAE, 0xD6, 0xFF,         //      LDX CONTROL_COPY
    0x86, 0x80,               //      STX $80
    0xDD, 0x00, 0xF0,         //      CMP $F000,X       latch it
    0xAD, 0x84, 0x02,         //      LDA INTIM         something to begin a random number
    0xA2, 0xFF,               //      LDX #$FF
    0xA0, 0x00,               //      LDY #0
    0x4C, 0xFA, 0x00,         //      JMP $00FA
  ]],
  [0x060, [
    0xA9, 0x44, 0x85, 0x09,   // F860 LDA #$44, STA COLUBK    a red picture: no such load
    0xA9, 0x02,               // F864 LDA #2
    0x85, 0x02, 0x85, 0x00,   //      STA WSYNC, STA VSYNC
    0x85, 0x02, 0x85, 0x02,   //      STA WSYNC, STA WSYNC
    0x85, 0x02,               //      STA WSYNC
    0xA9, 0x00, 0x85, 0x00,   //      LDA #0, STA VSYNC
    0xA2, 0x81,               //      LDX #129
    0x85, 0x02, 0x85, 0x02,   // F876 STA WSYNC, STA WSYNC
    0xCA, 0xD0, 0xF9,         //      DEX, BNE F876
    0x4C, 0x64, 0xF8,         //      JMP F864
  ]],
  [START_JUMP, [0xAD, 0xF8, 0xFF, 0x4C, 0x00, 0x00]],     // LDA $FFF8, JMP start
  [0x7FC, [0x10, 0xF8, 0x10, 0xF8]],
];

export class Supercharger {
  readonly ram = new Uint8Array(SUPERCHARGER_RAM);
  readonly rom = new Uint8Array(BANK);
  private latch = 0;
  private control = 0;
  /** A byte is latched and will be written. */
  private pending = false;
  private changes = 0;
  private lastAddr = -1;
  /** The RAM and the loader know of a load. */
  private loaded = false;

  /** `load` is the last the tape has played, or -1; `remap` is told when the
   *  banks change. */
  constructor(private readonly image: Uint8Array, private load: number, private readonly remap: () => void) {
    for (const [at, bytes] of LOADER) this.rom.set(bytes, at);
  }

  get loads(): number { return this.image.length / LOAD_BYTES; }
  /** The banks in the halves of the window: 0 to 2 are RAM. */
  get lower(): number { return LOWER[(this.control >> 2) & 7]; }
  get upper(): number { return UPPER[(this.control >> 2) & 7]; }
  get canWrite(): boolean { return (this.control & CAN_WRITE) !== 0; }
  /** The load the tape has reached, or -1. */
  get tapeAt(): number { return this.load; }
  /** Which load is in, from 1, or 0 for none. */
  get loadIn(): number { return this.loaded ? this.load + 1 : 0; }

  /** Copy a load to RAM, and tell the loader about it. The rest of the RAM is
   *  left alone: a later part of a game may not bring all of it. */
  private bringIn(load: number): void {
    this.load = load;
    this.loaded = true;
    const from = load * LOAD_BYTES;
    const header = this.image.subarray(from + HEADER, from + LOAD_BYTES);
    for (let n = 0; n < Math.min(header[BLOCKS], MOST_BLOCKS); n++) {
      const place = header[BLOCK_PLACES + n], bank = place & 3;
      if (bank === ROM_BANK) continue;
      const at = from + n * BLOCK;
      this.ram.set(this.image.subarray(at, at + BLOCK), bank * BANK + ((place >> 2) & 7) * BLOCK);
    }
    this.rom[START_JUMP + 4] = header[START];
    this.rom[START_JUMP + 5] = header[START + 1];
    this.rom[CONTROL_COPY] = header[CONTROL];
    this.rom[FOUND] = 1;
  }

  /** Play the tape on from where it is, and round again from its start, to the
   *  next load with this number. More than one may have it. */
  private find(number: number): void {
    for (let n = 1; n <= this.loads; n++) {
      const load = (this.load + n) % this.loads;
      if (this.image[load * LOAD_BYTES + HEADER + NUMBER] === number) {
        this.bringIn(load);
        return;
      }
    }
    this.rom[FOUND] = 0;
  }

  /** A store the loader makes to its own ROM. */
  store(offset: number, value: number): void {
    if (this.upper !== ROM_BANK) return;
    if (offset === LOAD_FIRST) this.bringIn(0);
    else if (offset === LOAD_NEXT) this.find(this.image[HEADER + NUMBER]);
    else if (offset === LOAD_NUMBERED) this.find(value);
  }

  /** Any access on the console's bus, before it is answered: a read that writes
   *  a byte finds the new one, and *Suicide Mission* uses it. */
  access(addr: number): void {
    if (addr !== this.lastAddr) { this.changes++; this.lastAddr = addr; }
    const due = this.pending && this.changes >= WRITE_DELAY;
    if ((addr & 0x1000) !== 0) {
      const offset = addr & 0xFFF;
      if (offset === CONTROL_HOTSPOT) {
        this.pending = false;
        this.control = this.latch;
        this.remap();
        return;
      }
      if (due) {
        const bank = offset < BANK ? this.lower : this.upper;
        if (bank !== ROM_BANK) this.ram[bank * BANK + (offset & (BANK - 1))] = this.latch;
      } else if (offset < 0x100 && !this.pending) {
        this.latch = offset;
        this.changes = 0;
        this.pending = this.canWrite;
      }
    }
    if (due) this.pending = false;
  }

  saveState(w: StateWriter): void {
    w.raw(this.ram);
    w.u8(this.latch); w.u8(this.control);
    w.bool(this.pending); w.f64(this.changes); w.i32(this.lastAddr);
    w.u8(this.load + 1); w.bool(this.loaded); w.bool(this.rom[FOUND] !== 0);
  }

  loadState(r: StateReader): void {
    const ram = new Uint8Array(SUPERCHARGER_RAM);
    r.rawInto(ram);
    const latch = r.u8(), control = r.u8(), pending = r.bool(), changes = r.f64(), lastAddr = r.i32();
    const load = r.u8() - 1, loaded = r.bool(), found = r.bool();
    if (load >= this.loads) throw new Error('Snapshot is corrupt (cartridge)');
    if (load >= 0 && loaded) this.bringIn(load);
    this.load = load;
    this.loaded = loaded;
    this.rom[FOUND] = found ? 1 : 0;
    this.ram.set(ram);
    this.latch = latch; this.control = control;
    this.pending = pending; this.changes = changes; this.lastAddr = lastAddr;
  }
}
