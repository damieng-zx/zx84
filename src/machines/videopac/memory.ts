/**
 * Videopac memory: the 8048's separate spaces, laid end to end so that the
 * debugger and the memory tools can name a byte of any of them.
 *
 *   0000-03FF  the BIOS, inside the 8048
 *   0400-0FFF  the bank of the cartridge that P10 and P11 select; an empty slot
 *              reads $FF, on the bus's pull-ups
 *   1000-103F  the RAM inside the 8048: registers, stack and data
 *   2000-207F  the RAM chip (a 6810), which MOVX reaches at $00-$7F
 *
 * The CPU does not come through here: it takes program bytes from `program` and
 * the RAM chip from `external`. The video chip is not in the map either. It is
 * in the CPU's port space, as `Mcs48DebugService` presents MOVX.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { boardFor, LATCH_BANKS, latchImage, mapBank, type CartridgeBoard } from './cartridge.ts';
import { BIOS_SIZE } from './constants.ts';

export const INTERNAL_BASE = 0x1000;
export const EXTERNAL_BASE = 0x2000;

export class VideopacMemory implements IMachineMemory {
  /** The 4K the CPU sees: for each setting of P10 and P11, or of a cartridge's
   *  latch. */
  private readonly banks = Array.from({ length: LATCH_BANKS }, () => new Uint8Array(0x1000).fill(0xFF));
  /** The one selected. */
  program = this.banks[3];
  /** P10 and P11. */
  bank = 3;
  /** A latch in the cartridge. */
  latch = 0;
  /** The cartridge's image, or null for an empty slot. */
  cartridge: Uint8Array | null = null;
  cartridgeName = '';
  board: CartridgeBoard = 'plain';
  /** The cartridge's ROM where MOVX can read it, or null on most boards. */
  dataRom: Uint8Array | null = null;
  readonly external = new Uint8Array(0x80);

  /** `internal` is the CPU's own RAM. */
  constructor(readonly internal: Uint8Array) {}

  readonly ramBankCount = 2;
  /** Bank 0 is the RAM chip, bank 1 the RAM inside the CPU. */
  getRamBank(n: number): Uint8Array { return n === 1 ? this.internal : this.external; }

  private at(addr: number): { bytes: Uint8Array; offset: number } | null {
    if (addr < INTERNAL_BASE) return { bytes: this.program, offset: addr };
    for (const [base, bytes] of [[INTERNAL_BASE, this.internal], [EXTERNAL_BASE, this.external]] as const) {
      if (addr >= base && addr < base + bytes.length) return { bytes, offset: addr - base };
    }
    return null;
  }

  readByte(addr: number): number {
    const found = this.at(addr & 0xFFFF);
    return found ? found.bytes[found.offset] : 0xFF;
  }

  writeByte(addr: number, val: number): void {
    const found = this.at(addr & 0xFFFF);
    if (found && found.bytes !== this.program) found.bytes[found.offset] = val;
  }

  readBlock(addr: number, len: number): Uint8Array {
    return Uint8Array.from({ length: len }, (_, i) => this.readByte(addr + i));
  }

  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000).fill(0xFF);
    out.set(this.program, 0);
    out.set(this.internal, INTERNAL_BASE);
    out.set(this.external, EXTERNAL_BASE);
    return out;
  }

  selectBank(n: number): void {
    this.bank = n;
    this.program = this.banks[this.board !== 'latch' ? n : n & 1 ? LATCH_BANKS - 1 : this.latch];
  }

  /** A write past the end of the external RAM, which only a latch hears. */
  writeLatch(val: number): void {
    if (this.board !== 'latch') return;
    this.latch = val & (LATCH_BANKS - 1);
    this.selectBank(this.bank);
  }

  loadBios(data: Uint8Array): void {
    for (const program of this.banks) {
      program.fill(0xFF, 0, BIOS_SIZE);
      program.set(data.subarray(0, BIOS_SIZE), 0);
    }
  }

  /** Fit a cartridge, or empty the slot. */
  setCartridge(image: Uint8Array | null, name = '', board = image ? boardFor(image) : 'plain'): void {
    this.cartridge = image && image.slice();
    this.cartridgeName = image ? name : '';
    this.board = board;
    this.dataRom = null;
    if (this.cartridge && board === 'data') {
      this.dataRom = new Uint8Array(0x1000).fill(0xFF);
      this.dataRom.set(this.cartridge.subarray(0, 0x1000));
    }
    const mapped = image && board === 'latch' ? latchImage(image) : image;
    this.banks.forEach((program, n) => {
      if (mapped) mapBank(program, mapped, board === 'latch' ? n : n & 3, board);
      else program.fill(0xFF, BIOS_SIZE);
    });
    this.latch = 0;
    this.selectBank(this.bank);
  }

  /** RESET does not reach either RAM. */
  reset(): void {}

  /** The RAM chip, the bank and the cartridge. The BIOS is not in a snapshot,
   *  and the RAM inside the CPU goes with the CPU. */
  saveState(w: StateWriter): void {
    w.raw(this.external);
    w.u8(this.bank);
    w.u8(this.latch);
    w.str(this.cartridgeName);
    w.str(this.board);
    w.bool(this.cartridge !== null);
    if (this.cartridge) w.bytes(this.cartridge);
  }

  loadState(r: StateReader): void {
    r.rawInto(this.external);
    const bank = r.u8() & 3;
    const latch = r.u8() & (LATCH_BANKS - 1);
    const name = r.str();
    const board = r.str() as CartridgeBoard;
    this.setCartridge(r.bool() ? r.bytes(1 << 20) : null, name, board);
    this.latch = latch;
    this.selectBank(bank);
  }
}
