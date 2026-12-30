/**
 * BBC Micro Model A / B / B+ and Master 128 / Compact memory map.
 *
 *   0x0000-0x7FFF  32K RAM (Model A: 16K, the upper half a mirror of the lower
 *                  because the RAM array does not decode address line A14)
 *   0x8000-0xBFFF  sideways ROM selected by the ROMSEL latch (0xFE30-0xFE3F).
 *                  The Model A and B have four sockets, IC52, 88, 100 and 101,
 *                  and decode only the latch's low two bits, so each answers to
 *                  four ROM numbers: BASIC, in IC52, to 0, 4, 8 and 12. A
 *                  sideways-RAM board (`ramBanks`) decodes all four bits, and
 *                  the main board's sockets are then 12 to 15. RAM is writeable
 *   0xC000-0xFBFF  OS ROM
 *   0xFC00-0xFEFF  memory-mapped hardware (1 MHz bus + "sheila"); addresses the
 *                  machine's IO decoder does not claim fall through to OS ROM
 *   0xFF00-0xFFFF  OS ROM
 *
 * The B+ has another 32K of RAM (`aux`), switched by two bits that its PAL
 * (IC36) latches (Acorn's B and B+ Service Manual, October 1985, 5.4):
 *
 *   ROMSEL bit 7   the 12K paged RAM is at 0x8000-0xAFFF; the ROM selected
 *                  still shows its top 4K at 0xB000-0xBFFF
 *   0xFE34 bit 7   shadow mode: the screen is fetched from the 20K shadow RAM,
 *                  and VDU driver code (see `isVduCode`) sees that RAM at
 *                  0x3000-0x7FFF. All other code sees the main RAM there
 *
 * The Master 128 has the same 32K more, cut up differently, and two latches that
 * can be read back (Acorn's Master Series Service Manual, issue 1, 5.2):
 *
 *   ROMSEL bit 7   4K of RAM (ANDY) at 0x8000-0x8FFF, over the ROM selected
 *   ACCCON         0xFE34: bit 0 (D) the screen is fetched from the shadow RAM
 *                  (LYNNE); bit 1 (E) VDU driver code sees it at 0x3000-0x7FFF;
 *                  bit 2 (X) all code does; bit 3 (Y) 8K of RAM (HAZEL) is at
 *                  0xC000-0xDFFF, over the VDU drivers; bit 6 (TST) the ROM
 *                  shows through reads of the hardware window. Bits 4 (ITU), 5
 *                  (IFJ) and 7 (IRR) are the machine's
 *
 * E follows the code and not the address, so it needs the drivers in the map: it
 * does nothing while Y is set. The Master Compact's map is the same.
 *
 * `readByte` and `writeByte` follow every bit but the B+'s shadow mode and the
 * Master's E, which depend on what code is running. That is the machine's to
 * know, so it asks `shadowOn` and goes to `aux`.
 *
 * The machine installs `ioRead`/`ioWrite` hooks for the hardware window.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import {
  BBC_BASIC_SOCKET, BBC_BOARD_SOCKETS, BBC_COMPACT_FIRST_ROM, BBC_MASTER_FIRST_ROM, BBC_PLUS_BASIC_SOCKET, BBC_ROM_SIZE,
  type BbcBoard,
} from './models.ts';

const RAM_SIZE = 0x8000;
const ROM_SOCKETS = 16;
/** The B+'s paged RAM runs from 0x8000 up to here, and the Master's ANDY. */
const PAGED_RAM_END = 0xB000;
const ANDY_END = 0x9000;
/** The Master's HAZEL ends here; its first byte is at 0x1000 in `aux`. */
const HAZEL_END = 0xE000;
const HAZEL_TO_AUX = 0xC000 - 0x1000;

/** ACCCON's bits. */
export const ACCCON_D = 0x01;
export const ACCCON_E = 0x02;
export const ACCCON_X = 0x04;
export const ACCCON_Y = 0x08;
export const ACCCON_ITU = 0x10;
export const ACCCON_TST = 0x40;
export const ACCCON_IRR = 0x80;
/** Where the screen, and so the shadow RAM, starts. */
const SHADOW_START = 0x3000;

export class BbcMemory implements IMachineMemory {
  /** 0x0000-0x7FFF, split into two 16K banks for the debug memory pane. */
  readonly ram = new Uint8Array(RAM_SIZE);
  /** The sixteen 16K sideways ROMs by number. The Model B's own four sockets are
   *  12 to 15, the highest number each answers to. */
  readonly roms: Uint8Array[] = Array.from({ length: ROM_SOCKETS }, () => new Uint8Array(BBC_ROM_SIZE));
  /** 0xC000-0xFFFF OS ROM. */
  readonly osRom = new Uint8Array(BBC_ROM_SIZE);

  /** The ROM number in the map, from the ROMSEL latch (0xFE30-0xFE3F). Set it
   *  with `selectRom`, which knows how many sockets there are. */
  romsel = 0x0F;

  /** Bit n set: sideways socket n holds RAM (a sideways-RAM board) rather than
   *  a ROM, so writes to 0x8000-0xBFFF while it is selected land in it. */
  ramBanks = 0;

  /** Model A: the 16K of RAM answers at both 0x0000-0x3FFF and 0x4000-0x7FFF
   *  (the A14 line is not decoded), so every write goes to both halves of the
   *  array and reads, the video and the debugger all see the same bytes. */
  mirror16k = false;

  /** The B+ board: `aux` is fitted, and a ROM answers to both numbers of its
   *  32K socket. */
  readonly plus: boolean;
  /** The Master 128's board, or the Compact's. */
  readonly master: boolean;
  /** The first ROM number a Master's own ROM fills, after its OS. */
  readonly firstRom: number;
  /** The second 32K, as the 64K RAM chips of the B+ and the Master hold it above
   *  the main 32K: the paged RAM at 0x0000-0x2FFF (12K at 0x8000 to the B+'s
   *  CPU; the Master's 4K ANDY and then its 8K HAZEL), then the shadow RAM at the
   *  screen addresses it stands in for, 0x3000-0x7FFF. */
  readonly aux: Uint8Array;
  /** ROMSEL bit 7: the paged RAM (the Master's ANDY) is in the map. */
  pagedRamOn = false;
  /** Where that RAM stops. */
  private readonly pagedRamEnd: number;
  /** VDU driver code, and only that, sees the shadow RAM: the B+'s shadow mode
   *  (0xFE34 bit 7; set it with `setShadow`), or the Master's E. */
  shadowOn = false;
  /** The Master's ACCCON latch. Set it with `setAcccon`. */
  acccon = 0;
  /** Its X, Y and TST bits, as the CPU's accesses test them. */
  private lynneOn = false;
  private hazelOn = false;
  private ioReadsRom = false;
  /** The 32K the video circuits fetch from: `ram`, or `aux` for the shadow
   *  screen. */
  screen: Uint8Array = this.ram;
  /** Where the system ROM's BASIC is. */
  basicSocket: number;
  /** Bit n set: ROM number n was given an image of its own, not its pair's. */
  private ownRoms = 0;

  constructor(board: BbcBoard = 'b') {
    this.plus = board === 'plus';
    this.master = board === 'master' || board === 'compact';
    this.firstRom = board === 'compact' ? BBC_COMPACT_FIRST_ROM : BBC_MASTER_FIRST_ROM;
    this.basicSocket = this.plus ? BBC_PLUS_BASIC_SOCKET : BBC_BASIC_SOCKET;
    this.aux = new Uint8Array(board === 'b' ? 0 : RAM_SIZE);
    this.pagedRamEnd = this.master ? ANDY_END : PAGED_RAM_END;
  }

  /** Hardware window read hook; returns -1 for an address it does not claim. */
  ioRead: (addr: number) => number = () => -1;
  /** Hardware window write hook. */
  ioWrite: (addr: number, val: number) => void = () => {};

  /** Banks 2 and 3 are the two halves of `aux`. */
  get ramBankCount(): number { return this.aux.length > 0 ? 4 : this.mirror16k ? 1 : 2; }

  getRamBank(n: number): Uint8Array {
    const from = this.aux.length > 0 && (n & 2) !== 0 ? this.aux : this.ram;
    const bank = n & 1;
    return from.subarray(bank * 0x4000, (bank + 1) * 0x4000);
  }

  /** The Model A or B as Acorn made it: four sockets, and no board in them that
   *  decodes the rest of the latch. */
  get fourSockets(): boolean { return this.aux.length === 0 && this.ramBanks === 0; }

  /** Write the ROM number into the ROMSEL latch. */
  selectRom(n: number): void {
    this.romsel = this.fourSockets ? BBC_BOARD_SOCKETS | (n & 3) : n & 0x0F;
  }

  /** Swap BASIC into another of the Model B's sockets: 15 is where it was in
   *  states saved up to 0.14.0, whose programs look for it there. */
  seatBasic(socket: number): void {
    if (this.aux.length > 0 || socket < BBC_BOARD_SOCKETS || socket >= ROM_SOCKETS) return;
    const { roms, basicSocket } = this;
    [roms[socket], roms[basicSocket]] = [roms[basicSocket], roms[socket]];
    this.basicSocket = socket;
  }

  /** Write the B+'s shadow latch. */
  setShadow(on: boolean): void {
    this.shadowOn = on;
    this.screen = on ? this.aux : this.ram;
  }

  /** Write the Master's access control latch. */
  setAcccon(value: number): void {
    this.acccon = value & 0xFF;
    this.screen = (value & ACCCON_D) !== 0 ? this.aux : this.ram;
    this.lynneOn = (value & ACCCON_X) !== 0;
    this.hazelOn = (value & ACCCON_Y) !== 0;
    this.ioReadsRom = (value & ACCCON_TST) !== 0;
    this.shadowOn = (value & ACCCON_E) !== 0 && !this.lynneOn && !this.hazelOn;
  }

  /** ROMSEL as the Master's CPU reads it back. */
  get romselByte(): number { return (this.pagedRamOn ? 0x80 : 0) | this.romsel; }

  /** Whether an opcode fetched from `pc` is VDU driver code to the memory logic:
   *  any in 0xC000-0xDFFF and, on the B+, in the top 4K of the paged RAM (never
   *  the same addresses of a sideways ROM). With `shadowOn` such code, and no
   *  other, sees the shadow RAM. */
  isVduCode(pc: number): boolean {
    return (pc & 0xE000) === 0xC000 || (this.plus && this.pagedRamOn && (pc & 0xF000) === 0xA000);
  }

  /** Whether an access to `addr` by the instruction at `pc` goes to the shadow
   *  RAM (at the same address in `aux`). */
  seesShadow(addr: number, pc: number): boolean {
    return this.shadowOn && addr >= SHADOW_START && addr < RAM_SIZE && this.isVduCode(pc);
  }

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr < 0x8000) return this.lynneOn && addr >= SHADOW_START ? this.aux[addr] : this.ram[addr];
    if (addr < 0xC000) {
      if (this.pagedRamOn && addr < this.pagedRamEnd) return this.aux[addr - 0x8000];
      return this.roms[this.romsel & 0x0F][addr & 0x3FFF];
    }
    if (this.hazelOn && addr < HAZEL_END) return this.aux[addr - HAZEL_TO_AUX];
    if (addr >= 0xFC00 && addr < 0xFF00 && !this.ioReadsRom) {
      const v = this.ioRead(addr);
      if (v >= 0) return v & 0xFF;
    }
    return this.osRom[addr & 0x3FFF];
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    val &= 0xFF;
    if (addr < 0x8000) {
      if (this.lynneOn && addr >= SHADOW_START) { this.aux[addr] = val; return; }
      this.ram[addr] = val;
      if (this.mirror16k) this.ram[addr ^ 0x4000] = val;
      return;
    }
    if (addr < 0xC000) {
      if (this.pagedRamOn && addr < this.pagedRamEnd) { this.aux[addr - 0x8000] = val; return; }
      // Sideways ROM ignores writes; a socket fitted with RAM takes them.
      const bank = this.romsel & 0x0F;
      if ((this.ramBanks >> bank) & 1) this.roms[bank][addr & 0x3FFF] = val;
      return;
    }
    if (this.hazelOn && addr < HAZEL_END) { this.aux[addr - HAZEL_TO_AUX] = val; return; }
    if (addr >= 0xFC00 && addr < 0xFF00) { this.ioWrite(addr, val); return; }
    // 0xC000-0xFBFF / 0xFF00-0xFFFF: OS ROM, writes ignored.
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.readByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    out.set(this.ram, 0x0000);
    if (this.lynneOn) out.set(this.aux.subarray(SHADOW_START), SHADOW_START);
    out.set(this.roms[this.romsel & 0x0F], 0x8000);
    if (this.pagedRamOn) out.set(this.aux.subarray(0, this.pagedRamEnd - 0x8000), 0x8000);
    out.set(this.osRom, 0xC000);
    if (this.hazelOn) out.set(this.aux.subarray(0xC000 - HAZEL_TO_AUX, HAZEL_END - HAZEL_TO_AUX), 0xC000);
    return out;
  }

  /** Load the system ROM: the 16K OS followed by 16K of BASIC or, on a Master,
   *  by the rest of its one ROM: banks 9 to 15, or the Compact's 13 to 15. */
  loadRom(data: Uint8Array): void {
    if (data.length >= BBC_ROM_SIZE) this.osRom.set(data.subarray(0, BBC_ROM_SIZE));
    if (this.master) {
      for (let n = this.firstRom; n < ROM_SOCKETS; n++) {
        const at = (n - this.firstRom + 1) * BBC_ROM_SIZE;
        if (data.length >= at + BBC_ROM_SIZE) this.loadSidewaysRom(n, data.subarray(at, at + BBC_ROM_SIZE));
      }
      return;
    }
    if (data.length >= BBC_ROM_SIZE * 2) this.loadSidewaysRom(this.basicSocket, data.subarray(BBC_ROM_SIZE, BBC_ROM_SIZE * 2));
  }

  /** Install a sideways ROM into a socket. An 8K image (e.g. Acorn DFS 1.20)
   *  ignores the socket's A13, so it mirrors across both halves of the 16K
   *  window; a 16K image fills the socket directly.
   *
   *  A B+ socket takes a 32K chip and answers to two ROM numbers. A smaller chip
   *  is seen at both, so an image also goes to the other number of its pair
   *  unless that has one of its own (the other half of a 32K chip). */
  loadSidewaysRom(socket: number, data: Uint8Array): void {
    socket &= 0x0F;
    this.ownRoms |= 1 << socket;
    this.fillSocket(socket, data);
    const pair = socket ^ 1;
    if (this.plus && (((this.ownRoms | this.ramBanks) >> pair) & 1) === 0 && ((this.ramBanks >> socket) & 1) === 0) {
      this.fillSocket(pair, data);
    }
  }

  private fillSocket(socket: number, data: Uint8Array): void {
    const dst = this.roms[socket];
    dst.fill(0);
    if (data.length <= BBC_ROM_SIZE / 2) {
      dst.set(data, 0);
      dst.set(data, BBC_ROM_SIZE / 2);
    } else {
      dst.set(data.subarray(0, BBC_ROM_SIZE));
    }
  }

  /** Fit sideways RAM in the sockets named by `mask` (bit n = socket n). A
   *  socket that was ROM starts as blank RAM; one that already was RAM keeps
   *  its contents. A socket going back to ROM is cleared (empty). */
  setRamBanks(mask: number): void {
    mask &= 0xFFFF;
    for (let n = 0; n < ROM_SOCKETS; n++) {
      const was = (this.ramBanks >> n) & 1;
      const now = (mask >> n) & 1;
      if (was !== now) this.roms[n].fill(0);
    }
    this.ramBanks = mask;
  }

  reset(): void {
    // The RAM keeps its contents across BREAK, like the chips it is.
    this.romsel = 0x0F;
    this.pagedRamOn = false;
    if (this.master) this.setAcccon(0);
    else this.setShadow(false);
  }
}
