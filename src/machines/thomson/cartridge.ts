/**
 * A Thomson "Memo7" or "Memo5" cartridge: ROM seen through a 16K window, in up
 * to four 16K banks. Each machine decodes the bank switch in its own way.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const WINDOW = 0x4000;
export const MAX_CARTRIDGE_SIZE = 4 * WINDOW;

export class ThomsonCartridge {
  /** Whole banks, 1, 2 or 4 of them, or null with the slot empty. */
  private rom: Uint8Array | null = null;
  private banks = 1;
  bank = 0;
  /** What the user calls it: '' for an empty slot and for the BASIC that is
   *  fitted by default. */
  name = '';

  get fitted(): boolean { return this.rom !== null; }
  get bankCount(): number { return this.rom ? this.banks : 0; }
  get image(): Uint8Array | null { return this.rom; }

  /** Fit an image; false for one of a size no cartridge has. */
  fit(data: Uint8Array, name: string): boolean {
    if (data.length === 0 || data.length > MAX_CARTRIDGE_SIZE) return false;
    let size = 1;
    while (size < data.length) size *= 2;
    const chip = new Uint8Array(size).fill(0xFF);
    chip.set(data);
    // A ROM smaller than the window repeats through it: its top address lines
    // go nowhere.
    const rom = new Uint8Array(Math.max(WINDOW, size));
    for (let at = 0; at < rom.length; at += size) rom.set(chip, at);
    this.rom = rom;
    this.banks = rom.length / WINDOW;
    this.bank = 0;
    this.name = name;
    return true;
  }

  remove(): void {
    this.rom = null;
    this.banks = 1;
    this.bank = 0;
    this.name = '';
  }

  /** The bank the low two address bits name. */
  select(addr: number): void { this.bank = addr & 3 & (this.banks - 1); }

  read(offset: number, bank = this.bank): number { return this.rom ? this.rom[bank * WINDOW + offset] : 0xFF; }

  saveState(w: StateWriter): void {
    w.bool(this.fitted);
    if (!this.rom) return;
    w.str(this.name);
    w.u8(this.bank);
    w.bytes(this.rom);
  }

  loadState(r: StateReader): void {
    this.remove();
    if (!r.bool()) return;
    const name = r.str(), bank = r.u8();
    if (!this.fit(r.bytes(MAX_CARTRIDGE_SIZE), name)) throw new Error('The snapshot has a damaged cartridge');
    this.select(bank);
  }
}
