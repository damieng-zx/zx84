/**
 * MSX mega-ROM mappers and mapper detection.
 *
 * Bank register addresses, their mirrors and the power-on banks follow the
 * register tables of the MSX Wiki "MegaROM Mappers" page. The cartridge header
 * ("AB", INIT at +2, TEXT at +8) is from the MSX2 Technical Handbook, chapter 5.
 * The detection images are short Z80 programs that switch banks the way each
 * board's table says they must.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { MsxMemory } from '@/machines/msx/msx-memory.ts';
import { guessMegaRomMapper, isMegaRom } from '@/machines/msx/msx-cartridge.ts';

const K8 = 0x2000;

/** A 128KB image whose every 8KB block starts with its own block number. */
function megaRom(blocks = 16): Uint8Array {
  const rom = new Uint8Array(blocks * K8);
  for (let b = 0; b < blocks; b++) rom[b * K8] = b;
  return rom;
}

describe('MSX mega-ROM mappers', () => {
  let mem: MsxMemory;
  beforeEach(() => {
    mem = new MsxMemory();
    mem.reset();
    mem.setPrimarySlots(0x14);   // pages 1–2 → slot 1 (the cartridge)
  });
  const blockAt = (addr: number) => mem.readByte(addr);

  it('ASCII8: four 8KB banks switched through 0x6000/0x6800/0x7000/0x7800', () => {
    mem.insertCartridge(megaRom(), 'ascii8');
    mem.setPrimarySlots(0x14);
    expect([blockAt(0x4000), blockAt(0x6000), blockAt(0x8000), blockAt(0xA000)])
      .toEqual([0, 0, 0, 0]);                   // all banks 0 at power-on
    mem.writeByte(0x6000, 5);
    mem.writeByte(0x6800, 6);
    mem.writeByte(0x7000, 7);
    mem.writeByte(0x7FFF, 8);                   // anywhere in the 2KB window
    expect([blockAt(0x4000), blockAt(0x6000), blockAt(0x8000), blockAt(0xA000)])
      .toEqual([5, 6, 7, 8]);
  });

  it('ASCII8: masks the bank number to the ROM size', () => {
    mem.insertCartridge(megaRom(16), 'ascii8');
    mem.setPrimarySlots(0x14);
    mem.writeByte(0x6000, 16 + 3);              // 16 blocks → mask 0x0F
    expect(blockAt(0x4000)).toBe(3);
  });

  it('ASCII16: 16KB banks at 0x4000 (0x6000–0x67FF) and 0x8000 (0x7000–0x77FF)', () => {
    mem.insertCartridge(megaRom(), 'ascii16');
    mem.setPrimarySlots(0x14);
    mem.writeByte(0x6000, 2);                   // 16KB bank 2 = 8KB blocks 4,5
    mem.writeByte(0x77FF, 3);                   // 16KB bank 3 = blocks 6,7
    expect([blockAt(0x4000), blockAt(0x6000), blockAt(0x8000), blockAt(0xA000)])
      .toEqual([4, 5, 6, 7]);
    mem.writeByte(0x6800, 1);                   // 0x6800–0x6FFF is not a register
    expect(blockAt(0x4000)).toBe(4);
  });

  it('Konami: 0x4000 fixed to bank 0, 0x6000/0x8000/0xA000 switchable', () => {
    mem.insertCartridge(megaRom(), 'konami');
    mem.setPrimarySlots(0x14);
    expect([blockAt(0x4000), blockAt(0x6000), blockAt(0x8000), blockAt(0xA000)])
      .toEqual([0, 1, 2, 3]);
    mem.writeByte(0x4000, 9);                   // fixed bank: ignored
    mem.writeByte(0x6000, 10);
    mem.writeByte(0x8000, 11);
    mem.writeByte(0xA000, 12);
    expect([blockAt(0x4000), blockAt(0x6000), blockAt(0x8000), blockAt(0xA000)])
      .toEqual([0, 10, 11, 12]);
  });

  it('Konami SCC: banks switched through 0x5000/0x7000/0x9000/0xB000', () => {
    mem.insertCartridge(megaRom(), 'konami-scc');
    mem.setPrimarySlots(0x14);
    expect([blockAt(0x4000), blockAt(0x6000), blockAt(0x8000), blockAt(0xA000)])
      .toEqual([0, 1, 2, 3]);
    mem.writeByte(0x5000, 4);
    mem.writeByte(0x7000, 5);
    mem.writeByte(0x9000, 6);
    mem.writeByte(0xB7FF, 7);
    expect([blockAt(0x4000), blockAt(0x6000), blockAt(0x8000), blockAt(0xA000)])
      .toEqual([4, 5, 6, 7]);
    mem.writeByte(0x6000, 1);                   // plain Konami address: ignored
    expect(blockAt(0x6000)).toBe(5);
  });

  it('leaves pages 0 and 3 of a mega-ROM unmapped', () => {
    mem.insertCartridge(megaRom(), 'konami');
    mem.setPrimarySlots(0x55);                  // every page → slot 1
    expect(mem.readByte(0x0000)).toBe(0xFF);
    expect(mem.readByte(0xC000)).toBe(0xFF);
  });

  it('ignores bank writes while slot 1 is not selected there', () => {
    mem.insertCartridge(megaRom(), 'konami');
    mem.setPrimarySlots(0xA4);                  // page 1 → cart, pages 2–3 → RAM
    mem.writeByte(0x8000, 11);                  // lands in RAM, not the mapper
    mem.setPrimarySlots(0x14);
    expect(blockAt(0x8000)).toBe(2);
  });

  it('restores power-on banking on reset', () => {
    mem.insertCartridge(megaRom(), 'konami');
    mem.setPrimarySlots(0x14);
    mem.writeByte(0x6000, 10);
    mem.reset();
    mem.setPrimarySlots(0x14);
    expect(blockAt(0x6000)).toBe(1);
  });
});

/** An image of `kb` KB with a header at `at` (INIT as given) and `code` at 0x100. */
function program(kb: number, code: number[], init = 0x4100, at = 0): Uint8Array {
  const rom = new Uint8Array(kb * 1024);
  rom.set([0x41, 0x42, init & 0xFF, init >> 8], at);
  rom.set(code, 0x100);
  return rom;
}

/** LD A,bank / LD (addr),A for each pair, then RET. */
function selects(...pairs: [addr: number, bank: number][]): number[] {
  return [...pairs.flatMap(([a, b]) => [0x3E, b, 0x32, a & 0xFF, a >> 8]), 0xC9];
}

describe('which images need a mapper', () => {
  it('32KB fits at 4000h-BFFFh, with or without stray bytes after it', () => {
    expect(isMegaRom(program(32, []))).toBe(false);
    const overlong = new Uint8Array(0x8002);
    overlong.set(program(32, []));
    expect(isMegaRom(overlong)).toBe(false);
  });

  it('48KB and 64KB starting at 4000h reach past BFFFh, so they are banked', () => {
    expect(isMegaRom(program(48, []))).toBe(true);
    expect(isMegaRom(program(64, []))).toBe(true);
  });

  it('48KB and 64KB with the header in the second page start at 0000h and are plain', () => {
    expect(isMegaRom(program(48, [], 0x4100, 0x4000))).toBe(false);
    expect(isMegaRom(program(64, [], 0x4100, 0x4000))).toBe(false);
  });

  it('64KB whose INIT is in page 0 is plain', () => {
    expect(isMegaRom(program(64, [], 0x0100))).toBe(false);
  });

  it('nothing over 64KB fits the address space', () => {
    expect(isMegaRom(new Uint8Array(0x12000))).toBe(true);
  });
});

describe('which board a mega-ROM needs', () => {
  it('ASCII8: 6800h and 7800h are registers on no other board but Konami, which is written at 8000h', () => {
    expect(guessMegaRomMapper(program(128, selects([0x6000, 1], [0x6800, 2], [0x7000, 3], [0x7800, 4])))).toBe('ascii8');
  });

  it('ASCII16: only 6000h and 7000h', () => {
    expect(guessMegaRomMapper(program(128, selects([0x6000, 1], [0x7000, 2])))).toBe('ascii16');
  });

  it('Konami: 6000h, 8000h and A000h', () => {
    expect(guessMegaRomMapper(program(128, selects([0x6000, 4], [0x8000, 5], [0xA000, 6])))).toBe('konami');
  });

  it('Konami SCC: 5000h, 7000h, 9000h and B000h', () => {
    expect(guessMegaRomMapper(program(128, selects([0x5000, 1], [0x7000, 4], [0x9000, 5], [0xB000, 6])))).toBe('konami-scc');
  });

  it('counts 3Fh at 9000h, which switches the SCC in, on a ROM with only 16 banks', () => {
    expect(guessMegaRomMapper(program(128, selects([0x9000, 0x3F])))).toBe('konami-scc');
  });

  it('knows the mirrors: 60FFh/68FFh/70FFh/78FFh are the ASCII8 registers', () => {
    expect(guessMegaRomMapper(program(128, selects([0x60FF, 1], [0x68FF, 2], [0x70FF, 3], [0x78FF, 4])))).toBe('ascii8');
  });

  it('knows the mirrors: 67FFh and 77FFh are the ASCII16 registers', () => {
    expect(guessMegaRomMapper(program(128, selects([0x67FF, 1], [0x77FF, 2])))).toBe('ascii16');
  });

  it('follows LD HL,nn / LD (HL),n and INC A', () => {
    expect(guessMegaRomMapper(program(128, [
      0x21, 0x00, 0x80, 0x36, 0x05,               // LD HL,8000h / LD (HL),5
      0x3E, 0x06, 0x3C, 0x32, 0x00, 0xA0, 0xC9,   // LD A,6 / INC A / LD (A000h),A
    ]))).toBe('konami');
  });

  it('ignores a value the ROM has no bank for', () => {
    // 128KB is 16 banks of 8KB: C8h at A000h cannot be a bank number.
    expect(guessMegaRomMapper(program(128, selects(
      [0xA000, 0xC8], [0xA000, 0xC9], [0x8000, 0xCA], [0x6800, 2], [0x7800, 3],
    )))).toBe('ascii8');
  });

  it('does not take stores to variables inside a register window for bank switches', () => {
    expect(guessMegaRomMapper(program(64, selects(
      [0x9123, 1], [0x9234, 2], [0xB345, 3], [0x7456, 1], [0x6000, 2], [0x7000, 1],
    )))).toBe('ascii16');
  });

  it('uses stores of unknown values when no bank number is visible', () => {
    // LD A,(E000h) / LD (8000h),A / LD A,(E001h) / LD (A000h),A
    expect(guessMegaRomMapper(program(128, [
      0x3A, 0x00, 0xE0, 0x32, 0x00, 0x80, 0x3A, 0x01, 0xE0, 0x32, 0x00, 0xA0, 0xC9,
    ]))).toBe('konami');
  });

  it('never gives 16KB banks to an image with an odd 8KB block', () => {
    // 40KB, writing 7000h alone: ASCII16 and Konami SCC both have it.
    expect(guessMegaRomMapper(program(40, selects([0x7000, 4])))).toBe('konami-scc');
  });

  it('gives an image that shows no bank switching ASCII8', () => {
    expect(guessMegaRomMapper(program(128, [0xC9]))).toBe('ascii8');
  });
});

describe('SCC boards bigger than Konami made them', () => {
  it('take all eight bits of the bank number, so a 1MB image is all in reach', () => {
    const mem = new MsxMemory();
    mem.reset();
    mem.insertCartridge(megaRom(128), 'konami-scc');
    mem.setPrimarySlots(0x14);
    mem.writeByte(0x5000, 0x40);                // 64: the first bank past 512KB
    mem.writeByte(0x7000, 0x7E);
    mem.writeByte(0xB000, 0x7F);
    expect([0x4000, 0x6000, 0xA000].map(a => mem.readByte(a))).toEqual([0x40, 0x7E, 0x7F]);
  });

  it('still wrap at 512KB in a 512KB image', () => {
    const mem = new MsxMemory();
    mem.reset();
    mem.insertCartridge(megaRom(64), 'konami-scc');
    mem.setPrimarySlots(0x14);
    mem.writeByte(0x5000, 0x45);
    expect(mem.readByte(0x4000)).toBe(5);
  });
});

describe('how much SRAM an ASCII8 board has', () => {
  // 512KB is 64 banks, so bank 40h switches the first 8KB of SRAM in.
  const boot = selects([0x6000, 1], [0x6800, 2], [0x7000, 0x40]).slice(0, -1);

  it('32KB when the program counts its blocks from 40h up to 44h', () => {
    expect(guessMegaRomMapper(program(512, [...boot, 0x7A, 0x3C, 0xFE, 0x44, 0xC9]))).toBe('ascii8-sram32');
  });

  it('8KB when it stops after the first', () => {
    expect(guessMegaRomMapper(program(512, [...boot, 0x7A, 0x3C, 0xFE, 0x41, 0xC9]))).toBe('ascii8-sram8');
  });

  it('none when it never switches SRAM in, whatever it counts to', () => {
    const plain = selects([0x6000, 1], [0x6800, 2], [0x7000, 3]).slice(0, -1);
    expect(guessMegaRomMapper(program(512, [...plain, 0x3C, 0xFE, 0x44, 0xC9]))).toBe('ascii8');
  });
});
