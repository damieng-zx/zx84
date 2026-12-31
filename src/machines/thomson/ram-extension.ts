/** The 64K RAM extension: four banks of 16K. Each machine selects them in its own
 *  way, and shows them where its map says. */

const BANK_SIZE = 0x4000;
export const EXTENSION_BANKS = 4;

export class RamExtension {
  /** Null while it is not fitted. */
  ram: Uint8Array | null = null;

  get fitted(): boolean { return this.ram !== null; }

  /** Fit it, blank, or take it out. */
  fit(on: boolean): void { this.ram = on ? new Uint8Array(BANK_SIZE * EXTENSION_BANKS) : null; }

  bank(n: number): Uint8Array | null { return this.ram && this.ram.subarray(n * BANK_SIZE, (n + 1) * BANK_SIZE); }

  read(bank: number, offset: number): number { return this.ram ? this.ram[bank * BANK_SIZE + offset] : 0xFF; }

  write(bank: number, offset: number, value: number): void {
    if (this.ram) this.ram[bank * BANK_SIZE + offset] = value;
  }
}
