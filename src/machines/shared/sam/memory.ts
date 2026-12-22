/** Common cartridge window, PIA pins and side-effect-free views for
 * MC6883 boards. Each board owns its RAM and CPU address decode. */
import type { IMachineMemory } from '@/machines/machine.ts';
import type { Mc6883 } from '@/cores/mc6883.ts';

const BANK_SIZE = 0x4000;
/** The cartridge select covers $C000-$FEFF of a 16K window. */
export const CART_WINDOW = 0x4000;

export abstract class SamMemory implements IMachineMemory {
  abstract readonly ram: Uint8Array;
  abstract readByte(addr: number): number;
  abstract writeByte(addr: number, value: number): void;
  abstract loadRom(data: Uint8Array): boolean;

  /** The cartridge's 16K window at $C000 (the top 256 bytes are the I/O
   *  page and never reach it); $FF with no cartridge in. */
  readonly cartRom = new Uint8Array(CART_WINDOW).fill(0xFF);

  /** PIA access hooks, wired by the machine. `pia*Peek` has no side effects. */
  pia0Read: (reg: number) => number = () => 0xFF;
  pia0Write: (reg: number, value: number) => void = () => {};
  pia0Peek: (reg: number) => number = () => 0xFF;
  pia1Read: (reg: number) => number = () => 0xFF;
  pia1Write: (reg: number, value: number) => void = () => {};
  pia1Peek: (reg: number) => number = () => 0xFF;
  /** The cartridge port's I/O select (SCS, $FF40-$FF5F): unconnected by default. */
  scsRead: (addr: number) => number = () => 0xFF;
  scsWrite: (addr: number, value: number) => void = () => {};
  scsPeek: (addr: number) => number = () => 0xFF;

  constructor(protected readonly sam: Mc6883) {}

  peekByte(addr: number): number {
    addr &= 0xFFFF;
    if (addr >= 0xFF00 && addr < 0xFF20) return this.pia0Peek(addr & 3) & 0xFF;
    if (addr >= 0xFF20 && addr < 0xFF40) return this.pia1Peek(addr & 3) & 0xFF;
    if (addr >= 0xFF40 && addr < 0xFF60) return this.scsPeek(addr) & 0xFF;
    return this.readByte(addr);
  }

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    for (let a = 0; a < 0x10000; a++) out[a] = this.peekByte(a);
    return out;
  }

  get ramBankCount(): number { return this.ram.length / BANK_SIZE; }

  getRamBank(n: number): Uint8Array {
    const bank = ((n % this.ramBankCount) + this.ramBankCount) % this.ramBankCount;
    return this.ram.subarray(bank * BANK_SIZE, (bank + 1) * BANK_SIZE);
  }

  reset(): void {}

  /**
   * Plug a cartridge ROM into the $C000 window. A ROM smaller than the
   * window whose size is a power of two repeats through it, as its chip's
   * unused address lines leave it; any other size reads $FF past its end.
   * Returns false for an empty image or one over 16K.
   */
  insertCartridge(data: Uint8Array): boolean {
    if (data.length === 0 || data.length > CART_WINDOW) return false;
    const pow2 = (data.length & (data.length - 1)) === 0;
    for (let i = 0; i < CART_WINDOW; i++) {
      this.cartRom[i] = pow2 ? data[i & (data.length - 1)] : i < data.length ? data[i] : 0xFF;
    }
    return true;
  }

  ejectCartridge(): void { this.cartRom.fill(0xFF); }
}
