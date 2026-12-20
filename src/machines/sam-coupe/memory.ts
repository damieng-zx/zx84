import type { IMachineMemory } from '@/machines/machine.ts';
import { crc32 } from '@/utils/crc32.ts';
import type { SamCoupeModel } from './models.ts';

const PAGE = 0x4000;

export class SamMemory implements IMachineMemory {
  readonly rom = [new Uint8Array(PAGE), new Uint8Array(PAGE)];
  readonly ram: Uint8Array[];
  readonly ramBankCount: number;
  readonly floating = new Uint8Array(PAGE).fill(0xff);
  private readonly slots: Uint8Array[] = [];
  readonly writable = new Uint8Array(4);
  // Negative IDs distinguish the sockets and unmapped space from internal RAM.
  readonly pages = new Int8Array(4);
  mgt30 = false;
  lmpr = 0;
  hmpr = 0;

  constructor(model: SamCoupeModel) {
    this.ramBankCount = model === 'sam-coupe-256' ? 16 : 32;
    this.ram = Array.from({ length: this.ramBankCount }, () => new Uint8Array(PAGE));
    this.reset();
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
    this.page(0, 0);
  }

  private map(slot: number, page: number): void {
    if (page >= this.ramBankCount) page = -3;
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
    // No external RAM fitted. ROM1 takes precedence over external D.
    this.map(2, high & 0x80 ? -3 : high & 31);
    this.map(3, low & 0x40 ? -2 : high & 0x80 ? -3 : (high + 1) & 31);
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

  getRamBank(n: number): Uint8Array { return this.ram[n]; }
}
