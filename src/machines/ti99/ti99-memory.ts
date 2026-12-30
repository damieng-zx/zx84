/**
 * What is memory in the TI-99/4A's address space. The chips' ports are in
 * `ti99-bus.ts`, and the 16K the machine is sold with belongs to the video chip,
 * not to the CPU.
 *
 *   0000-1FFF  console ROM
 *   2000-3FFF  the 32K memory expansion's low 8K, when fitted
 *   4000-5FFF  the disk controller card, when it has switched itself in (`disk-card.ts`)
 *   6000-7FFF  the cartridge port (`cartridge.ts`)
 *   8000-83FF  the scratch pad, 256 bytes seen four times over
 *   A000-FFFF  the expansion's high 24K, when fitted
 *
 * Everything here answers the debugger, so it has no side effects. The CPU
 * takes whole words through `readWord` and `writeWord`.
 */

import type { IMachineMemory } from '@/machines/machine.ts';
import { Ti99Cartridge } from './cartridge.ts';
import { TI99_FIRMWARE_SIZE, TI99_ROM_SIZE } from './constants.ts';
import { patchConsoleGrom, patchConsoleRom } from './console-firmware.ts';
import type { Ti99DiskCard } from './disk-card.ts';
import { CARTRIDGE_GROM, Ti99Grom } from './grom.ts';

const RAM_MASK = 0xFF;
export const TI99_EXPANSION_SIZE = 0x8000;

export const isRom = (addr: number): boolean => addr < TI99_ROM_SIZE;
export const isPad = (addr: number): boolean => (addr & 0xFC00) === 0x8000;
export const isCard = (addr: number): boolean => (addr & 0xE000) === 0x4000;
export const isCartridge = (addr: number): boolean => (addr & 0xE000) === 0x6000;
export const isExpansion = (addr: number): boolean => addr >= 0xA000 || (addr & 0xE000) === 0x2000;
/** The low 8K comes first, then the high 24K. */
const expansionOffset = (addr: number): number => (addr < 0x4000 ? addr - 0x2000 : addr - 0x8000);

export class Ti99Memory implements IMachineMemory {
  readonly rom = new Uint8Array(TI99_ROM_SIZE);
  /** The scratch pad. */
  readonly pad = new Uint8Array(0x100);
  readonly grom = new Ti99Grom();
  readonly cartridge = new Ti99Cartridge();
  /** The 32K memory expansion, and whether it is fitted. */
  readonly expansion = new Uint8Array(TI99_EXPANSION_SIZE);
  expansionFitted = false;
  readonly ramBankCount = 1;

  constructor(private readonly disk: Ti99DiskCard) {}

  /** The console ROM and its GROMs, end to end. */
  loadFirmware(image: Uint8Array): void {
    this.rom.fill(0);
    this.rom.set(patchConsoleRom(image.subarray(0, TI99_ROM_SIZE)));
    this.grom.load(patchConsoleGrom(image.subarray(TI99_ROM_SIZE, TI99_FIRMWARE_SIZE)));
  }

  /** The cartridge in the port has changed: its GROMs go in with the console's. */
  connectCartridge(): void { this.grom.load(this.cartridge.grom, CARTRIDGE_GROM); }

  readByte(addr: number): number {
    const a = addr & 0xFFFF;
    if (isRom(a)) return this.rom[a];
    if (isPad(a)) return this.pad[a & RAM_MASK];
    if (isCartridge(a)) return this.cartridge.peekByte(a);
    if (isCard(a)) return this.disk.paged ? this.disk.peek(a) : 0;
    return this.expansionFitted && isExpansion(a) ? this.expansion[expansionOffset(a)] : 0;
  }

  peekByte(addr: number): number { return this.readByte(addr); }

  writeByte(addr: number, value: number): void {
    const a = addr & 0xFFFF;
    if (isPad(a)) this.pad[a & RAM_MASK] = value;
    else if (isCartridge(a)) this.cartridge.pokeByte(a, value);
    else if (this.expansionFitted && isExpansion(a)) this.expansion[expansionOffset(a)] = value;
  }

  readRomWord(addr: number): number { return (this.rom[addr] << 8) | this.rom[addr + 1]; }

  readPadWord(addr: number): number {
    const a = addr & RAM_MASK;
    return (this.pad[a] << 8) | this.pad[a + 1];
  }

  writePadWord(addr: number, value: number): void {
    const a = addr & RAM_MASK;
    this.pad[a] = value >> 8;
    this.pad[a + 1] = value;
  }

  readExpansionWord(addr: number): number {
    if (!this.expansionFitted) return 0;
    const a = expansionOffset(addr);
    return (this.expansion[a] << 8) | this.expansion[a + 1];
  }

  writeExpansionWord(addr: number, value: number): void {
    if (!this.expansionFitted) return;
    const a = expansionOffset(addr);
    this.expansion[a] = value >> 8;
    this.expansion[a + 1] = value;
  }

  readBlock(addr: number, len: number): Uint8Array {
    return Uint8Array.from({ length: len }, (_, i) => this.readByte(addr + i));
  }

  snapshot(): Uint8Array {
    const out = new Uint8Array(0x10000);
    out.set(this.rom, 0);
    for (let a = 0x4000; a < 0x8000; a++) out[a] = this.readByte(a);
    for (let a = 0x8000; a < 0x8400; a += 0x100) out.set(this.pad, a);
    if (this.expansionFitted) {
      out.set(this.expansion.subarray(0, 0x2000), 0x2000);
      out.set(this.expansion.subarray(0x2000), 0xA000);
    }
    return out;
  }

  getRamBank(_n: number): Uint8Array { return this.pad; }

  /** Power on. */
  reset(): void {
    this.pad.fill(0);
    this.expansion.fill(0);
    this.grom.reset();
    this.cartridge.reset();
  }
}
