/**
 * Keyboard, joysticks and cartridges, against Boris (sections 2 to 5, appendix A)
 * and the keyboard matrix and connector in the G7000 service manual.
 */

import { describe, it, expect } from 'vitest';
import { mapBank } from '@/machines/videopac/cartridge.ts';
import { VideopacKeyboard } from '@/machines/videopac/keyboard.ts';
import { VideopacMachine } from '@/machines/videopac/videopac-machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { crc32 } from '@/utils/crc32.ts';

const key = (code: string, k = '') => ({ code, key: k, shift: false, ctrl: false, alt: false });
const P12_LOW = 0xFB;

/** The BIOS's number for the key that is down: 8 × row + column. */
function scan(kb: VideopacKeyboard): number | null {
  for (let row = 0; row < 8; row++) {
    const pins = kb.port2(P12_LOW, 0xF0 | row);
    if ((pins & 0x10) === 0) return row * 8 + (7 - (pins >> 5));
  }
  return null;
}

describe('Videopac keyboard', () => {
  it.each([
    ['Digit0', '0', 0x00], ['Digit9', '9', 0x09], ['Space', ' ', 0x0C], ['Slash', '?', 0x0D],
    ['KeyL', 'l', 0x0E], ['KeyP', 'P', 0x0F], ['Equal', '+', 0x10], ['KeyW', 'w', 0x11], ['KeyQ', 'q', 0x18],
    ['KeyA', 'a', 0x20], ['Period', '.', 0x27], ['Minus', '-', 0x28], ['Digit8', '*', 0x29], ['Slash', '/', 0x2A],
    ['Equal', '=', 0x2B], ['KeyY', 'y', 0x2C], ['KeyN', 'n', 0x2D], ['Backspace', 'Backspace', 0x2E], ['Enter', 'Enter', 0x2F],
    ['NumpadAdd', '+', 0x10], ['Numpad7', '7', 0x07],
  ])('%s giving "%s" is key %i', (code, k, number) => {
    const kb = new VideopacKeyboard();
    expect(kb.handleEvent(key(code, k), true)).toBe(true);
    expect(scan(kb)).toBe(number);
    kb.handleEvent(key(code, k), false);
    expect(scan(kb)).toBeNull();
  });

  it('gives the higher of two columns in a row', () => {
    const kb = new VideopacKeyboard();
    kb.setKey(0, 2, true);
    kb.setKey(0, 6, true);
    expect(scan(kb)).toBe(6);
  });

  it('is not there with P12 high', () => {
    const kb = new VideopacKeyboard();
    kb.setKey(0, 2, true);
    expect(kb.port2(0xFF, 0xF0)).toBe(0xFF);
  });

  it('lets go of the key that was pressed when Shift changes in between', () => {
    const kb = new VideopacKeyboard();
    kb.handleEvent(key('Slash', '?'), true);
    kb.handleEvent(key('Slash', '/'), false);
    expect(scan(kb)).toBeNull();
  });

  it('holds a key until both the pointer and the host let go', () => {
    const kb = new VideopacKeyboard();
    kb.setKey(0, 1, true);
    kb.handleEvent(key('Digit1', '1'), true);
    kb.handleEvent(key('Digit1', '1'), true); // auto-repeat
    kb.handleEvent(key('Digit1', '1'), false);
    expect(scan(kb)).toBe(1);
    kb.setKey(0, 1, false);
    expect(scan(kb)).toBeNull();
  });

  it('leaves keys the console does not have to the host', () => {
    expect(new VideopacKeyboard().handleEvent(key('F5', 'F5'), true)).toBe(false);
  });
});

describe('Videopac joysticks', () => {
  it.each([['up', 0xFE], ['right', 0xFD], ['down', 0xFB], ['left', 0xF7], ['fire', 0xEF]])('%s reads $%i', (dir, value) => {
    const kb = new VideopacKeyboard();
    kb.joystick('right', dir, true);
    expect([kb.bus(P12_LOW, 0xF0), kb.bus(P12_LOW, 0xF1), kb.bus(P12_LOW, 0xF2), kb.bus(0xFF, 0xF0)]).toEqual([value, 0xFF, 0xFF, 0xFF]);
    kb.joystick('right', dir, false);
    expect(kb.bus(P12_LOW, 0xF0)).toBe(0xFF);
  });

  it('go to the player who picks them: the right for player 1 and the left for player 2 by default', () => {
    const m = new VideopacMachine('g7000', null);
    const { press } = m.services.input.joystick!;
    const both = (): number[] => [m.keyboard.bus(P12_LOW, 0xF0), m.keyboard.bus(P12_LOW, 0xF1)];
    press('up', true, 'kempston', 0);
    press('fire', true, 'kempston', 1);
    expect(both()).toEqual([0xFE, 0xEF]);
    m.services.input.releaseAll();
    press('up', true, 'videopac-left', 0);
    press('fire', true, 'none', 1);
    expect(both()).toEqual([0xFF, 0xFE]);
  });
});

/** A 4K image with this CRC-32, got by running the CRC back from it over the last
 *  four bytes. */
function imageWithCrc(crc: number): Uint8Array {
  const image = new Uint8Array(0x1000);
  let want = ~crc;
  for (let bit = 0; bit < 32; bit++) want = want < 0 ? ((want ^ 0xEDB88320) << 1) | 1 : want << 1;
  new DataView(image.buffer).setInt32(0xFFC, want ^ ~crc32(image.subarray(0, 0xFFC)), true);
  return image;
}

describe('Videopac joysticks by cartridge', () => {
  const MUNCHKIN = 0x4A3E2DC8; // reads only the left joystick
  const COSMIC_CONFLICT = 0xF4C2075E; // reads only the right one
  const AUTO = 'videopac-auto';

  const setUp = async (crc: number) => {
    const m = new VideopacMachine('g7000', null);
    const fit = async (next: number) => { expect((await m.services.media.mount(imageWithCrc(next), 'game.bin')).ok).toBe(true); };
    await fit(crc);
    const press = (player: number, mode = AUTO, down = true) => m.services.input.joystick!.press('fire', down, mode, player);
    /** Which joysticks the program sees fire on. */
    const firing = () => [0xF0, 0xF1].map(p2 => m.keyboard.bus(P12_LOW, p2) === 0xEF);
    return { m, fit, press, firing };
  };

  it('makes an image with the checksum asked for', () => {
    expect(crc32(imageWithCrc(MUNCHKIN))).toBe(MUNCHKIN);
  });

  it.each([
    ['a left-stick game', MUNCHKIN, 0, [false, true]], ['a left-stick game', MUNCHKIN, 1, [true, false]],
    ['any other game', COSMIC_CONFLICT, 0, [true, false]], ['any other game', COSMIC_CONFLICT, 1, [false, true]],
  ])('%s (%i) gives player index %i their own', async (_what, crc, player, expected) => {
    const { press, firing } = await setUp(crc);
    press(player);
    expect(firing()).toEqual(expected);
  });

  it('a stick a player chose stays theirs', async () => {
    const { press, firing } = await setUp(MUNCHKIN);
    press(0, 'videopac-right');
    expect(firing()).toEqual([true, false]);
  });

  it('a button held while the cartridge changes does not stay down', async () => {
    const { m, fit, press, firing } = await setUp(COSMIC_CONFLICT);
    press(0);
    await fit(MUNCHKIN);
    press(0, AUTO, false);
    expect(firing()).toEqual([false, false]);
    m.services.roms.cartridge!.eject();
    press(0);
    expect(firing(), 'an empty slot is back to the right one').toEqual([true, false]);
  });

  it('a snapshot brings its cartridge\'s joystick with it', async () => {
    const { m } = await setUp(MUNCHKIN);
    const w = new StateWriter();
    m.saveState(w, true);
    const { m: other, press, firing } = await setUp(COSMIC_CONFLICT);
    other.loadState(new StateReader(w.finish()));
    press(0);
    expect(firing()).toEqual([false, true]);
  });
});

describe('Videopac cartridges', () => {
  /** An image whose 1K blocks are filled with their own numbers. */
  const image = (kilobytes: number): Uint8Array => Uint8Array.from({ length: kilobytes * 0x400 }, (_, i) => i >> 10);
  const blocks = (kilobytes: number, bank: number): number[] => {
    const program = new Uint8Array(0x1000).fill(0xEE);
    mapBank(program, image(kilobytes), bank);
    return [0x3FF, 0x400, 0x800, 0xC00].map(a => program[a]);
  };

  it('has no A10, so the second half of a bank shows twice', () => {
    expect(blocks(2, 0)).toEqual([0xEE, 0, 1, 1]);
  });

  it.each([
    [2, [0, 0, 0, 0]], [4, [0, 2, 0, 2]], [8, [0, 2, 4, 6]],
  ])('%iK: P10 and P11 choose from the banks there are', (size, first) => {
    expect([0, 1, 2, 3].map(bank => blocks(size, bank)[1])).toEqual(first);
  });

  it('a data ROM is at its own addresses, whatever the bank, and MOVX reads all of it', () => {
    const m = new VideopacMachine('g7000', null);
    const rom = Uint8Array.from({ length: 0x1000 }, (_, i) => (i >> 8) * 16 + (i & 0x0F));
    m.memory.setCartridge(rom, 'musician.bin', 'data');
    for (const bank of [0, 1, 2, 3]) {
      m.memory.selectBank(bank);
      expect([0x400, 0x801, 0xC02, 0xFFF].map(a => m.cpu.readProgram(a))).toEqual([0x40, 0x81, 0xC2, 0xFF]);
    }
    const movx = (p1: number, p2: number, addr: number): number => {
      m.cpu.p1 = p1;
      m.cpu.p2 = p2;
      return m.cpu.readExternal(addr);
    };
    expect([movx(0xFF, 0xF0, 0x05), movx(0xFF, 0xF3, 0x07), movx(0xFF, 0x0C, 0x02)]).toEqual([0x05, 0x37, 0xC2]);
    // P11 low takes it off the bus.
    expect(movx(0xFD, 0xF3, 0x07)).toBe(0xFF);
  });

  it('a 3K board fills $400 to $FFF from each bank', () => {
    const program = new Uint8Array(0x1000);
    const starts = [0, 1, 2, 3].map(bank => {
      mapBank(program, image(12), bank, '3k');
      return [0x400, 0x800, 0xC00].map(a => program[a]);
    });
    expect(starts).toEqual([[0, 1, 2], [3, 4, 5], [6, 7, 8], [9, 10, 11]]);
  });

  it('follows port 1, and starts in the last bank', async () => {
    const m = new VideopacMachine('g7000', null);
    expect((await m.services.media.mount(image(8), 'GAME.BIN')).ok).toBe(true);
    expect(m.cpu.readProgram(0x400)).toBe(6);
    m.cpu.writePort(1, 0xFD);
    expect([m.cpu.readProgram(0x400), m.memory.readByte(0xC00)]).toEqual([2, 3]);
    expect(m.services.roms.cartridge!.name).toBe('GAME.BIN');
    m.services.roms.cartridge!.eject();
    expect([m.cpu.readProgram(0x400), m.services.roms.cartridge!.name]).toEqual([0xFF, '']);
  });

  it('turns away what it cannot run, leaving the slot as it was', async () => {
    const m = new VideopacMachine('g7000', null);
    await m.services.media.mount(image(2), 'a.bin');
    const results = await Promise.all([
      m.services.media.mount(image(12), 'b.bin'), m.services.media.mount(new Uint8Array(0), 'c.bin'),
      m.services.media.mount(image(2), 'd.tap'),
    ]);
    expect(results.map(r => r.ok)).toEqual([false, false, false]);
    expect(m.services.roms.cartridge!.name).toBe('a.bin');
  });

  it('a program reads a key and the joystick through the ports', () => {
    // MOV A,#$FB; OUTL P1,A; MOV A,#$F0; OUTL P2,A; IN A,P2; MOV R2,A;
    // INS A,BUS; MOV R3,A; JMP $00A.
    const rom = new Uint8Array(0x400);
    rom.set([0x23, 0xFB, 0x39, 0x23, 0xF0, 0x3A, 0x0A, 0xAA, 0x08, 0xAB, 0x04, 0x0A]);
    const m = new VideopacMachine('odyssey2', null);
    m.loadROM(rom);
    m.reset();
    m.services.input.charDown!('3');
    m.services.input.joystick!.press('fire', true, 'videopac-right', 0);
    m.tick();
    // Column 3 gives 4 on P25 to P27: $80, P24 low, and the row still on P20 to P22.
    expect([m.cpu.ram[2], m.cpu.ram[3]]).toEqual([0x80, 0xEF]);
  });
});
