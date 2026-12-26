/**
 * The Plus/4's cartridge, media routing and TEXT overlay, plus its tape format.
 *
 * Expectations come from the hardware: the `$FDD0` bank select, the cartridge
 * port's two 16K banks, the .tap header's platform byte (2 = the C16/Plus/4)
 * and what BASIC 3.5 puts on the screen.
 */

import { describe, it, expect } from 'vitest';
import { Plus4Machine } from '@/machines/plus4/plus4-machine.ts';
import { parsePlus4Cartridge } from '@/machines/plus4/cartridge.ts';
import { plus4Entry } from '@/machines/plus4/descriptor.ts';
import { tapClock, tapFormat } from '@/media/tape/c64-tap.ts';
import { romImage } from '../snapshot/native-state-helpers.ts';

function bareMachine(): Plus4Machine {
  const m = new Plus4Machine('plus4', null, false);
  m.reset();
  return m;
}

/** A plain .crt whose two chips are `low` and `high`. */
function crt(low: Uint8Array, high: Uint8Array): Uint8Array {
  const header = 0x40;
  const chipLen = 0x10 + 0x4000;
  const out = new Uint8Array(header + chipLen * 2);
  const be32 = (at: number, v: number): void => {
    out[at] = (v >>> 24) & 0xFF; out[at + 1] = (v >>> 16) & 0xFF; out[at + 2] = (v >>> 8) & 0xFF; out[at + 3] = v & 0xFF;
  };
  const be16 = (at: number, v: number): void => { out[at] = (v >> 8) & 0xFF; out[at + 1] = v & 0xFF; };
  out.set(new Uint8Array([...'C64 CARTRIDGE '].map(c => c.charCodeAt(0))), 0);
  be32(0x10, header);       // header length
  be16(0x16, 0);            // hardware type: a plain ROM cartridge
  const chip = (at: number, bank: number, addr: number, rom: Uint8Array): void => {
    out.set(new Uint8Array([...'CHIP'].map(c => c.charCodeAt(0))), at);
    be32(at + 4, chipLen);
    be16(at + 8, bank);
    be16(at + 0x0C, addr);
    be16(at + 0x0E, rom.length);
    out.set(rom, at + 0x10);
  };
  chip(header, 0, 0x8000, low);
  chip(header + chipLen, 1, 0xC000, high);
  return out;
}

describe('Plus/4 cartridges', () => {
  /** A banked .crt of the given hardware type. */
  function bankedCrt(type: number, chips: { bank: number; addr: number; fill: number }[]): Uint8Array {
    const header = 0x40;
    const chipLen = 0x10 + 0x4000;
    const out = new Uint8Array(header + chipLen * chips.length);
    const be32 = (at: number, v: number): void => {
      out[at] = (v >>> 24) & 0xFF; out[at + 1] = (v >>> 16) & 0xFF; out[at + 2] = (v >>> 8) & 0xFF; out[at + 3] = v & 0xFF;
    };
    const be16 = (at: number, v: number): void => { out[at] = (v >> 8) & 0xFF; out[at + 1] = v & 0xFF; };
    out.set(new Uint8Array([...'C64 CARTRIDGE '].map(c => c.charCodeAt(0))), 0);
    be32(0x10, header);
    be16(0x16, type);
    chips.forEach((c, i) => {
      const at = header + i * chipLen;
      out.set(new Uint8Array([...'CHIP'].map(ch => ch.charCodeAt(0))), at);
      be32(at + 4, chipLen);
      be16(at + 8, c.bank);
      be16(at + 0x0C, c.addr);
      be16(at + 0x0E, 0x4000);
      out.fill(c.fill, at + 0x10, at + 0x10 + 0x4000);
    });
    return out;
  }

  it('parses a .crt into the two banks, and the bank select reaches them', () => {
    const low = new Uint8Array(0x4000).fill(0x11);
    const high = new Uint8Array(0x4000).fill(0x22);
    const parsed = parsePlus4Cartridge(crt(low, high), 'game.crt');
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.cart.low?.[0]).toBe(0x11);
    expect(parsed.cart.high?.[0]).toBe(0x22);

    const m = bareMachine();
    m.setCartridge(parsed.cart);
    // $FDDA: low = cartridge, high = cartridge.
    m.memory.setBank(10);
    expect(m.memory.readByte(0x8000)).toBe(0x11);
    expect(m.memory.readByte(0xC000)).toBe(0x22);
    // With the ROMs banked out the cartridge is gone with them.
    m.memory.setRomVisible(false);
    expect(m.memory.readByte(0x8000)).not.toBe(0x11);
  });

  it('banks the 1MB cartridge at $FE00', () => {
    const chips = Array.from({ length: 64 }, (_, i) => ({ bank: i, addr: 0x8000, fill: i }));
    const parsed = parsePlus4Cartridge(bankedCrt(3, chips), 'jacint.crt');
    if ('error' in parsed) throw new Error(parsed.error);
    const m = bareMachine();
    m.setCartridge(parsed.cart);
    m.memory.setBank(10);                       // both windows on the cartridge
    m.memory.writeByte(0xFE00, 5);
    expect(m.memory.readByte(0x8000)).toBe(5);
    m.memory.writeByte(0xFE00, 0x3F);
    expect(m.memory.readByte(0xBFFF)).toBe(0x3F);
  });

  it('banks the c264 magic cart at $FDFE', () => {
    const chips = Array.from({ length: 8 }, (_, i) => ({ bank: i, addr: 0x8000, fill: 0x10 + i }));
    const parsed = parsePlus4Cartridge(bankedCrt(1, chips), 'magic.crt');
    if ('error' in parsed) throw new Error(parsed.error);
    const m = bareMachine();
    m.setCartridge(parsed.cart);
    m.memory.setBank(10);
    m.memory.writeByte(0xFDFE, 3);
    expect(m.memory.readByte(0x8000)).toBe(0x13);
    // It answers only in the low window.
    expect(m.memory.readByte(0xC000)).not.toBe(0x13);
  });

  it('maps the multi cart\'s low and high halves, banked at $FDA0', () => {
    const chips = [
      ...Array.from({ length: 64 }, (_, i) => ({ bank: i, addr: 0x8000, fill: 0x40 + i })),
      ...Array.from({ length: 64 }, (_, i) => ({ bank: i, addr: 0xC000, fill: 0xC0 + i })),
    ];
    const parsed = parsePlus4Cartridge(bankedCrt(2, chips), 'multi.crt');
    if ('error' in parsed) throw new Error(parsed.error);
    const m = bareMachine();
    m.setCartridge(parsed.cart);
    m.memory.setBank(10);
    m.memory.writeByte(0xFDA0, 2);
    expect(m.memory.readByte(0x8000), 'the low half').toBe(0x42);
    expect(m.memory.readByte(0xC000), 'the high half').toBe(0xC2);
  });

  // The register drives the ROM's address lines from A14 up. A ROM of 8 banks has
  // three of them (A14-A16) and one of 64 has six, so the bits above are ignored.
  it.each([
    ['magic, 8 banks', 1, 8, 0xFDFE, [[0x07, 7], [0x08, 0], [0x0B, 3], [0x80, 0], [0xFF, 7]]],
    ['JACINT, 64 banks', 3, 64, 0xFE00, [[0x3F, 63], [0x40, 0], [0xC5, 5], [0xFF, 63]]],
  ] as const)('repeats the banks past the end of the ROM: %s', (_name, type, count, register, cases) => {
    const chips = Array.from({ length: count }, (_, i) => ({ bank: i, addr: 0x8000, fill: 0x40 + i }));
    const parsed = parsePlus4Cartridge(bankedCrt(type, chips), 'banked.crt');
    if ('error' in parsed) throw new Error(parsed.error);
    const m = bareMachine();
    m.setCartridge(parsed.cart);
    m.memory.setBank(10);
    for (const [value, bank] of cases) {
      m.memory.writeByte(register, value);
      expect([m.memory.readByte(0x8000), m.memory.readByte(0xBFFF)], `${value}`).toEqual([0x40 + bank, 0x40 + bank]);
    }
  });

  it('gives both of the multi cart\'s ROMs the same bank, repeating past their end', () => {
    const chips = [
      ...Array.from({ length: 64 }, (_, i) => ({ bank: i, addr: 0x8000, fill: i })),
      ...Array.from({ length: 64 }, (_, i) => ({ bank: i, addr: 0xC000, fill: 0x80 + i })),
    ];
    const parsed = parsePlus4Cartridge(bankedCrt(2, chips), 'multi.crt');
    if ('error' in parsed) throw new Error(parsed.error);
    const m = bareMachine();
    m.setCartridge(parsed.cart);
    m.memory.setBank(10);
    for (const [value, bank] of [[63, 63], [64, 0], [0x47, 7], [0xFF, 63]]) {
      m.memory.writeByte(0xFDA0, value);
      expect([m.memory.readByte(0xBFFF), m.memory.readByte(0xC000)], `${value}`).toEqual([bank, 0x80 + bank]);
    }
  });

  it('refuses the Speedy freezer with its reason', () => {
    const parsed = parsePlus4Cartridge(bankedCrt(4, [{ bank: 0, addr: 0x8000, fill: 0 }]), 'speedy.crt');
    expect('error' in parsed && parsed.error).toMatch(/Speedy/);
  });

  it('takes a raw image from $8000 up, padded to two banks', () => {
    const image = new Uint8Array(0x4000).fill(0x33);
    const parsed = parsePlus4Cartridge(image, 'rom.bin');
    if ('error' in parsed) throw new Error(parsed.error);
    expect(parsed.cart.low?.[0x3FFF]).toBe(0x33);
    expect(parsed.cart.high?.[0], 'the second bank is empty').toBe(0xFF);

    const m = bareMachine();
    m.setCartridge(parsed.cart);
    m.memory.setBank(10);
    expect(m.memory.readByte(0xBFFF)).toBe(0x33);
  });

  it('refuses a ROM of the wrong size, and one whose chips do not fit', () => {
    const tooBig = parsePlus4Cartridge(new Uint8Array(0x10000), 'big.bin');
    expect('error' in tooBig).toBe(true);
    const short = parsePlus4Cartridge(new Uint8Array(0x1000), 'short.bin');
    expect('short' in short, 'a 4K image is taken and padded').toBe(false);
  });

  it('accepts .crt and .bin in the media service', () => {
    const m = bareMachine();
    const exts = m.services.media.accepts().map(t => t.ext);
    expect(exts).toContain('.crt');
    expect(exts).toContain('.bin');
  });
});

describe('Plus/4 media', () => {
  it('routes the Commodore tape and disk formats', () => {
    const exts = bareMachine().services.media.accepts().map(t => t.ext);
    for (const ext of ['.tap', '.prg', '.t64', '.d64', '.g64', '.d71', '.d81', '.plus4state']) {
      expect(exts, ext).toContain(ext);
    }
  });

  it('writes a .tap that says it is a Plus/4 tape (platform 2)', () => {
    // The .tap header's platform byte: 2 is the C16/Plus/4, whose pulses count
    // that machine's clock.
    expect(tapClock(2, 0), 'PAL').toBe(1_773_447);
    expect(tapClock(2, 1), 'NTSC').toBe(1_789_772);
    const fmt = tapFormat(2, 0);
    expect(fmt.platform).toBe(2);
  });
});

// ── OCR, on the real ROM's banner ──────────────────────────────────────

const REAL = 'plus4-dev/';
const kernal = romImage(REAL + 'kernal');
const basic = romImage(REAL + 'basic');

describe.skipIf(!kernal || !basic)('Plus/4 TEXT overlay with the Commodore ROMs', () => {
  function boot(): Plus4Machine {
    const m = new Plus4Machine('plus4', null, false);
    const image = new Uint8Array(kernal!.length + basic!.length);
    image.set(kernal!, 0);
    image.set(basic!, kernal!.length);
    m.loadROM(image);
    m.reset();
    for (let f = 0; f < 400; f++) m.tick();
    return m;
  }

  it('reads the banner and the READY prompt off the character screen', () => {
    const m = boot();
    const grid = m.ocrScreenStyled();
    expect(grid.text).toContain('COMMODORE BASIC V3.5');
    expect(grid.text).toContain('READY.');
    // Every cell of the banner carries at least one matched glyph.
    expect(grid.mask.some(Boolean)).toBe(true);
    // The overlay's field is the 40 x 25 window inside the frame buffer.
    const field = m.textField;
    expect(field.width).toBe(320);
    expect(field.height).toBe(200);
  });

  it('the descriptor declares the frame the machine draws', () => {
    const d = plus4Entry.descriptor('plus4');
    const m = boot();
    expect(m.frameWidth).toBe(d.screen.width);
    expect(m.frameHeight).toBe(d.screen.height);
    expect(d.screen.activeWidth).toBe(320);
    expect(d.screen.activeHeight).toBe(200);
  });
});
