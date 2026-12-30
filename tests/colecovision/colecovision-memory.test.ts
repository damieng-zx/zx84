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
    beforeEach(() => mem.setExpansion('ram24k'));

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
      expect(mem.expansion).toBe('ram24k');
      expect(mem.readByte(0x3000)).toBe(0x00);
    });

    it('gives the console its mirrored 1KB back when removed', () => {
      mem.setExpansion('none');
      mem.writeByte(0x2000, 0x11);
      mem.writeByte(0x6000, 0x5A);
      expect(mem.readByte(0x2000)).toBe(0xFF);
      expect(mem.readByte(0x7C00)).toBe(0x5A);
    });
  });

  // Port 0x53 bit 0 set: RAM at 0x2000-0x7FFF. Port 0x7F bit 1 clear (the
  // documented 0x0D, against 0x0F): RAM in place of the BIOS.
  describe('Super Game Module RAM', () => {
    beforeEach(() => mem.setExpansion('sgm'));

    it('is not there until a program switches it in', () => {
      mem.writeByte(0x2000, 0x11);
      mem.writeByte(0x6000, 0x5A);
      expect(mem.readByte(0x2000)).toBe(0xFF);
      expect(mem.readByte(0x7C00)).toBe(0x5A);
      expect(mem.readByte(0x1FFF)).toBe(0xC3);
    });

    it('takes the place of the console\'s 1KB, which keeps its contents', () => {
      mem.writeByte(0x6000, 0x5A);
      mem.writeRamSwitch(0x01);
      mem.writeByte(0x2000, 0x11);
      mem.writeByte(0x6000, 0x22);
      expect([mem.readByte(0x2000), mem.readByte(0x6000), mem.readByte(0x6400)]).toEqual([0x11, 0x22, 0x00]);
      mem.writeRamSwitch(0xFE);
      expect([mem.readByte(0x2000), mem.readByte(0x6000), mem.readByte(0x6400)]).toEqual([0xFF, 0x5A, 0x5A]);
      mem.writeRamSwitch(0x01);
      expect(mem.readByte(0x2000)).toBe(0x11);
    });

    it('takes the place of the BIOS on 0x0D and gives it back on 0x0F', () => {
      mem.writeBiosSwitch(0x0D);
      mem.writeByte(0x1FFF, 0x77);
      expect(mem.readByte(0x1FFF)).toBe(0x77);
      expect(mem.snapshot()[0x1FFF]).toBe(0x77);
      mem.writeBiosSwitch(0x0F);
      mem.writeByte(0x1FFF, 0x00);
      expect(mem.readByte(0x1FFF)).toBe(0xC3);
    });

    it('is switched out and emptied by reset()', () => {
      mem.writeRamSwitch(1); mem.writeBiosSwitch(0);
      mem.writeByte(0x3000, 0x55);
      mem.reset();
      expect(mem.readByte(0x0000)).toBe(0x42);
      expect(mem.readByte(0x3000)).toBe(0xFF);
      mem.writeRamSwitch(1);
      expect(mem.readByte(0x3000)).toBe(0x00);
    });

    it.each(['none', 'ram24k'] as const)('has no switches with %s fitted', (other) => {
      mem.setExpansion(other);
      mem.writeRamSwitch(other === 'none' ? 1 : 0);
      mem.writeBiosSwitch(0);
      expect(mem.readByte(0x2000)).toBe(other === 'none' ? 0xFF : 0x00);
      expect(mem.readByte(0x0000)).toBe(0x42);
    });
  });

  // MegaCart: 16KB banks, the last fixed at 0x8000, the one at 0xC000 chosen by
  // a read of the top 64 addresses, of which a board uses the low bits it has
  // banks for: 0xFFFC-0xFFFF on 64KB, 0xFFF8-0xFFFF on 128KB, 0xFFC0 up on 1MB.
  describe('MegaCart', () => {
    /** Every bank filled with its own number. */
    const banked = (banks: number): Uint8Array => {
      const image = new Uint8Array(banks * 0x4000);
      for (let b = 0; b < banks; b++) image.fill(b, b * 0x4000, (b + 1) * 0x4000);
      return image;
    };

    it.each([[4, 0xFFFC], [8, 0xFFF8], [16, 0xFFF0], [32, 0xFFE0], [64, 0xFFC0]])(
      '%i banks: the last at 0x8000, the first of its select addresses %i', (banks, first) => {
        mem.insertCartridge(banked(banks));
        expect(mem.readByte(0x8000)).toBe(banks - 1);
        expect(mem.readByte(0xC000)).toBe(0);
        for (const bank of [1, banks - 1, 0]) {
          mem.cpuRead(first + bank);
          expect(mem.readByte(0xC000)).toBe(bank);
          expect(mem.readByte(0xFFBF)).toBe(bank);
          expect(mem.readByte(0xBFFF)).toBe(banks - 1);
        }
      });

    it('switches on a CPU read of the top 64 addresses only', () => {
      mem.insertCartridge(banked(4));
      mem.cpuRead(0xFFFE);
      mem.cpuRead(0xFFBF);
      mem.cpuRead(0xBFFD);
      mem.writeByte(0xFFFD, 0);
      mem.readByte(0xFFFD);
      mem.snapshot();
      mem.readBlock(0xFFC0, 0x40);
      expect(mem.cartBank).toBe(2);
    });

    it('goes back to the first bank on reset', () => {
      mem.insertCartridge(banked(4));
      mem.cpuRead(0xFFFF);
      mem.reset();
      expect(mem.readByte(0xC000)).toBe(0);
    });

    it('a 32KB cartridge has no banks to switch', () => {
      const cart = new Uint8Array(0x8000).fill(1, 0x4000);
      mem.insertCartridge(cart);
      mem.cpuRead(0xFFC0);
      expect(mem.readByte(0xC000)).toBe(1);
      expect(mem.cartBanks).toBe(0);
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

    it('maps a 32KB cartridge verbatim', () => {
      const cart = new Uint8Array(0x8000);
      cart[0x7FFF] = 0x7E;
      mem.insertCartridge(cart);
      expect(mem.readByte(0xFFFF)).toBe(0x7E);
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
