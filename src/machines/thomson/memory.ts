/** What the two Thomson memory maps share: the two video planes behind one
 *  window, the ROM, the cartridge and the 64-byte page of device registers. */

import type { IMachineMemory } from '@/machines/machine.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { ThomsonCartridge } from './cartridge.ts';
import { EXTENSION_BANKS, RamExtension } from './ram-extension.ts';

export const PLANE_SIZE = 0x2000;
const BANK_SIZE = 0x4000;

/** The devices, by their offset in the machine's I/O page. */
export interface ThomsonIo {
  read(offset: number): number;
  /** The same with no side effects. */
  peek(offset: number): number;
  write(offset: number, value: number): void;
}

const NO_IO: ThomsonIo = { read: () => 0xFF, peek: () => 0xFF, write: () => {} };

export abstract class ThomsonMemory implements IMachineMemory {
  /** The machine's own: the colour plane, the pixel plane, then the rest. */
  readonly ram: Uint8Array;
  readonly colours: Uint8Array;
  readonly shapes: Uint8Array;
  readonly rom: Uint8Array;
  readonly cartridge = new ThomsonCartridge();
  readonly extension = new RamExtension();
  /** The disk controller's ROM, under the devices, while the drives are fitted. */
  diskRom: Uint8Array | null = null;
  /** Where that ROM starts in the address space. */
  abstract readonly diskRomBase: number;
  /** Where the system ROM starts in the address space. */
  readonly romBase: number;

  /** Where in `ram` the video window is: 0 for the colours, 2000 for the pixels. */
  protected videoOffset = 0;

  io: ThomsonIo = NO_IO;
  /** Called before a byte of video RAM changes. */
  beforeVideoWrite: () => void = () => {};

  protected constructor(ramSize: number, romSize: number) {
    this.ram = new Uint8Array(ramSize);
    this.colours = this.ram.subarray(0, PLANE_SIZE);
    this.shapes = this.ram.subarray(PLANE_SIZE, PLANE_SIZE * 2);
    this.rom = new Uint8Array(romSize).fill(0xFF);
    this.romBase = 0x10000 - romSize;
  }

  get pixelPlane(): boolean { return this.videoOffset !== 0; }
  set pixelPlane(on: boolean) { this.videoOffset = on ? PLANE_SIZE : 0; }

  abstract readByte(addr: number): number;
  abstract peekByte(addr: number): number;
  abstract writeByte(addr: number, value: number): void;

  readBlock(addr: number, len: number): Uint8Array {
    const out = new Uint8Array(len);
    for (let i = 0; i < len; i++) out[i] = this.peekByte((addr + i) & 0xFFFF);
    return out;
  }

  snapshot(): Uint8Array { return this.readBlock(0, 0x10000); }

  private get ownBankCount(): number { return this.ram.length / BANK_SIZE; }
  get ramBankCount(): number { return this.ownBankCount + (this.extension.fitted ? EXTENSION_BANKS : 0); }

  /** Bank 0 is the video RAM (colours, then pixels). The extension's come last. */
  getRamBank(n: number): Uint8Array {
    const bank = ((n % this.ramBankCount) + this.ramBankCount) % this.ramBankCount;
    return (bank >= this.ownBankCount ? this.extension.bank(bank - this.ownBankCount) : null)
      ?? this.ram.subarray(bank * BANK_SIZE, (bank + 1) * BANK_SIZE);
  }

  loadRom(data: Uint8Array): boolean {
    if (data.length !== this.rom.length) return false;
    this.rom.set(data);
    return true;
  }

  /** The reset line: a cartridge goes back to its first bank. */
  reset(): void { this.cartridge.select(0); }

  /** The power switch: RAM comes up blank. */
  powerOn(): void {
    this.ram.fill(0);
    this.extension.ram?.fill(0);
  }

  /** All the RAM there is, in bank order. */
  allRam(): Uint8Array {
    const { ram, extension } = this;
    const all = new Uint8Array(ram.length + (extension.ram?.length ?? 0));
    all.set(ram);
    if (extension.ram) all.set(extension.ram, ram.length);
    return all;
  }

  /** The extension is fitted, or not, before its contents are read back. */
  saveState(w: StateWriter): void { w.raw(this.allRam()); }

  loadState(r: StateReader): void {
    r.rawInto(this.ram);
    if (this.extension.ram) r.rawInto(this.extension.ram);
  }
}
