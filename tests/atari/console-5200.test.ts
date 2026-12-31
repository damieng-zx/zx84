/**
 * The Atari 5200: memory map, controllers, cartridges and boot.
 *
 * Expectations come from the Altirra Hardware Reference Manual, chapter 13
 * (the console) and 5.8-5.9 (POKEY's keyboard and pot scans), and from the
 * `.car` format's cart.txt for the cartridge boards. The programs run are
 * hand-assembled here, on a BIOS that only holds vectors, so nothing depends on
 * an image that is not in the tree. The last block boots real BIOS images when
 * they are present (ATARI_ROM_DIR or mcp/.cache), and is skipped otherwise.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AtariMachine } from '@/machines/atari/atari-machine.ts';
import { AtariCartridge, parseCartridge } from '@/machines/atari/cartridge.ts';
import { parse5200Cartridge } from '@/machines/atari/cartridge-5200.ts';
import { atariEntry } from '@/machines/atari/descriptor.ts';
import { KEYPAD_5200, type Keypad5200Key } from '@/machines/atari/controllers-5200.ts';
import { registry } from '@/machines/registry.ts';
import type { HostKeyEvent } from '@/machines/machine.ts';

const createAtari = await atariEntry.load();

const CONSOL = 0xC01F;
const POTGO = 0xE80B;
const ALLPOT = 0xE808;
const SKCTL = 0xE80F;
const SKSTAT = 0xE80F;

const machines: AtariMachine[] = [];
afterEach(() => { for (const m of machines.splice(0)) m.destroy(); });

/** Vectors at the top of a 2K BIOS: reset through the cartridge's $BFFE (as
 *  the real one ends), IRQ and NMI through RAM ($0200 and $0202). */
function bios(): Uint8Array {
  const rom = new Uint8Array(0x800);
  // $FC00: SEI; CLD; LDX #$FF; TXS; JMP ($BFFE).  $FC10: JMP ($0200).  $FC20: JMP ($0202).
  rom.set([0x78, 0xD8, 0xA2, 0xFF, 0x9A, 0x6C, 0xFE, 0xBF], 0x400);
  rom.set([0x6C, 0x00, 0x02], 0x410);
  rom.set([0x6C, 0x02, 0x02], 0x420);
  rom.set([0x20, 0xFC, 0x00, 0xFC, 0x10, 0xFC], 0x7FA);
  return rom;
}

/** A 32K cartridge whose program starts at $4000. */
function cart(program: readonly number[] = [0x4C, 0x00, 0x40]): Uint8Array {
  const image = new Uint8Array(0x8000);
  image.set(program, 0);
  image[0x7FFE] = 0x00;
  image[0x7FFF] = 0x40;
  return image;
}

function console5200(image: Uint8Array | null = cart()): AtariMachine {
  const m = new AtariMachine('atari5200', null, 'ntsc');
  machines.push(m);
  m.services.roms.installSystemRom(bios());
  m.reset();
  if (image) m.services.roms.cartridge.insert(image, 'test.a52');
  return m;
}

function frames(m: AtariMachine, n: number): void { for (let i = 0; i < n; i++) m.tick(); }

describe('Atari 5200 registration', () => {
  it('is an NTSC machine in every locale', () => {
    for (const locale of ['uk', 'us'] as const) {
      const m = createAtari('atari5200', null, locale);
      machines.push(m);
      expect(m.region, locale).toBe('ntsc');
    }
  });

  it('offers no disks, tape, BASIC or serial bus', () => {
    const m = console5200();
    expect(m.services.disks).toBeNull();
    expect(m.services.tape).toBeNull();
    expect(atariEntry.bootCartridgeSource('atari5200')).toBeUndefined();
    expect(m.chips().map(c => c.name)).not.toContain('pia');
    expect(m.services.roms.sidewaysSlots.map(s => s.title)).toEqual(['BIOS']);
  });

  it('recognises its BIOS among 2K images by the blank glyph and the vectors', () => {
    const detect = (d: Uint8Array) => {
      for (const e of registry) {
        const model = e.detectModelForRom?.(d, 'zx48k');
        if (model) return model;
      }
      return null;
    };
    expect(detect(bios())).toBe('atari5200');
    // Any other 2K image stays the Acorn System's.
    expect(detect(new Uint8Array(0x800).fill(0xEA))).toBe('acorn-system2');
  });

  it('refuses media it has no port for, and computer cartridges', async () => {
    const m = console5200(null);
    expect((await m.services.media.mount(new Uint8Array(92176), 'game.atr')).ok).toBe(false);
    const car = new Uint8Array(16 + 0x2000);
    car.set([0x43, 0x41, 0x52, 0x54, 0, 0, 0, 1]); // type 1: a standard 8K computer cartridge
    const result = await m.services.media.mount(car, 'computer.car');
    expect(result.ok).toBe(false);
    expect(result.message).toContain('computers');
  });
});

describe('Atari 5200 memory map', () => {
  it('has 16K of RAM and nothing writable above it', () => {
    const mem = console5200().memory;
    mem.writeByte(0x3FFF, 0x5A);
    expect(mem.readByte(0x3FFF)).toBe(0x5A);
    mem.writeByte(0x4000, 0x5A);
    expect(mem.readByte(0x4000)).toBe(0x4C); // the cartridge's first byte
  });

  it('puts GTIA at $C000-$CFFF, ANTIC at $D400 and POKEY at $E800-$EFFF, mirrored', () => {
    const m = console5200();
    m.memory.writeByte(0xCFFA, 0x34); // COLBK is register $1A
    expect(m.gtia.colbk).toBe(0x34);
    m.memory.writeByte(0xD4F9, 0x20); // CHBASE is register $09
    expect(m.antic.chbase).toBe(0x20);
    m.memory.writeByte(0xEFFF, 0x03); // SKCTL is register $0F
    expect(m.pokey.skctl).toBe(0x03);
  });

  it('leaves the computers\' addresses for them empty', () => {
    const m = console5200();
    m.memory.writeByte(0xC01A, 0x12);
    m.memory.writeByte(0xD01A, 0x44);
    m.memory.writeByte(0xD20F, 0x03);
    expect(m.gtia.colbk).toBe(0x12);
    expect(m.pokey.skctl).toBe(0x00);
    expect(m.memory.readByte(0xD300)).toBe(0xFF);
  });

  it('gets no CPU time until a cartridge is in', () => {
    const m = console5200(null);
    frames(m, 3);
    expect(m.cpu.pc).toBe(0xFC00); // still at the reset vector
    m.services.roms.cartridge.insert(cart(), 'test.a52');
    frames(m, 1);
    expect(m.cpu.pc).toBe(0x4000);
  });
});

describe('Atari 5200 sticks', () => {
  /** Start a scan and let it finish; the slow scan takes 228 lines. */
  function scan(m: AtariMachine): number[] {
    m.memory.writeByte(POTGO, 0);
    frames(m, 2);
    return Array.from({ length: 4 }, (_, i) => m.memory.readByte(0xE800 + i));
  }
  function ready(): AtariMachine {
    const m = console5200();
    frames(m, 1);
    m.memory.writeByte(SKCTL, 0x02);
    m.memory.writeByte(CONSOL, 0x04);
    return m;
  }

  it('read 228 while CONSOL bit 2 has them switched off', () => {
    const m = ready();
    m.memory.writeByte(CONSOL, 0x00);
    expect(scan(m)).toEqual([228, 228, 228, 228]);
  });

  it('put left and up at the low end, horizontal on the even pots', () => {
    const m = ready();
    const [cx, cy] = scan(m);
    const { joystick } = m.services.input;
    joystick.press('left', true, '', 0);
    joystick.press('down', true, '', 0);
    const [x, y, x2, y2] = scan(m);
    expect(x).toBeLessThan(cx);
    expect(y).toBeGreaterThan(cy);
    expect([x2, y2]).toEqual([cx, cy]); // controller 2 has not moved
  });

  it('cover the 160 counts from side to side that the hardware promises, within 1-228', () => {
    const m = ready();
    const { joystick } = m.services.input;
    joystick.analog!('x', -1, 1);
    const low = scan(m)[2];
    joystick.analog!('x', 1, 1);
    const high = scan(m)[2];
    expect(high - low).toBeGreaterThanOrEqual(160);
    expect(low).toBeGreaterThanOrEqual(1);
    expect(high).toBeLessThan(228);
  });

  it('clear their ALLPOT bits as each reaches its count, and all at the end', () => {
    const m = ready();
    const { joystick } = m.services.input;
    joystick.analog!('x', -1, 0); // pot 0 finishes first
    joystick.analog!('y', 1, 0); // pot 1 last of the four
    m.memory.writeByte(POTGO, 0);
    const line = 114;
    m.pokey.advance(60 * line);
    expect(m.memory.readByte(ALLPOT)).toBe(0xFE);
    m.pokey.advance(100 * line);
    expect(m.memory.readByte(ALLPOT)).toBe(0xF2); // pot 1, and 4-7 with nothing on them
    m.pokey.advance(80 * line);
    expect(m.memory.readByte(ALLPOT)).toBe(0x00);
  });
});

describe('Atari 5200 fire buttons and keypad', () => {
  /** An NMI-less program: count the keyboard IRQs at $80, keep KBCODE at $81,
   *  count BREAK IRQs at $82. */
  function counting(): AtariMachine {
    const m = console5200(cart([
      0xA9, 0x20, 0x8D, 0x00, 0x02, // LDA #<handler ; STA $0200
      0xA9, 0x40, 0x8D, 0x01, 0x02, // LDA #>handler ; STA $0201
      0xA9, 0x02, 0x8D, 0x0F, 0xE8, // LDA #$02 ; STA SKCTL (scan on, debounce off)
      0xA9, 0xC0, 0x8D, 0x0E, 0xE8, // LDA #$C0 ; STA IRQEN (key and BREAK)
      0x58, 0x4C, 0x15, 0x40, // CLI ; JMP *
      0, 0, 0, 0, 0, 0, 0, 0,
      // $4020: PHA ; BIT IRQST ; BMI notBreak ; INC $82
      0x48, 0x2C, 0x0E, 0xE8, 0x30, 0x02, 0xE6, 0x82,
      // $4028: BIT IRQST ; BVS done ; INC $80 ; LDA KBCODE ; STA $81
      0x2C, 0x0E, 0xE8, 0x70, 0x07, 0xE6, 0x80, 0xAD, 0x09, 0xE8, 0x85, 0x81,
      // done: LDA #0 ; STA IRQEN ; LDA #$C0 ; STA IRQEN ; PLA ; RTI
      0xA9, 0x00, 0x8D, 0x0E, 0xE8, 0xA9, 0xC0, 0x8D, 0x0E, 0xE8, 0x68, 0x40,
    ]));
    frames(m, 2);
    m.memory.ram.fill(0, 0x80, 0x90);
    return m;
  }
  const keys = (m: AtariMachine) => m.memory.ram[0x80];
  const code = (m: AtariMachine) => m.memory.ram[0x81];
  const breaks = (m: AtariMachine) => m.memory.ram[0x82];

  // KBCODE bits 1-4, from the manual's keypad table.
  const CODES: Record<Keypad5200Key, number> = {
    '1': 0b1111, '2': 0b1110, '3': 0b1101, start: 0b1100,
    '4': 0b1011, '5': 0b1010, '6': 0b1001, pause: 0b1000,
    '7': 0b0111, '8': 0b0110, '9': 0b0101, reset: 0b0100,
    '*': 0b0011, '0': 0b0010, '#': 0b0001,
  };

  it.each(Object.entries(CODES))('reports the %s key', (key, expected) => {
    expect(KEYPAD_5200[key as Keypad5200Key]).toBe(expected);
    const m = counting();
    m.setKeypadKey(0, key as Keypad5200Key, true);
    frames(m, 1);
    expect((code(m) >> 1) & 0x0F).toBe(expected);
    m.setKeypadKey(0, key as Keypad5200Key, false);
    frames(m, 1);
    const after = keys(m);
    frames(m, 2);
    expect(keys(m)).toBe(after);
  });

  it('reports a held key again every 32 lines, as the scan runs without debounce', () => {
    const m = counting();
    m.setKeypadKey(0, '5', true);
    frames(m, 32); // 32 x 262 lines / 32
    expect(keys(m) + 256).toBeGreaterThanOrEqual(261);
    expect(keys(m) + 256).toBeLessThanOrEqual(263);
  });

  it('never reports a key with debounce on: the key answers at two codes', () => {
    const m = counting();
    m.memory.writeByte(SKCTL, 0x03);
    m.setKeypadKey(0, '5', true);
    frames(m, 4);
    expect(keys(m)).toBe(0);
  });

  it('hears only the controller CONSOL selects', () => {
    const m = counting();
    m.setKeypadKey(1, '9', true);
    frames(m, 1);
    expect(keys(m)).toBe(0);
    m.memory.writeByte(CONSOL, 0x01);
    frames(m, 1);
    expect((code(m) >> 1) & 0x0F).toBe(CODES['9']);
  });

  it('takes the host\'s digits, minus and equals, and F2-F4', () => {
    const m = counting();
    const event = (c: string): HostKeyEvent => ({ code: c, key: '', shift: false, ctrl: false, alt: false });
    for (const [host, key] of [['Digit7', '7'], ['Minus', '*'], ['Equal', '#'], ['F2', 'start'], ['F3', 'pause'], ['F4', 'reset']] as const) {
      expect(m.services.input.keyDown(event(host)), host).toBe(true);
      frames(m, 1);
      expect((code(m) >> 1) & 0x0F, host).toBe(CODES[key]);
      m.services.input.keyUp(event(host));
      frames(m, 1);
    }
    expect(m.services.input.keyDown(event('KeyQ'))).toBe(false);
  });

  it('puts the lower fire button on each controller\'s own TRIG', () => {
    const m = counting();
    m.services.input.joystick.press('fire', true, '', 1);
    expect([m.memory.readByte(0xC010), m.memory.readByte(0xC011)]).toEqual([1, 0]);
  });

  it('puts the upper fire button on SHIFT, CONTROL and BREAK', () => {
    const m = counting();
    m.services.input.joystick.press('fire2', true, '', 0);
    frames(m, 2);
    expect(breaks(m)).toBe(1); // once, however long it is held
    expect(m.memory.readByte(SKSTAT) & 0x08).toBe(0);
    m.setKeypadKey(0, '1', true);
    frames(m, 1);
    expect(code(m) & 0xC0).toBe(0xC0);
    m.services.input.joystick.press('fire2', false, '', 0);
    frames(m, 1);
    expect(m.memory.readByte(SKSTAT) & 0x08).toBe(0x08);
    expect(code(m) & 0xC0).toBe(0x00);
  });
});

describe('Atari 5200 cartridges', () => {
  /** An image whose every byte says which 4K block it is in. */
  const blocks = (size: number) => Uint8Array.from({ length: size }, (_, i) => i >> 12);
  const car = (type: number, image: Uint8Array) => {
    const out = new Uint8Array(16 + image.length);
    out.set([0x43, 0x41, 0x52, 0x54, 0, 0, 0, type]);
    out.set(image, 16);
    return out;
  };
  const fitted = (data: Uint8Array): AtariCartridge => {
    const parsed = parse5200Cartridge(data);
    if ('error' in parsed) throw new Error(parsed.error);
    return new AtariCartridge(parsed.type, parsed.image);
  };
  /** The 4K block (or -1) read at the start of each 4K of $4000-$BFFF. */
  const layout = (c: AtariCartridge) =>
    [4, 5, 6, 7, 8, 9, 10, 11].map(page => c.read(page << 12, false));

  it.each([
    [20, 0x1000, [-1, -1, -1, -1, 0, 0, 0, 0]],
    [19, 0x2000, [-1, -1, -1, -1, 0, 1, 0, 1]],
    [16, 0x4000, [-1, -1, -1, -1, 0, 1, 2, 3]],
    [6, 0x4000, [0, 1, 0, 1, 2, 3, 2, 3]],
    [4, 0x8000, [0, 1, 2, 3, 4, 5, 6, 7]],
    [7, 0xA000, [0, 4, -1, -1, 8, 9, 8, 9]],
    [71, 0x10000, [8, 9, 10, 11, 12, 13, 14, 15]],
  ])('lays out .car type %i', (type, size, expected) => {
    expect(layout(fitted(car(type, blocks(size))))).toEqual(expected);
  });

  it('switches Bounty Bob\'s two windows apart, on reads and writes', () => {
    const m = console5200(car(7, blocks(0xA000)));
    m.memory.readByte(0x4FF8);
    m.memory.writeByte(0x5FF9, 0);
    expect([m.memory.readByte(0x4000), m.memory.readByte(0x5000)]).toEqual([2, 7]);
  });

  it('does not switch a bank for the debugger', () => {
    const m = console5200(car(7, blocks(0xA000)));
    m.memory.peekByte(0x4FF9);
    m.memory.snapshot();
    expect(m.memory.readByte(0x4000)).toBe(0);
  });

  it('chooses Super Cart banks from two address fields, and the last from $BFE0 up', () => {
    const c = fitted(car(74, blocks(0x80000)));
    const bank = () => c.read(0x4000, false) >> 3;
    expect(bank()).toBe(15);
    c.read(0xBFD4, true); // low bits 01, high bits kept
    expect(bank()).toBe(13);
    c.read(0xBFC8, true); // high bits 10
    expect(bank()).toBe(9);
    c.read(0xBFE0, true);
    expect(bank()).toBe(15);
  });

  it('tells a headerless 16K two-chip dump from a one-chip one by where its code is', () => {
    const one = new Uint8Array(0x4000);
    one.set([0x20, 0x00, 0x90, 0x4C, 0x00, 0xA0], 0); // JSR $9000 ; JMP $A000
    one[0x3FFF] = 0x80;
    const two = new Uint8Array(0x4000);
    two.set([0x20, 0x00, 0x50, 0x4C, 0x00, 0xA0], 0); // JSR $5000 ; JMP $A000
    two[0x3FFF] = 0xA0;
    expect(parse5200Cartridge(one)).toMatchObject({ type: 'a52-16' });
    expect(parse5200Cartridge(two)).toMatchObject({ type: 'a52-16x2' });
  });

  it('is turned away by the computers', () => {
    expect(parseCartridge(car(4, blocks(0x8000)))).toEqual({ error: 'That cartridge is for the Atari 5200' });
  });

  it('refuses a size no board has', () => {
    expect(parse5200Cartridge(new Uint8Array(0x3000))).toHaveProperty('error');
  });
});

describe('Atari 5200 snapshots', () => {
  it('carries the cartridge, its bank and the console\'s state', async () => {
    const image = new Uint8Array(0xA000);
    for (let i = 0; i < image.length; i++) image[i] = i >> 12;
    image.set([0x4C, 0x00, 0x40], 0);
    image.set([0x00, 0x40], 0x9FFE); // the fixed 8K, mirrored at $A000
    const a = console5200(image);
    a.memory.ram[0x1234] = 0x77;
    a.memory.readByte(0x5FF8);
    a.memory.writeByte(CONSOL, 0x05);
    const saved = await a.services.snapshots.save('a8state');
    const b = console5200(null);
    const result = await b.services.media.mount(saved, 'x.a8state');
    expect(result.ok, result.message).toBe(true);
    expect(b.memory.cart?.type).toBe('a52-bb40');
    expect(b.memory.readByte(0x5000)).toBe(6);
    expect(b.memory.ram[0x1234]).toBe(0x77);
    expect(b.gtia.consolWrite).toBe(0x05);
    // The sticks are powered again, so a scan stops short of the end.
    expect(b.pokey.pots[0]).toBeLessThan(228);
  });
});

// ── Real BIOS images ─────────────────────────────────────────────────────────

const BIOS_FILE = [process.env.ATARI_ROM_DIR, resolve(__dirname, '../../mcp/.cache/atari'), resolve(__dirname, '../../mcp/.cache')]
  .filter((d): d is string => !!d)
  .flatMap(d => ['5200-bios.rom', '5200.rom'].map(n => resolve(d, n)))
  .find(p => existsSync(p));

describe.skipIf(!BIOS_FILE)('Atari 5200 on a real BIOS', () => {
  it('shows a title screen, starts the cartridge, and shadows its sticks', () => {
    // Switch the sticks on, let interrupts in, and loop.
    const image = cart([0xA9, 0x04, 0x8D, 0x1F, 0xC0, 0x58, 0x4C, 0x06, 0x40]);
    const title = [...'HELLO ZX84'.padStart(15).padEnd(20)].map(c => c.charCodeAt(0) - 0x20);
    image.set([0x02, ...title, 0x18, 0x14], 0x7FE7);
    const m = new AtariMachine('atari5200', null, 'ntsc');
    machines.push(m);
    m.services.roms.installSystemRom(new Uint8Array(readFileSync(BIOS_FILE!)));
    m.services.roms.cartridge.insert(image, 'hello.a52');
    const inCart = () => m.cpu.pc >= 0x4000 && m.cpu.pc < 0xC000;
    frames(m, 60);
    // Atari's own draws the logo over its copyright line, Altirra's says what is
    // playing.
    expect(m.ocrScreenForMcp()).toMatch(/COPYRIGHT 19|HELLO ZX84/);
    for (let f = 0; f < 640 && !inCart(); f++) m.tick();
    expect(inCart()).toBe(true);
    m.services.input.joystick.press('left', true, '', 0);
    frames(m, 4);
    const pots = m.memory.ram.subarray(0x11, 0x19);
    expect(pots[0]).toBeLessThan(60);
    expect(pots[1]).toBeGreaterThan(60);
    expect(pots[4]).toBe(228); // no controller 3
  });
});
