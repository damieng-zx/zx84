/**
 * MsxMemory — primary-slot paging (Toshiba HX-10).
 *
 * Expectations are derived from the MSX slot model, not from the implementation:
 * PPI port A holds a 2-bit slot selector per 16KB page ([1:0]=page0 … [7:6]=
 * page3). On the HX-10 (MAME msx1.cpp / openMSX Toshiba_HX-10.xml), slot 0 =
 * 32KB ROM (pages 0–1, read-only; pages 2–3 empty), slot 2 = 64KB RAM, slot 1 =
 * the cartridge (empty on a bare machine), slot 3 = the rear expansion
 * connector (unmodelled — reads 0xFF like an empty slot).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MsxMemory } from '@/machines/msx/msx-memory.ts';

/** A 32KB ROM with a distinct marker at the start of each 16KB page. */
function makeRom(): Uint8Array {
  const rom = new Uint8Array(0x8000);
  rom[0x0000] = 0x42;           // page 0 marker
  rom[0x3FFF] = 0x24;           // page 0 last byte
  rom[0x4000] = 0x99;           // page 1 marker
  rom[0x7FFF] = 0x11;           // page 1 last byte
  return rom;
}

describe('MsxMemory slot paging', () => {
  let mem: MsxMemory;
  beforeEach(() => {
    mem = new MsxMemory();
    mem.loadROM(makeRom());
    mem.reset();               // primarySlot = 0: all pages → slot 0
  });

  it('maps ROM into pages 0–1 and leaves pages 2–3 empty at reset (slot 0)', () => {
    expect(mem.getPrimarySlot()).toBe(0x00);
    expect(mem.readByte(0x0000)).toBe(0x42);
    expect(mem.readByte(0x3FFF)).toBe(0x24);
    expect(mem.readByte(0x4000)).toBe(0x99);
    expect(mem.readByte(0x7FFF)).toBe(0x11);
    // Slot 0 pages 2–3 are unpopulated → 0xFF.
    expect(mem.readByte(0x8000)).toBe(0xFF);
    expect(mem.readByte(0xFFFF)).toBe(0xFF);
  });

  it('drops writes to a ROM page (slot 0)', () => {
    mem.writeByte(0x0000, 0x7E);
    expect(mem.readByte(0x0000)).toBe(0x42);   // unchanged
  });

  it('pages RAM (slot 2) into pages 2–3 when port A = 0xA0', () => {
    // 0xA0 = 10_10_00_00: page3=slot2, page2=slot2, page1=slot0, page0=slot0.
    mem.setPrimarySlots(0xA0);
    expect(mem.readByte(0x0000)).toBe(0x42);    // page 0 still ROM
    expect(mem.readByte(0x4000)).toBe(0x99);    // page 1 still ROM
    mem.writeByte(0x8000, 0x5A);                // page 2 now RAM
    mem.writeByte(0xC000, 0xA5);                // page 3 now RAM
    expect(mem.readByte(0x8000)).toBe(0x5A);
    expect(mem.readByte(0xC000)).toBe(0xA5);
  });

  it('pages RAM into every page when port A = 0xAA, with flat RAM addressing', () => {
    mem.setPrimarySlots(0xAA);                  // all pages → slot 2 (RAM)
    mem.writeByte(0x0000, 0x01);
    mem.writeByte(0xC000, 0x02);
    expect(mem.readByte(0x0000)).toBe(0x01);
    expect(mem.readByte(0xC000)).toBe(0x02);
    // Slot-2 RAM is flat: CPU address == physical RAM offset.
    expect(mem.getRamBank(0)[0x0000]).toBe(0x01);
    expect(mem.getRamBank(3)[0x0000]).toBe(0x02);
  });

  it('reads 0xFF from the rear expansion connector (slot 3, unmodelled)', () => {
    // page0 = slot 3 (bits [1:0] = 11).
    mem.setPrimarySlots(0x03);
    expect(mem.readByte(0x0000)).toBe(0xFF);
    mem.writeByte(0x0000, 0x33);               // dropped (nothing there)
    expect(mem.readByte(0x0000)).toBe(0xFF);
  });

  it('reads 0xFF from an empty cartridge slot (slot 1)', () => {
    // page0 = slot 1 (bits [1:0] = 01).
    mem.setPrimarySlots(0x01);
    expect(mem.readByte(0x0000)).toBe(0xFF);
    mem.writeByte(0x0000, 0x33);               // dropped (nothing there)
    expect(mem.readByte(0x0000)).toBe(0xFF);
  });

  it('snapshot reflects the current paged view', () => {
    const snap = mem.snapshot();
    expect(snap[0x0000]).toBe(0x42);           // ROM
    expect(snap[0x4000]).toBe(0x99);           // ROM
    expect(snap[0x8000]).toBe(0xFF);           // empty slot-0 page
    expect(snap[0xFFFF]).toBe(0xFF);
  });

  it('maps a 16KB cartridge into slot 1 at page 1 (0x4000)', () => {
    const cart = new Uint8Array(0x4000);
    cart[0x0000] = 0x41; cart[0x0001] = 0x42;   // "AB" header
    cart[0x3FFF] = 0x7E;
    mem.insertCartridge(cart);
    expect(mem.hasCartridge).toBe(true);
    // Select slot 1 for page 1 (bits [3:2] = 01 → 0x04).
    mem.setPrimarySlots(0x04);
    expect(mem.readByte(0x4000)).toBe(0x41);     // 'A' at 0x4000
    expect(mem.readByte(0x4001)).toBe(0x42);     // 'B'
    expect(mem.readByte(0x7FFF)).toBe(0x7E);
    mem.writeByte(0x4000, 0x00);                 // cart is read-only
    expect(mem.readByte(0x4000)).toBe(0x41);
    // Slot 1 page 0 (not covered by a 16KB cart) reads 0xFF.
    mem.setPrimarySlots(0x01);
    expect(mem.readByte(0x0000)).toBe(0xFF);
  });

  it('maps a 32KB cartridge across pages 1–2 (0x4000–0xBFFF)', () => {
    const cart = new Uint8Array(0x8000);
    cart[0x0000] = 0x11;   // → 0x4000
    cart[0x4000] = 0x22;   // → 0x8000
    mem.insertCartridge(cart);
    mem.setPrimarySlots(0x14);   // page1=slot1 (01<<2), page2=slot1 (01<<4)
    expect(mem.readByte(0x4000)).toBe(0x11);
    expect(mem.readByte(0x8000)).toBe(0x22);
  });

  it('maps a header-less 48KB image across pages 1–3 (0x4000–0xFFFF)', () => {
    const cart = new Uint8Array(0xC000);
    cart[0x0000] = 0xA1;   // → 0x4000
    cart[0x4000] = 0xB2;   // → 0x8000
    cart[0x8000] = 0xC3;   // → 0xC000
    mem.insertCartridge(cart);
    mem.setPrimarySlots(0x54);   // pages 1–3 → slot 1 (01<<2 | 01<<4 | 01<<6)
    expect(mem.readByte(0x4000)).toBe(0xA1);
    expect(mem.readByte(0x8000)).toBe(0xB2);
    expect(mem.readByte(0xC000)).toBe(0xC3);
    // Slot 1 covers no page 0 view: selecting it there reads open bus.
    mem.setPrimarySlots(0x01);   // page 0 → slot 1
    expect(mem.readByte(0x0000)).toBe(0xFF);
  });

  it('lays a 48KB image with its AB header at offset 0x4000 at 0x0000–0xBFFF', () => {
    const cart = new Uint8Array(0xC000);
    cart[0x0000] = 0xA1;                         // → 0x0000
    cart[0x4000] = 0x41; cart[0x4001] = 0x42;    // "AB" at file offset 0x4000
    cart[0x4002] = 0x10; cart[0x4003] = 0x40;    // INIT = 0x4010
    cart[0x8000] = 0xC3;                         // → 0x8000
    mem.insertCartridge(cart);
    mem.setPrimarySlots(0x55);                   // every page → slot 1
    expect(mem.readByte(0x0000)).toBe(0xA1);
    expect(mem.readByte(0x4000)).toBe(0x41);
    expect(mem.readByte(0x8000)).toBe(0xC3);
    expect(mem.readByte(0xC000)).toBe(0xFF);     // nothing above 0xBFFF
  });

  it('places a BASIC cartridge (INIT 0, TEXT 0x8010) at 0x8000', () => {
    const cart = new Uint8Array(0x4000);
    cart[0x0000] = 0x41; cart[0x0001] = 0x42;    // "AB"
    cart[0x0008] = 0x10; cart[0x0009] = 0x80;    // TEXT = 0x8010
    mem.insertCartridge(cart);
    mem.setPrimarySlots(0x14);                   // pages 1–2 → slot 1
    expect(mem.readByte(0x4000)).toBe(0xFF);     // not at 0x4000
    expect(mem.readByte(0x8000)).toBe(0x41);
  });

  it('places a 16KB cartridge with INIT in page 1 at 0x4000', () => {
    const cart = new Uint8Array(0x4000);
    cart[0x0000] = 0x41; cart[0x0001] = 0x42;
    cart[0x0002] = 0x10; cart[0x0003] = 0x40;    // INIT = 0x4010
    mem.insertCartridge(cart);
    mem.setPrimarySlots(0x14);
    expect(mem.readByte(0x4000)).toBe(0x41);
    expect(mem.readByte(0x8000)).toBe(0xFF);
  });

  it('mirrors an 8KB cartridge across its 16KB page', () => {
    const cart = new Uint8Array(0x2000);
    cart[0x0000] = 0x41; cart[0x0001] = 0x42;
    cart[0x0002] = 0x10; cart[0x0003] = 0x40;
    cart[0x1FFF] = 0x5E;
    mem.insertCartridge(cart);
    mem.setPrimarySlots(0x04);
    expect(mem.readByte(0x6000)).toBe(0x41);
    expect(mem.readByte(0x7FFF)).toBe(0x5E);
  });

  /** A `kb` KB image with a header at offset `at`; every 8KB block ends in its number. */
  function headed(kb: number, at: number, init: number, text = 0): Uint8Array {
    const rom = new Uint8Array(kb * 1024);
    for (let b = 0; b < kb / 8; b++) rom[b * 0x2000 + 0x1FFF] = 0x10 + b;
    rom.set([0x41, 0x42, init & 0xFF, init >> 8, 0, 0, 0, 0, text & 0xFF, text >> 8], at);
    return rom;
  }
  /** The 8KB block at each of the eight 8KB segments of slot 1 (-1 = nothing). */
  function layout(rom: Uint8Array): number[] {
    mem.insertCartridge(rom);
    mem.setPrimarySlots(0x55);
    return Array.from({ length: 8 }, (_, s) => {
      const v = mem.readByte(s * 0x2000 + 0x1FFF);
      return v === 0xFF ? -1 : v - 0x10;
    });
  }

  it('places 8KB and 16KB cartridges with INIT in page 2 at 0x8000', () => {
    expect(layout(headed(8, 0, 0x8010))).toEqual([-1, -1, -1, -1, 0, 0, -1, -1]);
    expect(layout(headed(16, 0, 0x8010))).toEqual([-1, -1, -1, -1, 0, 1, -1, -1]);
  });

  it('places a 32KB cartridge at 0x4000 even when INIT is in page 2', () => {
    expect(layout(headed(32, 0, 0x8010))).toEqual([-1, -1, 0, 1, 2, 3, -1, -1]);
  });

  it('places a 32KB cartridge whose only header is for page 2 at 0x4000', () => {
    // The BIOS looks at 4000h and 8000h: offset 0x4000 has to land on 8000h.
    expect(layout(headed(32, 0x4000, 0x8010))).toEqual([-1, -1, 0, 1, 2, 3, -1, -1]);
    expect(layout(headed(32, 0x4000, 0, 0x8010))).toEqual([-1, -1, 0, 1, 2, 3, -1, -1]);
  });

  it('places a 32KB cartridge whose only header is for page 1 at 0x0000', () => {
    expect(layout(headed(32, 0x4000, 0x4010))).toEqual([0, 1, 2, 3, -1, -1, -1, -1]);
  });

  it('repeats a small cartridge with INIT in page 0 so that 0x4000 has the header', () => {
    expect(layout(headed(8, 0, 0x0010))).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    expect(layout(headed(16, 0, 0x0010))).toEqual([0, 1, 0, 1, 0, 1, 0, 1]);
  });

  it('places a 32KB cartridge with INIT in page 0 at 0x0000', () => {
    expect(layout(headed(32, 0, 0x0010))).toEqual([0, 1, 2, 3, -1, -1, -1, -1]);
  });

  it('keeps the cartridge across a reset (so the BIOS slot scan can boot it)', () => {
    const cart = new Uint8Array(0x4000);
    cart[0x0000] = 0x41; cart[0x0001] = 0x42;   // "AB"
    mem.insertCartridge(cart);
    mem.reset();                                 // reset must NOT eject the cartridge
    expect(mem.hasCartridge).toBe(true);
    mem.setPrimarySlots(0x04);                   // page 1 → slot 1
    expect(mem.readByte(0x4000)).toBe(0x41);
  });

  it('removeCartridge returns slot 1 to empty (0xFF)', () => {
    const cart = new Uint8Array(0x4000); cart[0] = 0x5A;
    mem.insertCartridge(cart);
    mem.removeCartridge();
    expect(mem.hasCartridge).toBe(false);
    mem.setPrimarySlots(0x04);
    expect(mem.readByte(0x4000)).toBe(0xFF);
  });

  it('reset clears RAM and returns all pages to slot 0', () => {
    mem.setPrimarySlots(0xAA);
    mem.writeByte(0x8000, 0xCD);
    mem.reset();
    expect(mem.getPrimarySlot()).toBe(0x00);
    expect(mem.readByte(0x0000)).toBe(0x42);   // ROM back in page 0
    mem.setPrimarySlots(0xAA);                  // expose RAM again
    expect(mem.readByte(0x8000)).toBe(0x00);   // RAM was zeroed
  });
});
