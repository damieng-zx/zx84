/**
 * BBC Micro Model A / B / B+ memory map.
 *
 *   0x0000-0x7FFF  32K RAM (Model A: 16K, the upper half a mirror of the lower
 *                  because the RAM array does not decode address line A14)
 *   0x8000-0xBFFF  sideways ROM selected by the ROMSEL latch (0xFE30-0xFE3F);
 *                  ROM 15 is BASIC on a standard machine. A socket fitted with
 *                  RAM (a sideways-RAM board, `ramBanks`) is also writeable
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
 * `readByte` and `writeByte` see the main RAM at 0x3000-0x7FFF; which code is
 * running is the machine's to know, so it asks `shadowOn` and goes to `aux`.
 *
 * The machine installs `ioRead`/`ioWrite` hooks for the hardware window.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import { BBC_ROM_SIZE } from './models.ts';

const RAM_SIZE = 0x8000;
const ROM_SOCKETS = 16;
/** The B+'s paged RAM runs from 0x8000 up to here. */
const PAGED_RAM_END = 0xB000;
/** Where the screen, and so the shadow RAM, starts. */
const SHADOW_START = 0x3000;

export class BbcMemory implements IMachineMemory {
  /** 0x0000-0x7FFF, split into two 16K banks for the debug memory pane. */
  readonly ram = new Uint8Array(RAM_SIZE);
  /** Sixteen 16K sideways-ROM sockets. */
  readonly roms: Uint8Array[] = Array.from({ length: ROM_SOCKETS }, () => new Uint8Array(BBC_ROM_SIZE));
  /** 0xC000-0xFFFF OS ROM. */
  readonly osRom = new Uint8Array(BBC_ROM_SIZE);

  /** ROMSEL latch (0xFE30-0xFE3F). The Model B latches only the low nibble,
   *  the ROM number. Defaults to BASIC in socket 15. */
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
  /** The B+'s second 32K, as its 64K RAM chips hold it above the main 32K: the
   *  paged RAM (seen by the CPU at 0x8000-0xAFFF) at 0x0000-0x2FFF, then the
   *  shadow RAM at the screen addresses it stands in for, 0x3000-0x7FFF. */
  readonly aux: Uint8Array;
  /** ROMSEL bit 7: the paged RAM is in the map. */
  pagedRamOn = false;
  /** 0xFE34 bit 7 (VDUSEL): shadow mode. Set it with `setShadow`. */
  shadowOn = false;
  /** The 32K the video circuits fetch from: `ram`, or `aux` in shadow mode. */
  screen: Uint8Array = this.ram;
  /** Bit n set: ROM number n was given an image of its own, not its pair's. */
  private ownRoms = 0;

  constructor(plus = false) {
    this.plus = plus;
    this.aux = new Uint8Array(plus ? RAM_SIZE : 0);
  }

  /** Hardware window read hook; returns -1 for an address it does not claim. */
  ioRead: (addr: number) => number = () => -1;
  /** Hardware window write hook. */
  ioWrite: (addr: number, val: number) => void = () => {};

  /** The B+'s banks 2 and 3 are the two halves of `aux`. */
  get ramBankCount(): number { return this.plus ? 4 : this.mirror16k ? 1 : 2; }

  getRamBank(n: number): Uint8Array {
    const from = this.plus && (n & 2) !== 0 ? this.aux : this.ram;
    const bank = n & 1;
    return from.subarray(bank * 0x4000, (bank + 1) * 0x4000);
  }

  /** Write the shadow latch. */
  setShadow(on: boolean): void {
    this.shadowOn = on;
    this.screen = on ? this.aux : this.ram;
  }

  /** Whether an opcode fetched from `pc` is VDU driver code to the B+'s PAL: any
   *  in 0xC000-0xDFFF, or in the top 4K of the paged RAM (never the same
   *  addresses of a sideways ROM). In shadow mode such code, and no other, sees
   *  the shadow RAM. */
  isVduCode(pc: number): boolean {
    return (pc & 0xE000) === 0xC000 || (this.pagedRamOn && (pc & 0xF000) === 0xA000);
  }

  /** Whether an access to `addr` by the instruction at `pc` goes to the shadow
   *  RAM (at the same address in `aux`). */
  seesShadow(addr: number, pc: number): boolean {
    return this.shadowOn && addr >= SHADOW_START && addr < RAM_SIZE && this.isVduCode(pc);
  }

  readByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr < 0x8000) return this.ram[addr];
    if (addr < 0xC000) {
      if (this.pagedRamOn && addr < PAGED_RAM_END) return this.aux[addr - 0x8000];
      return this.roms[this.romsel & 0x0F][addr & 0x3FFF];
    }
    if (addr >= 0xFC00 && addr < 0xFF00) {
      const v = this.ioRead(addr);
      if (v >= 0) return v & 0xFF;
    }
    return this.osRom[addr & 0x3FFF];
  }

  writeByte(addr: number, val: number): void {
    addr &= 0xFFFF;
    val &= 0xFF;
    if (addr < 0x8000) {
      this.ram[addr] = val;
      if (this.mirror16k) this.ram[addr ^ 0x4000] = val;
      return;
    }
    if (addr < 0xC000) {
      if (this.pagedRamOn && addr < PAGED_RAM_END) { this.aux[addr - 0x8000] = val; return; }
      // Sideways ROM ignores writes; a socket fitted with RAM takes them.
      const bank = this.romsel & 0x0F;
      if ((this.ramBanks >> bank) & 1) this.roms[bank][addr & 0x3FFF] = val;
      return;
    }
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
    out.set(this.roms[this.romsel & 0x0F], 0x8000);
    if (this.pagedRamOn) out.set(this.aux.subarray(0, PAGED_RAM_END - 0x8000), 0x8000);
    out.set(this.osRom, 0xC000);
    return out;
  }

  /** Load a concatenated system ROM: 16K OS followed by 16K BASIC. */
  loadRom(data: Uint8Array): void {
    if (data.length >= BBC_ROM_SIZE) this.osRom.set(data.subarray(0, BBC_ROM_SIZE));
    if (data.length >= BBC_ROM_SIZE * 2) this.loadSidewaysRom(0x0F, data.subarray(BBC_ROM_SIZE, BBC_ROM_SIZE * 2));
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
    this.setShadow(false);
  }
}
