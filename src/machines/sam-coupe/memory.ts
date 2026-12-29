import type { IMachineMemory } from '@/machines/machine.ts';
import { crc32 } from '@/utils/crc32.ts';
import type { SamRamKb } from './models.ts';

const PAGE = 0x4000;
export const ONE_MEG_PAGES = 64;
export const EXTERNAL_SLOT = -4;

export class SamMemory implements IMachineMemory {
  readonly rom = [new Uint8Array(PAGE), new Uint8Array(PAGE)];
  readonly ram: Uint8Array[] = [];
  // Keep the ASIC and BASIC inspectors confined to internal pages. Host
  // bank numbers append the pack's pages after the installed internal RAM.
  private external: Uint8Array[] = [];
  readonly externalPages = new Uint8Array(2);
  // MasterDOS reserves selectors 0–31 for internal RAM. Fit the pack at
  // unit 1 ($40–$7F) so all 64 pages are usable. Old states used unit 0.
  externalUnit: 0 | 1 = 1;
  get expanded(): boolean { return this.external.length !== 0; }
  get ramBankCount(): number { return this.ram.length + this.external.length; }
  readonly floating = new Uint8Array(PAGE).fill(0xff);
  private readonly slots: Uint8Array[] = [];
  readonly writable = new Uint8Array(4);
  // Only internal RAM has non-negative IDs and incurs ASIC wait states.
  readonly pages = new Int8Array(4);
  mgt30 = false;
  lmpr = 0;
  hmpr = 0;

  constructor(ramKb: SamRamKb = 512) {
    this.setInternalRam(ramKb);
    this.reset();
  }

  get ramKb(): SamRamKb { return this.ram.length === 16 ? 256 : 512; }

  /** Fit this much internal RAM. The pages that stay keep their contents. */
  setInternalRam(ramKb: SamRamKb): void {
    const pages = ramKb / 16;
    if (pages === this.ram.length) return;
    while (this.ram.length < pages) this.ram.push(new Uint8Array(PAGE));
    this.ram.length = pages;
    this.page(this.lmpr, this.hmpr);
  }

  loadROM(data: Uint8Array): void {
    if (data.length !== 2 * PAGE) throw new Error('SAM Coupé requires one 32 KiB ROM');
    this.rom[0].set(data.subarray(0, PAGE));
    this.rom[1].set(data.subarray(PAGE));
    // Identified MGT 3.0 uppercase PLC build in the firmware specification.
    this.mgt30 = crc32(this.rom[0]) === 0xebd6bfbb && crc32(this.rom[1]) === 0xf031aed4;
  }

  reset(): void {
    // Front-panel reset changes the map but leaves DRAM intact.
    this.externalUnit = 1;
    this.externalPages.fill(0);
    this.page(0, 0);
  }

  setExpansion(on: boolean): void {
    if (on === this.expanded) return;
    this.external = on ? Array.from({ length: ONE_MEG_PAGES }, () => new Uint8Array(PAGE)) : [];
    this.externalUnit = 1;
    this.externalPages.fill(0);
    this.page(this.lmpr, this.hmpr);
  }

  selectExternal(index: number, value: number): void {
    if (!this.expanded) return;
    this.externalPages[index] = value;
    if (this.hmpr & 0x80) this.mapExternal(index);
  }

  private mapExternal(index: number): void {
    const selector = this.externalPages[index];
    const bank = (selector >> 6) === this.externalUnit ? this.external[selector & 63] : undefined;
    const slot = index + 2;
    this.pages[slot] = bank ? EXTERNAL_SLOT : -3;
    this.slots[slot] = bank ?? this.floating;
    this.writable[slot] = bank ? 1 : 0;
  }

  private map(slot: number, page: number): void {
    if (page >= this.ram.length) page = -3;
    this.pages[slot] = page;
    this.slots[slot] = page >= 0 ? this.ram[page] : this.rom[-1 - page] ?? this.floating;
    this.writable[slot] = page >= 0 ? 1 : 0;
  }

  page(low: number, high: number): void {
    this.lmpr = low;
    this.hmpr = high;
    this.map(0, low & 0x20 ? low & 31 : -1);
    if (low & 0x80) this.writable[0] = 0;
    this.map(1, (low + 1) & 31);
    // Provisional priority from the board spec, including an empty socket.
    if (high & 0x80) {
      this.mapExternal(0);
      this.mapExternal(1);
    } else {
      this.map(2, high & 31);
      this.map(3, low & 0x40 ? -2 : (high + 1) & 31);
    }
  }

  readByte(addr: number): number {
    return this.slots[(addr >>> 14) & 3][addr & 0x3fff];
  }

  writeByte(addr: number, val: number): void {
    const slot = (addr >>> 14) & 3;
    if (this.writable[slot]) this.slots[slot][addr & 0x3fff] = val;
  }

  readBlock(addr: number, len: number): Uint8Array {
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = this.readByte(addr + i);
    return bytes;
  }

  snapshot(): Uint8Array {
    const copy = new Uint8Array(4 * PAGE);
    for (let i = 0; i < 4; i++) copy.set(this.slots[i], i * PAGE);
    return copy;
  }

  getRamBank(n: number): Uint8Array {
    return n < this.ram.length ? this.ram[n] : this.external[n - this.ram.length];
  }
}
