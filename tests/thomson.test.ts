/**
 * Thomson MO5 board tests, with no Thomson ROM: small 6809 programs stand in for
 * it. Expected values come from the hardware facts collected in
 * docs/plans/thomson.md (the MO5 manual's palette, the frame and line lengths,
 * the PIA wiring and the key matrix), worked out here by hand.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { thomsonEntry } from '@/machines/thomson/descriptor.ts';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { ThomsonKeyboard } from '@/machines/thomson/keyboard.ts';
import { KEYS, MO5_ONLY, NAMED } from './thomson-support.ts';

const PORT_A = 0xA7C0, PORT_B = 0xA7C1, CONTROL_A = 0xA7C2, CONTROL_B = 0xA7C3;
const LINE = 64;
/** Cycles from the 50 Hz interrupt to the first picture cell. */
const PICTURE = 64 * LINE;
/** Frame buffer: 5.5 cells of border at the left and 6.5 at the right of 40, 41
 *  lines above and 46 below. */
const ROW = 44 + 320 + 52;
const at = (x: number, y: number) => (41 + y) * ROW + 44 + x;

/** ABGR words worked out from the manual's levels (15 = FF, 10 = AA, 5 = 55). */
const BLACK = 0xFF000000, RED = 0xFF5555FF, GREEN = 0xFF00FF00, BLUE = 0xFFFF5555;
const WHITE = 0xFFFFFFFF, ORANGE = 0xFF55AAFF;

let m: Mo5Machine;

/** Put `code` at 6000 and point every vector there but those given. */
function program(code: readonly number[], vectors: { irq?: number; firq?: number } = {}): void {
  const rom = new Uint8Array(0x4000).fill(0x12);
  const vector = (addr: number, to: number) => rom.set([to >> 8, to & 0xFF], addr - 0xC000);
  vector(0xFFFE, 0x6000);
  vector(0xFFF8, vectors.irq ?? 0x6000);
  vector(0xFFF6, vectors.firq ?? 0x6000);
  m.loadROM(rom);
  m.reset();
  code.forEach((b, i) => m.memory.writeByte(0x6000 + i, b));
}

/** BRA to itself. */
const SPIN = [0x20, 0xFE];

/** Make port A all outputs but the two input lines, and port B but the key. */
function setUpPia(controlA = 0x04, controlB = 0x04): void {
  const w = (a: number, v: number) => m.memory.writeByte(a, v);
  w(CONTROL_A, 0); w(PORT_A, 0x5F); w(CONTROL_A, controlA);
  w(CONTROL_B, 0); w(PORT_B, 0x7F); w(CONTROL_B, controlB);
}

/** Write a cell in both planes and leave the pixel plane selected. */
function cell(addr: number, shape: number, colour: number): void {
  m.memory.writeByte(PORT_A, 0); m.memory.writeByte(addr, colour);
  m.memory.writeByte(PORT_A, 1); m.memory.writeByte(addr, shape);
}

beforeEach(() => { m = new Mo5Machine(); });
afterEach(() => m.destroy());

describe('MO5 memory', () => {
  it('switches only 0000-1FFF with PA0', () => {
    program(SPIN); setUpPia();
    m.memory.writeByte(PORT_A, 0);
    m.memory.writeByte(0x0000, 0x11); m.memory.writeByte(0x1FFF, 0x12); m.memory.writeByte(0x2000, 0x13);
    m.memory.writeByte(PORT_A, 1);
    m.memory.writeByte(0x0000, 0x21); m.memory.writeByte(0x1FFF, 0x22);
    expect([0x0000, 0x1FFF, 0x2000].map((a) => m.memory.readByte(a))).toEqual([0x21, 0x22, 0x13]);
    m.memory.writeByte(PORT_A, 0);
    expect([0x0000, 0x1FFF, 0x2000].map((a) => m.memory.readByte(a))).toEqual([0x11, 0x12, 0x13]);
  });

  it('has 48K of RAM with no address of 0000-9FFF sharing a byte with another', () => {
    program(SPIN); setUpPia();
    m.memory.ram.fill(0);
    m.memory.writeByte(PORT_A, 1);
    for (let a = 0; a < 0xA000; a += 0x800) m.memory.writeByte(a, a >> 11);
    for (let a = 0; a < 0xA000; a += 0x800) expect(m.memory.readByte(a), a.toString(16)).toBe(a >> 11);
    expect(m.memory.ram.length).toBe(48 * 1024);
  });

  it('puts the ROM at C000-FFFF and ignores writes to it', () => {
    const rom = new Uint8Array(0x4000);
    rom[0] = 0xC1; rom[0x3FFF] = 0xFE;
    m.loadROM(rom);
    m.memory.writeByte(0xC000, 0);
    expect([m.memory.readByte(0xC000), m.memory.readByte(0xFFFF)]).toEqual([0xC1, 0xFE]);
  });

  it('keeps the ROM it has when offered one that is not 16K', () => {
    m.loadROM(new Uint8Array(0x4000).fill(0x77));
    m.loadROM(new Uint8Array(0x2000).fill(0x55));
    expect(m.memory.readByte(0xC000)).toBe(0x77);
  });

  it('does not clear an interrupt flag when the memory is inspected', () => {
    program(SPIN); setUpPia();
    m.tick();
    m.memory.snapshot();
    expect(m.memory.peekByte(CONTROL_B) & 0x80).toBe(0x80);
    m.memory.readByte(PORT_B);
    expect(m.memory.peekByte(CONTROL_B) & 0x80).toBe(0);
  });
});

describe('MO5 picture', () => {
  it('takes the ink from the high half of the colour byte and the left pixel from bit 7', () => {
    program(SPIN); setUpPia();
    cell(0, 0b1000_0001, 0x1F); // red on orange
    m.tick();
    expect([...m.gate.pixels32.slice(at(0, 0), at(8, 0))])
      .toEqual([RED, ORANGE, ORANGE, ORANGE, ORANGE, ORANGE, ORANGE, RED]);
  });

  it('lays out 40 cells a line for 200 lines', () => {
    program(SPIN); setUpPia();
    cell(39, 0xFF, 0x20); cell(40, 0xFF, 0x40); cell(7999, 0xFF, 0x70); cell(8000, 0xFF, 0x10);
    m.tick();
    const px = m.gate.pixels32;
    expect([px[at(319, 0)], px[at(0, 1)], px[at(319, 199)]]).toEqual([GREEN, BLUE, WHITE]);
    expect([...px]).not.toContain(RED);
  });

  it('shows the border colour from PA1-PA4 on all four sides', () => {
    program(SPIN); setUpPia();
    m.memory.writeByte(PORT_A, (15 << 1) | 1);
    m.memory.ram.fill(0, 0, 0x4000);
    m.tick();
    const px = m.gate.pixels32;
    expect([px[0], px[at(-1, 0)], px[at(320, 199)], px[at(0, -1)], px[at(0, 200)], px[px.length - 1]])
      .toEqual([ORANGE, ORANGE, ORANGE, ORANGE, ORANGE, ORANGE]);
    expect([px[at(0, 0)], px[at(319, 199)]]).toEqual([BLACK, BLACK]);
    expect(px.filter((c) => c === BLACK).length).toBe(320 * 200);
    expect([m.frameWidth, m.frameHeight]).toEqual([416, 287]);
  });

  it('changes the border from the cell after the write, part-way down the frame', () => {
    // Wait 1000 times round an 8-cycle loop, then set the border to red.
    // LDX #1000 (3); LEAX -1,X (5); BNE (3); LDA #3 (2); STA A7C0 (5)
    program([0x8E, 0x03, 0xE8, 0x30, 0x1F, 0x26, 0xFC, 0x86, 0x03, 0xB7, 0xA7, 0xC0, ...SPIN]);
    setUpPia();
    m.memory.writeByte(PORT_A, 1);
    m.tick();
    // The store's last cycle is the 8010th: 3 + 1000 * 8 + 2 + 5, less one.
    const write = 3 + 1000 * 8 + 2 + 5 - 1;
    const line = Math.floor(write / LINE), cycle = write % LINE;
    expect([line, cycle]).toEqual([125, 9]);
    // Line 125 is picture line 61; its right border and all after it are red.
    const px = m.gate.pixels32;
    expect([px[at(-1, 61)], px[at(320, 60)], px[at(320, 61)], px[at(-1, 62)]]).toEqual([BLACK, BLACK, RED, RED]);
  });

  it.each([[17, BLACK], [18, WHITE]])('a write in cycle 17 of a picture line reaches cell %i as %i', (target, shown) => {
    // LDX #513; 513 loops of 8; LDA #FF; STA target: the store writes in cycle
    // 3 + 4104 + 2 + 4 = 4113, which is 17 cycles into picture line 0.
    program([0x8E, 0x02, 0x01, 0x30, 0x1F, 0x26, 0xFC, 0x86, 0xFF, 0xB7, 0x00, target, ...SPIN]);
    setUpPia();
    cell(target, 0x00, 0x70);
    m.tick();
    expect(m.gate.pixels32[at(target * 8, 0)]).toBe(shown);
  });

  it('shows a byte written behind the beam only in the next frame', () => {
    // LDX #600 loop of 8, then STA 0000: cycle 4810 is line 75, past line 64.
    program([0x8E, 0x02, 0x58, 0x30, 0x1F, 0x26, 0xFC, 0x86, 0xFF, 0xB7, 0x00, 0x00, ...SPIN]);
    setUpPia();
    cell(0, 0x00, 0x20);
    m.tick();
    expect(m.gate.pixels32[at(0, 0)]).toBe(BLACK);
    m.tick();
    expect(m.gate.pixels32[at(0, 0)]).toBe(GREEN);
  });
});

describe('MO5 timing', () => {
  it('runs 19,968 cycles a frame: 312 lines of 64', () => {
    program(SPIN);
    m.runUntil(10);
    expect(m.tStatesPerFrame).toBe(19968);
    // An instruction may cross the end of the last frame, but no error builds up.
    expect(m.cpu.tStates - 199680).toBeGreaterThanOrEqual(0);
    expect(m.cpu.tStates - 199680).toBeLessThan(3);
  });

  it('A7E6 bit 6 is set for the 40 cells of a line and clear from the 41st cycle', () => {
    const bit6 = (cycle: number) => m.gate.read(2, PICTURE + cycle) & 0x40;
    expect([bit6(0), bit6(39), bit6(40), bit6(63), bit6(64)]).toEqual([0x40, 0x40, 0, 0, 0x40]);
  });

  it('A7E6 bit 7 follows bit 3 of the cycle in the line', () => {
    const bit7 = (cycle: number) => m.gate.read(2, PICTURE + cycle) & 0x80;
    expect([bit7(7), bit7(8), bit7(15), bit7(16), bit7(63), bit7(64)]).toEqual([0, 0x80, 0x80, 0, 0x80, 0]);
  });

  it('A7E7 bit 7 is set for the 200 lines of the picture', () => {
    const bit7 = (cycle: number) => m.gate.read(3, cycle);
    expect([bit7(PICTURE - 1), bit7(PICTURE), bit7(PICTURE + 200 * LINE - 1), bit7(PICTURE + 200 * LINE)])
      .toEqual([0, 0x80, 0x80, 0]);
  });

  it('a program that waits on A7E7 leaves its loop within one loop of the first picture line', () => {
    // LDA A7E7 (5, reading in the last); BPL back (3); SPIN
    program([0xB6, 0xA7, 0xE7, 0x2A, 0xFB, ...SPIN]);
    m.breakpoints.add(0x6005);
    m.tick();
    const t = m.beam().t;
    expect(m.breakpointHit).toBe(0x6005);
    // The first read to see the picture is in one of its first 8 cycles; the
    // rest of that cycle and the branch follow.
    expect(t).toBeGreaterThanOrEqual(PICTURE + 4);
    expect(t).toBeLessThanOrEqual(PICTURE + 11);
  });

  it('leaves the position counter still without a light pen', () => {
    program(SPIN);
    const read = () => [m.memory.readByte(0xA7E4), m.memory.readByte(0xA7E5)];
    const before = read();
    m.runUntil(1);
    m.stepInstruction();
    expect(read()).toEqual(before);
  });
});

describe('MO5 interrupts', () => {
  /** LDS #9F00; ANDCC #AF; spin. The handler at 6100 counts in 7000. */
  const MAIN = [0x10, 0xCE, 0x9F, 0x00, 0x1C, 0xAF, ...SPIN];
  /** INC 7000; LDA <port>; RTI. */
  const handler = (port: number) => [0x7C, 0x70, 0x00, 0xB6, port >> 8, port & 0xFF, 0x3B];
  const install = (to: number, port: number) => handler(port).forEach((b, i) => m.memory.writeByte(to + i, b));

  it.each([['falling', 0x05], ['rising', 0x07]])('takes one IRQ a frame from CB1 on its %s edge', (_edge, control) => {
    program(MAIN, { irq: 0x6100, firq: 0x6200 });
    install(0x6100, PORT_B);
    setUpPia(0x04, control);
    m.runUntil(5);
    expect(m.memory.readByte(0x7000)).toBe(5);
  });

  it.each([['rises at the start of the frame', 0x06, 0], ['falls 329 cycles later', 0x04, 329]])(
    'the 50 Hz pulse %s', (_what, control, edge) => {
      // LDA A7C3 (5, reading in the last); BPL back (3); SPIN
      program([0xB6, 0xA7, 0xC3, 0x2A, 0xFB, ...SPIN]);
      setUpPia(0x04, control);
      m.breakpoints.add(0x6005);
      m.tick();
      expect(m.breakpointHit).toBe(0x6005);
      // The PIA is seen to change between instructions, so up to one loop late,
      // and then the loop that finds the flag set runs to its end.
      expect(m.beam().t).toBeGreaterThanOrEqual(edge + 3);
      expect(m.beam().t).toBeLessThanOrEqual(edge + 16);
    });

  it('takes no IRQ while the PIA has CB1 disabled', () => {
    program(MAIN, { irq: 0x6100 });
    install(0x6100, PORT_B);
    setUpPia(0x04, 0x04);
    m.runUntil(3);
    expect(m.memory.readByte(0x7000)).toBe(0);
  });
});

describe('MO5 keyboard', () => {
  /** Every contact the PIA reports closed: column on PB1-PB3, 7 - row on
   *  PB4-PB6, and PB7 low for a closed one. */
  function closed(): string[] {
    const out: string[] = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        m.memory.writeByte(PORT_B, ((7 - row) << 4) | (col << 1));
        if ((m.memory.readByte(PORT_B) & 0x80) === 0) out.push(`${row},${col}`);
      }
    }
    return out;
  }
  const press = (code: string, key: string, extra = {}) =>
    m.services.input.keyDown({ code, key, shift: false, ctrl: false, alt: false, ...extra });
  const release = (code: string, key: string, extra = {}) =>
    m.services.input.keyUp({ code, key, shift: false, ctrl: false, alt: false, ...extra });

  beforeEach(() => { program(SPIN); setUpPia(); });

  it('reports no key with none held', () => { expect(closed()).toEqual([]); });

  it.each(KEYS)('reads row %i, column %i for "%s"', (row, col, ch) => {
    press('', ch);
    expect(closed()).toEqual([`${row},${col}`]);
  });

  it.each([...NAMED, ...MO5_ONLY])('reads row %i, column %i for the host key %s', (row, col, code) => {
    press(code, code);
    expect(closed()).toEqual([`${row},${col}`]);
    release(code, code);
    expect(closed()).toEqual([]);
  });

  it.each([['"', '3,7'], ['!', '2,7'], ['=', '3,6'], [':', '2,4'], [';', '2,6'], ['(', '6,6'], [')', '5,6'], ['A', '2,5']])(
    'adds SHIFT for %s', (ch, key) => {
      press('Digit2', ch, { shift: true });
      expect(closed()).toEqual(['0,0', key]);
    });

  it('has no key for a grave accent: SHIFT and 0 is a space in the ROM', () => {
    expect(m.typeText('`')).toBe(0);
  });

  it('drops the host SHIFT for a character the machine types without it', () => {
    // On a US keyboard + and * need SHIFT; on the MO5 they do not.
    press('ShiftLeft', 'Shift', { shift: true });
    press('Equal', '+', { shift: true });
    expect(closed()).toEqual(['2,6']);
  });

  it('keeps SHIFT for the space bar, which turns small letters on and off', () => {
    press('ShiftLeft', 'Shift', { shift: true });
    press('Space', ' ', { shift: true });
    expect(closed()).toEqual(['0,0', '3,0']);
  });

  it('lets go of the key that was pressed when SHIFT is released first', () => {
    press('Digit9', '(', { shift: true });
    release('ShiftLeft', 'Shift');
    release('Digit9', '9');
    expect(closed()).toEqual([]);
  });

  it('gives CTRL and the letter without SHIFT, whatever Caps Lock says', () => {
    press('ControlLeft', 'Control', { ctrl: true });
    press('KeyC', 'C', { ctrl: true });
    expect(closed()).toEqual(['1,2', '1,5']);
  });

  it('types an accented letter as ACC and the key that has it above', () => {
    expect([...'éèùçà'].map((ch) => ThomsonKeyboard.keysFor(ch).join(' ')))
      .toEqual(['ACC 6', 'ACC 7', 'ACC 8', 'ACC 9', 'ACC 0']);
  });

  it('types a listing key by key and leaves nothing held', async () => {
    const result = await m.services.media.mount(new TextEncoder().encode('1é€\r\n'), 'a.bas');
    // An é is ACC and then the 6. The € is not on the machine.
    expect(result.message).toContain('(4 keys)');
    const seen: string[] = [];
    for (let i = 0; i < 80; i++) {
      m.tick();
      const now = closed().join(' ');
      if (now !== seen[seen.length - 1]) seen.push(now);
    }
    expect(seen).toEqual(['', '2,7', '', '1,6', '', '7,7', '', '1,4', '']);
  });
});

describe('MO5 cartridge', () => {
  /** Banks of 16K, each full of its own number. */
  const banks = (n: number) => Uint8Array.from({ length: n * 0x4000 }, (_, i) => 0xC0 | (i >> 14));
  const at = (addr: number) => m.memory.readByte(addr);

  beforeEach(() => {
    const rom = new Uint8Array(0x4000).fill(0x55);
    rom.set([0xF0, 0x00], 0x3FFE);
    m.loadROM(rom);
  });

  it('covers B000-EFFF, BASIC included, and leaves the monitor at F000', () => {
    expect([at(0xB000), at(0xC000)]).toEqual([0xFF, 0x55]);
    expect(m.insertCartridge(banks(1), 'a.m5')).toBe(true);
    expect([at(0xAFFF), at(0xB000), at(0xEFFF), at(0xF000)]).toEqual([0xFF, 0xC0, 0xC0, 0x55]);
    m.ejectCartridge();
    expect([at(0xB000), at(0xC000)]).toEqual([0xFF, 0x55]);
  });

  it.each([0, 1, 2, 3])('goes to bank %i on a read of BFFC and up, or a write to B000-CFFF', (bank) => {
    m.insertCartridge(banks(4), 'a.m5');
    at(0xBFFC + bank);
    expect(at(0xB000)).toBe(0xC0 | bank);
    m.memory.writeByte(0xCFFC + (bank ^ 1), 0);
    expect(at(0xB000)).toBe(0xC0 | (bank ^ 1));
  });

  it('stays in its bank for a look by the debugger, a read of BFFB and a write to D000', () => {
    m.insertCartridge(banks(4), 'a.m5');
    m.memory.snapshot();
    at(0xBFFB);
    m.memory.writeByte(0xD003, 0);
    expect(at(0xB000)).toBe(0xC0);
  });

  it('tells a 16K cartridge in a .rom from the system ROM by where its last word points', async () => {
    const cartridge = new Uint8Array(0x4000);
    cartridge.set([0xB0, 0x40], 0x3FFE);
    expect(await m.services.media.mount(cartridge, 'game.rom')).toMatchObject({ ok: true, target: 'cartridge' });
    expect(at(0xEFFE)).toBe(0xB0);
    cartridge.set([0xF0, 0x03], 0x3FFE);
    expect(await m.services.media.mount(cartridge, 'mo5.rom')).toMatchObject({ ok: true, target: 'rom' });
  });
});

describe('MO5 as a machine', () => {
  it('reads PA5 low with no light pen, and PA7 high from the recorder at rest', () => {
    program(SPIN); setUpPia();
    m.memory.writeByte(PORT_A, 0);
    expect(m.memory.readByte(PORT_A) & 0xA0).toBe(0x80);
  });

  it('leaves an unknown 16K ROM to other machines unless the MO5 is selected', () => {
    const rom = new Uint8Array(0x4000);
    expect(thomsonEntry.detectModelForRom(rom, 'zx48k')).toBeNull();
    expect(thomsonEntry.detectModelForRom(rom, 'mo5')).toBe('mo5');
    expect(thomsonEntry.detectModelForRom(new Uint8Array(0x8000), 'mo5')).toBeNull();
  });

  it('starts at the reset vector of a ROM file it is given, and refuses one of the wrong size', async () => {
    const rom = new Uint8Array(0x4000);
    rom.set([0xF0, 0x12], 0x3FFE);
    expect((await m.services.media.mount(rom, 'mo5.rom')).ok).toBe(true);
    expect(m.cpu.pc).toBe(0xF012);
    expect((await m.services.media.mount(new Uint8Array(0x2000), 'short.rom', 'rom')).ok).toBe(false);
    expect(m.memory.readByte(0xFFFE)).toBe(0xF0);
  });

  it('shows port B at A7C1 in the chip dump, where the crossed selects put it', () => {
    const dump = m.chips().find((c) => c.name === 'pia')!.dump();
    expect(dump).toMatch(/port A \$A7C0/);
    expect(dump).toMatch(/port B \$A7C1/);
  });

  it('goes on exactly the same from a saved state', async () => {
    // Fill the picture from a counter: INC ,X+ ; CMPX #1F40 ; BLO ; LDX #0 ; BRA
    program([0x8E, 0, 0, 0x6C, 0x80, 0x8C, 0x1F, 0x40, 0x25, 0xF9, 0x20, 0xF4]);
    setUpPia();
    m.memory.writeByte(PORT_A, (4 << 1) | 1);
    m.runUntil(7);
    const saved = await m.services.snapshots.save('.thomsonstate');
    const copy = new Mo5Machine();
    copy.loadROM(m.memory.rom);
    expect((await copy.services.snapshots.apply(saved, 'a.thomsonstate')).ok).toBe(true);
    copy.stop();
    m.runUntil(3); copy.runUntil(3);
    expect(copy.cpu.tStates).toBe(m.cpu.tStates);
    expect(copy.memory.ram).toEqual(m.memory.ram);
    expect(copy.pixels).toEqual(m.pixels);
    copy.destroy();
  });
});
