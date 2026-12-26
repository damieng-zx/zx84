/**
 * Plus/4 cartridges: ROM on the expansion port, in the two 16K windows the ROMs
 * share (`$8000-$BFFF` low and `$C000-$FFFF` high). The port has two selects for
 * each window, C1 and C2, and `$FDD0-$FDDF` picks one of them or the machine's own
 * ROMs.
 *
 * The files come two ways:
 *
 *  - A `.crt`: a header, then a CHIP packet for each ROM. Files say "PLUS4
 *    CARTRIDGE" since version 2.0 of the format, and "C64 CARTRIDGE" before it.
 *    The header's hardware type names the board:
 *
 *      0  plain ROMs: bank 0 is C1 and bank 1 is C2, low or high by load address
 *      1  the c264 "magic cart": 128K-2MB, bank chosen at `$FDFE`
 *      2  the Plus/4 multi cart: 2MB or 4MB, low and high halves, bank at `$FDA0`
 *      3  the JACINT 1MB: 64 banks at `$8000-$BFFF`, bank chosen at `$FE00`
 *      4  the Speedy freezer, which is not emulated
 *
 *    On the banked boards every chip is a 16K bank loaded at `$8000` (the
 *    multi cart's high-half chips load at `$C000`).
 *  - A raw image of up to 64K: C1 low, C1 high, C2 low and C2 high, which is how
 *    the Plus/4 cartridge files in the wild are usually shipped (`.bin`).
 *
 * The ROMs are 16K banks; a smaller image is padded with `$FF`, which is what
 * an empty bank reads as.
 */

import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

export type Plus4CartType = 'normal' | 'magic' | 'multi' | 'jacint';

/** The expansion port's view of a cartridge's ROMs. */
export interface Plus4CartSource {
  readLow(addr: number): number;
  readHigh(addr: number): number;
  /** The ROM on the C2 selects, in either window, or null where there is none. */
  readSecond(addr: number): number | null;
}

const BANK = 0x4000;

/** The register that picks the bank on each banked board. Each is one address,
 *  fully decoded, and holds the whole byte written to it. */
const BANK_REGISTER: Readonly<Record<Plus4CartType, number | null>> = {
  normal: null, magic: 0xFDFE, multi: 0xFDA0, jacint: 0xFE00,
};

/**
 * One cartridge's ROM and its bank register.
 *
 * On a banked board the register is a latch that drives the ROM's address lines
 * from A14 up, while the expansion port supplies A0-A13. A ROM has no use for
 * the bits above its top address line, so its banks repeat through the numbers
 * past its last one. The magic cart and the JACINT have one ROM on the port's
 * C1 LOW select ($8000). The multi cart's banks are 32K: a second ROM, on
 * C1 HIGH ($C000), takes the same bank number, and follows the first in `rom`.
 *
 * The magic cart's board is described at https://github.com/msolajic/c264-magic-cart.
 */
export class Plus4CartridgeMapper implements Plus4CartSource {
  private selected = 0;

  constructor(
    readonly type: Plus4CartType,
    /** The whole image for a banked board. For a plain one, the 32K on C2 (low and
     *  then high), or empty. */
    readonly rom: Uint8Array,
    /** The 16K in each window, or null where no ROM answers. A plain board's
     *  stay as they are given; a banked board's follow its register. */
    private low: Uint8Array | null,
    private high: Uint8Array | null,
  ) { this.select(0); }

  /** The byte in the bank register (power-on 0). */
  get bank(): number { return this.selected; }

  select(bank: number): void {
    this.selected = bank;
    if (this.type === 'normal') return;
    const chip = this.type === 'multi' ? this.rom.length / 2 : this.rom.length;
    const start = (bank * BANK) % chip;
    this.low = this.rom.subarray(start, start + BANK);
    this.high = this.type === 'multi' ? this.rom.subarray(chip + start, chip + start + BANK) : null;
  }

  reset(): void { this.select(0); }

  readLow(addr: number): number { return this.low ? this.low[addr & 0x3FFF] : 0xFF; }

  readHigh(addr: number): number { return this.high ? this.high[addr & 0x3FFF] : 0xFF; }

  readSecond(addr: number): number | null {
    return this.type === 'normal' && this.rom.length > 0 ? this.rom[addr & 0x7FFF] : null;
  }

  /** A write to the board's bank register, where it has one. */
  writeRegister(addr: number, value: number): boolean {
    if (addr !== BANK_REGISTER[this.type]) return false;
    this.select(value);
    return true;
  }
}

export interface Plus4Cartridge {
  readonly name: string;
  /** The bank the $8000 window shows (a plain cartridge's low bank). */
  readonly low: Uint8Array | null;
  /** The bank the $C000 window shows, where the board has one. */
  readonly high: Uint8Array | null;
  readonly mapper: Plus4CartridgeMapper;
}

/** Build a cartridge from its parts (the parser and the snapshot reader). */
export function makePlus4Cartridge(
  name: string, type: Plus4CartType, low: Uint8Array | null, high: Uint8Array | null,
  rom: Uint8Array, bank = 0,
): Plus4Cartridge {
  const mapper = new Plus4CartridgeMapper(type, rom, low, high);
  mapper.select(bank);
  return { name, low, high, mapper };
}

/** The extensions a Plus/4 cartridge comes in. */
export const PLUS4_CART_PATTERN = /\.(crt|bin)$/i;

/** A cartridge of plain ROMs, from the 64K of C1 low, C1 high, C2 low and C2 high. */
function plainCartridge(name: string, image: Uint8Array, hasSecond: boolean): Plus4Cartridge {
  return makePlus4Cartridge(name, 'normal', image.slice(0, BANK), image.slice(BANK, 2 * BANK),
    hasSecond ? image.slice(2 * BANK) : new Uint8Array(0));
}

/** The signatures a Plus/4 `.crt` starts with. */
const CRT_SIGNATURES = ['PLUS4 CARTRIDGE', 'C64 CARTRIDGE'];

function hasCrtSignature(data: Uint8Array): boolean {
  return CRT_SIGNATURES.some(s => String.fromCharCode(...data.subarray(0, s.length)) === s);
}

interface Chip { bank: number; addr: number; size: number; bytes: Uint8Array }

function parseCrt(data: Uint8Array, name: string): Plus4Cartridge | { error: string } {
  const be32 = (at: number) => ((data[at] << 24) | (data[at + 1] << 16) | (data[at + 2] << 8) | data[at + 3]) >>> 0;
  const be16 = (at: number) => (data[at] << 8) | data[at + 1];
  if (data.length < 0x40) return { error: 'the .crt file is cut short' };
  if (!hasCrtSignature(data)) return { error: 'not a Plus/4 .crt (no "PLUS4 CARTRIDGE" or "C64 CARTRIDGE" header)' };
  const headerLen = be32(0x10);
  const type = be16(0x16);
  const chips: Chip[] = [];
  let at = Math.max(0x40, headerLen);
  while (at + 0x10 <= data.length) {
    if (String.fromCharCode(...data.subarray(at, at + 4)) !== 'CHIP') return { error: 'a CHIP packet of the .crt is damaged' };
    const len = be32(at + 4);
    const size = be16(at + 0x0E);
    if (len < 0x10 || at + 0x10 + size > data.length) return { error: 'a CHIP packet of the .crt is cut short' };
    // The packet's fields: chip type at $08, bank at $0A, load address at $0C.
    chips.push({
      bank: be16(at + 0x0A), addr: be16(at + 0x0C), size,
      bytes: data.subarray(at + 0x10, at + 0x10 + size),
    });
    at += len;
  }
  if (chips.length === 0) return { error: 'the .crt has no ROM in it' };
  const base = name.replace(/\.[^.]+$/, '');

  switch (type) {
    case 0: {
      // Plain ROMs: bank 0 is on C1, bank 1 on C2.
      const image = new Uint8Array(4 * BANK).fill(0xFF);
      for (const chip of chips) {
        if (chip.bank > 1 || chip.addr < 0x8000 || chip.addr + chip.size > 0x10000) {
          return { error: `a CHIP of the .crt loads ${chip.size} bytes at $${chip.addr.toString(16).toUpperCase()} in bank ${chip.bank}` };
        }
        image.set(chip.bytes, chip.bank * 2 * BANK + chip.addr - 0x8000);
      }
      return plainCartridge(base, image, chips.some(c => c.bank === 1));
    }
    case 1: {
      // c264 magic cart: 8/16/32/64/128 banks of 16K at $8000.
      const banks = chips.length;
      if (![8, 16, 32, 64, 128].includes(banks)) return { error: `a magic cart is 8-128 banks, not ${banks}` };
      if (chips.some(c => c.addr !== 0x8000 || c.size !== BANK || c.bank >= banks)) return { error: `a CHIP of this magic cart must be 16K at $8000 in bank 0-${banks - 1}` };
      const rom = new Uint8Array(banks * BANK).fill(0xFF);
      for (const chip of chips) rom.set(chip.bytes, chip.bank * BANK);
      return makePlus4Cartridge(base, 'magic', rom.slice(0, BANK), null, rom);
    }
    case 2: {
      // The multi cart: 128 or 256 chips, the first half low and the second high.
      const total = chips.length;
      if (total !== 128 && total !== 256) return { error: `a multi cart is 128 or 256 banks, not ${total}` };
      const banks = total >> 1;
      const half = banks * BANK;
      const rom = new Uint8Array(half * 2).fill(0xFF);
      for (const chip of chips) {
        if (chip.size !== BANK || chip.bank >= banks || (chip.addr !== 0x8000 && chip.addr !== 0xC000)) {
          return { error: `a CHIP of this multi cart must be 16K at $8000 or $C000 in bank 0-${banks - 1}` };
        }
        rom.set(chip.bytes, (chip.addr === 0x8000 ? 0 : half) + chip.bank * BANK);
      }
      return makePlus4Cartridge(base, 'multi', rom.slice(0, BANK), rom.slice(half, half + BANK), rom);
    }
    case 3: {
      // The JACINT 1MB: 64 banks of 16K at $8000.
      if (chips.length !== 64) return { error: `a 1MB cartridge is 64 banks, not ${chips.length}` };
      if (chips.some(c => c.addr !== 0x8000 || c.size !== BANK || c.bank >= 64)) return { error: 'a 1MB cartridge CHIP must be 16K at $8000 in bank 0-63' };
      const rom = new Uint8Array(BANK * 64);
      for (const chip of chips) rom.set(chip.bytes, chip.bank * BANK);
      return makePlus4Cartridge(base, 'jacint', rom.slice(0, BANK), null, rom);
    }
    case 4:
      return { error: 'the Speedy freezer cartridge is not emulated yet (hardware type 4)' };
    default:
      return { error: `.crt hardware type ${type} is not a Plus/4 cartridge` };
  }
}

/**
 * Read a cartridge file. Returns the cartridge, or why the file is not one.
 */
export function parsePlus4Cartridge(data: Uint8Array, name: string): { cart: Plus4Cartridge } | { error: string } {
  const base = name.replace(/^.*[\\/]/, '');
  if (/\.crt$/i.test(base) || hasCrtSignature(data)) {
    const cart = parseCrt(data, base);
    return 'error' in cart ? cart : { cart };
  }
  // A raw image: C1 low, C1 high, C2 low and C2 high, as far as it goes.
  if (data.length === 0 || data.length > 4 * BANK) {
    return { error: `a cartridge ROM is at most 64K, not ${data.length} bytes` };
  }
  const image = new Uint8Array(4 * BANK).fill(0xFF);
  image.set(data);
  return { cart: plainCartridge(base.replace(/\.[^.]+$/, ''), image, data.length > 2 * BANK) };
}

/** Whether a `.bin` is a cartridge rather than something else: any ROM image of
 *  the right size that does not look like a program with a load address. */
export function isCartridgeBinary(data: Uint8Array): boolean {
  if (data.length !== 0x4000 && data.length !== 0x8000) return false;
  // A `.prg` starts with a load address in $0000-$FFFF; a ROM does not begin
  // with a plausible pair both ways round, so leave that to the media service.
  return true;
}

export function saveCartridge(w: StateWriter, cart: Plus4Cartridge | null): void {
  w.bool(cart !== null);
  if (!cart) return;
  w.str(cart.name);
  w.str(cart.mapper.type);
  w.u8(cart.mapper.bank);
  w.raw(cart.mapper.rom);
  w.bool(cart.low !== null);
  if (cart.low) w.raw(cart.low);
  w.bool(cart.high !== null);
  if (cart.high) w.raw(cart.high);
}

/** Read what `saveCartridge` wrote, from a reader that holds nothing after it. */
export function loadCartridge(r: StateReader): Plus4Cartridge | null {
  if (!r.bool()) return null;
  const name = r.str();
  const type = r.str() as Plus4CartType;
  const bank = r.u8();
  // The image's length is not written. It is what is left once the windows, each
  // with its flag, are taken off: two of them, or one where there is no high ROM.
  const windows = type === 'magic' || type === 'jacint' ? 1 : 2;
  const rom = new Uint8Array(Math.max(0, r.remaining - 2 - windows * BANK));
  r.rawInto(rom);
  let low: Uint8Array | null = null;
  let high: Uint8Array | null = null;
  if (r.bool()) { low = new Uint8Array(0x4000); r.rawInto(low); }
  if (r.bool()) { high = new Uint8Array(0x4000); r.rawInto(high); }
  return makePlus4Cartridge(name, type, low, high, rom, bank);
}
