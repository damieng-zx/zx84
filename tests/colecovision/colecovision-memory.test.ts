/**
 * ColecovisionMemory — the fixed address space: 8KB BIOS at 0x0000, the 1KB
 * work RAM mirrored through 0x6000-0x7FFF, and a 32KB cartridge window at
 * 0x8000 in four separately enabled 8KB sections. Expectations derived from the CV
 * memory map (colecoboxart FAQ05 / colecovision.eu), not from the code.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { ColecovisionMemory } from '@/machines/colecovision/colecovision-memory.ts';

describe('ColecovisionMemory', () => {
  let mem: ColecovisionMemory;
  beforeEach(() => {
    mem = new ColecovisionMemory();
    const bios = new Uint8Array(0x2000);
    bios[0x0000] = 0x42;
    bios[0x1FFF] = 0xC3;
    mem.loadROM(bios);
    mem.reset();
  });

  describe('address space', () => {
    it('reads the 8KB BIOS at 0x0000-0x1FFF and ignores writes to it', () => {
      expect(mem.readByte(0x0000)).toBe(0x42);
      expect(mem.readByte(0x1FFF)).toBe(0xC3);
      mem.writeByte(0x0000, 0x00);
      expect(mem.readByte(0x0000)).toBe(0x42);
    });

    it('reads 0xFF across the unpopulated expansion range 0x2000-0x5FFF', () => {
      for (const addr of [0x2000, 0x3FFF, 0x4000, 0x5FFF]) {
        expect(mem.readByte(addr)).toBe(0xFF);
      }
      // And it swallows writes rather than corrupting anything else.
      mem.writeByte(0x2000, 0x11);
      expect(mem.readByte(0x2000)).toBe(0xFF);
    });

    it('reads 0xFF across an empty cartridge window', () => {
      expect(mem.readByte(0x8000)).toBe(0xFF);
      expect(mem.readByte(0xFFFF)).toBe(0xFF);
    });

    it('maps the 1KB RAM with the full 8KB mirror at 0x6000-0x7FFF', () => {
      mem.writeByte(0x6000, 0x5A);
      // Every 1KB-aligned address in the window is the same physical cell.
      expect(mem.readByte(0x6400)).toBe(0x5A);
      expect(mem.readByte(0x7C00)).toBe(0x5A);
      // 0x7FFF is the last byte of the mirror = physical 0x3FF.
      mem.writeByte(0x7FFF, 0xEE);
      expect(mem.readByte(0x63FF)).toBe(0xEE);
      // Writes to ROM/cart via the mirror logic don't escape the window.
      mem.writeByte(0x8000, 0x99);
      expect(mem.readByte(0x8000)).toBe(0xFF);
    });
  });

  // An Adam gives a cartridge RAM in the whole of 0x2000-0x7FFF, with the
  // console's BIOS below it and the cartridge above.
  describe('24KB RAM expansion', () => {
    beforeEach(() => mem.setExpansionFitted(true));

    it('is one run of RAM from 0x2000 to 0x7FFF with no repeats', () => {
      // Each 1KB block gets its own number at both ends; a mirror would lose one.
      for (let page = 0x20; page < 0x80; page += 4) {
        mem.writeByte(page << 8, page);
        mem.writeByte((page << 8) + 0x3FF, page + 1);
      }
      for (let page = 0x20; page < 0x80; page += 4) {
        expect(mem.readByte(page << 8)).toBe(page);
        expect(mem.readByte((page << 8) + 0x3FF)).toBe(page + 1);
      }
    });

    it('leaves the BIOS below it and the cartridge above it read-only', () => {
      mem.insertCartridge(new Uint8Array(0x8000).fill(0x77));
      mem.writeByte(0x1FFF, 0x00);
      mem.writeByte(0x8000, 0x00);
      expect(mem.readByte(0x1FFF)).toBe(0xC3);
      expect(mem.readByte(0x8000)).toBe(0x77);
      expect(mem.readByte(0x2000)).toBe(0x00);
      expect(mem.readByte(0x7FFF)).toBe(0x00);
    });

    it('shows in snapshot() at the addresses the CPU sees', () => {
      mem.writeByte(0x2000, 0x12);
      mem.writeByte(0x7FFF, 0x34);
      const snap = mem.snapshot();
      expect([snap[0x1FFF], snap[0x2000], snap[0x7FFF], snap[0x8000]]).toEqual([0xC3, 0x12, 0x34, 0xFF]);
      expect(snap[0x6000]).toBe(0x00);
    });

    it('is emptied by reset() and stays fitted', () => {
      mem.writeByte(0x3000, 0x55);
      mem.reset();
      expect(mem.expansionFitted).toBe(true);
      expect(mem.readByte(0x3000)).toBe(0x00);
    });

    it('gives the console its mirrored 1KB back when removed', () => {
      mem.setExpansionFitted(false);
      mem.writeByte(0x2000, 0x11);
      mem.writeByte(0x6000, 0x5A);
      expect(mem.readByte(0x2000)).toBe(0xFF);
      expect(mem.readByte(0x7C00)).toBe(0x5A);
    });
  });

  describe('cartridge sizing', () => {
    // The port enables 0x8000, 0xA000, 0xC000 and 0xE000 as separate 8KB
    // sections, so what a cartridge does not fill is empty, not a repeat.
    it('leaves the other three sections of an 8KB cartridge empty', () => {
      const cart = new Uint8Array(0x2000);
      cart[0x0000] = 0xAA;
      cart[0x1FFF] = 0xBB;
      mem.insertCartridge(cart);
      expect(mem.readByte(0x8000)).toBe(0xAA);
      expect(mem.readByte(0x9FFF)).toBe(0xBB);
      for (const addr of [0xA000, 0xBFFF, 0xC000, 0xDFFF, 0xE000, 0xFFFF]) {
        expect(mem.readByte(addr)).toBe(0xFF);
      }
    });

    it('leaves the upper half empty with a 16KB cartridge', () => {
      const cart = new Uint8Array(0x4000);
      cart[0x0000] = 0x11;
      cart[0x3FFF] = 0x22;
      mem.insertCartridge(cart);
      expect(mem.readByte(0x8000)).toBe(0x11);
      expect(mem.readByte(0xBFFF)).toBe(0x22);
      expect(mem.readByte(0xC000)).toBe(0xFF);
      expect(mem.readByte(0xFFFF)).toBe(0xFF);
    });

    it('maps a 24KB cartridge 0xFF-padded above 0xDFFF', () => {
      const cart = new Uint8Array(0x6000);
      cart[0x0000] = 0x01;
      cart[0x5FFF] = 0x02;
      mem.insertCartridge(cart);
      expect(mem.readByte(0x8000)).toBe(0x01);
      expect(mem.readByte(0xDFFF)).toBe(0x02);
      expect(mem.readByte(0xE000)).toBe(0xFF);
      expect(mem.readByte(0xFFFF)).toBe(0xFF);
    });

    it('maps a 32KB cartridge verbatim and clamps larger images', () => {
      const cart = new Uint8Array(0x8000);
      cart[0x7FFF] = 0x7E;
      mem.insertCartridge(cart);
      expect(mem.readByte(0xFFFF)).toBe(0x7E);

      const huge = new Uint8Array(0x8200).fill(0x77);
      mem.insertCartridge(huge);
      expect(mem.readByte(0xFFFF)).toBe(0x77);   // first 32KB mapped
    });

    it('ejecting a cartridge restores an empty 0xFF window', () => {
      mem.insertCartridge(new Uint8Array(0x4000).fill(0x33));
      mem.removeCartridge();
      expect(mem.readByte(0x8000)).toBe(0xFF);
      expect(mem.readByte(0xFFFF)).toBe(0xFF);
    });
  });

  describe('bulk accessors', () => {
    it('snapshot() lays out ROM/RAM-mirrors/cart in one 64KB view', () => {
      const cart = new Uint8Array(0x4000);
      cart[0] = 0x7D;
      mem.insertCartridge(cart);
      mem.writeByte(0x6000, 0x40);
      const snap = mem.snapshot();
      expect(snap.length).toBe(0x10000);
      expect(snap[0x0000]).toBe(0x42);
      expect(snap[0x6000]).toBe(0x40);
      // The write landed in physical byte 0, so only the first byte of each
      // 1KB mirror holds it — 0x7C00 is the mirror's copy of byte 0.
      expect(snap[0x7C00]).toBe(0x40);
      expect(snap[0x7FFF]).toBe(0x00);       // physical 0x3FF, never written
      expect(snap[0x8000]).toBe(0x7D);
      expect(snap[0x5FFF]).toBe(0xFF);
    });

    it('ramSnapshot() is a copy, not the live array', () => {
      mem.writeByte(0x6000, 0x99);
      const snap = mem.ramSnapshot();
      mem.writeByte(0x6000, 0x66);
      expect(snap[0]).toBe(0x99);
    });

    it('reset() clears RAM but keeps BIOS and cartridge', () => {
      mem.insertCartridge(new Uint8Array(0x2000).fill(0x2A));
      mem.writeByte(0x6000, 0xFF);
      mem.reset();
      expect(mem.readByte(0x6000)).toBe(0x00);
      expect(mem.readByte(0x8000)).toBe(0x2A);
      expect(mem.readByte(0x0000)).toBe(0x42);
    });
  });
});
