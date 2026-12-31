/**
 * Thomson TO7/70 board tests, with no Thomson ROM: small 6809 programs stand in
 * for it. Expected values come from the machine's technical manual (Oury), as
 * collected in docs/plans/thomson.md, worked out here by hand.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineHost } from '@/machines/machine.ts';
import { thomsonEntry } from '@/machines/thomson/descriptor.ts';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';
import { KEYS, NAMED } from './thomson-support.ts';

/** The MC6846's port control, direction, port, timer control and latch. */
const PCR = 0xE7C1, DDR = 0xE7C2, PORT = 0xE7C3, TCR = 0xE7C5, TIMER = 0xE7C6;
/** The PIA. */
const KEYS_IN = 0xE7C8, PORT_B = 0xE7C9, CONTROL_A = 0xE7CA, CONTROL_B = 0xE7CB;
const LINE = 64;
const PICTURE = 64 * LINE;
const ROW = 44 + 320 + 52;
const at = (x: number, y: number) => (41 + y) * ROW + 44 + x;
const BLACK = 0xFF000000, RED = 0xFF5555FF, GREEN = 0xFF00FF00, BLUE = 0xFFFF5555, WHITE = 0xFFFFFFFF;
const GREY = 0xFFAAAAAA, PINK = 0xFFAAAAFF, ORANGE = 0xFF55AAFF;

let m: To770Machine;
const poke = (a: number, v: number) => m.memory.writeByte(a, v);
const peek = (a: number) => m.memory.readByte(a);

/** Put `code` at 6100 and point every vector there but those given. */
function program(code: readonly number[], vectors: { irq?: number; firq?: number } = {}): void {
  const rom = new Uint8Array(0x1800).fill(0x12);
  const vector = (addr: number, to: number) => rom.set([to >> 8, to & 0xFF], addr - 0xE800);
  vector(0xFFFE, 0x6100);
  vector(0xFFF8, vectors.irq ?? 0x6100);
  vector(0xFFF6, vectors.firq ?? 0x6100);
  m.loadROM(rom);
  m.reset();
  code.forEach((b, i) => poke(0x6100 + i, b));
}
const SPIN = [0x20, 0xFE];

/** The directions the monitor sets: the MC6846's port all outputs but the pen
 *  and the tape, and the PIA's row number, all with data registers selected. */
function setUpPorts(controlA = 0x04, controlB = 0x04): void {
  poke(PCR, 0x30); poke(DDR, 0x7D); poke(PORT, 0x05);
  poke(CONTROL_A, 0); poke(KEYS_IN, 0); poke(CONTROL_A, controlA);
  poke(CONTROL_B, 0); poke(PORT_B, 0x0F); poke(CONTROL_B, controlB);
}

/** Banks of 16K, each full of its own number. */
const banks = (n: number) => Uint8Array.from({ length: n * 0x4000 }, (_, i) => 0xC0 | (i >> 14));

beforeEach(() => { m = new To770Machine(); program(SPIN); });
afterEach(() => m.destroy());

describe('TO7/70 memory', () => {
  /** The manual's bank routine writes these directions over a latch of 0 to 7. */
  function selectBank(direction: number): void {
    poke(CONTROL_B, 0); poke(PORT_B, direction); poke(CONTROL_B, 0x04);
  }

  it('switches only 4000-5FFF with P0 of the MC6846', () => {
    setUpPorts();
    poke(PORT, 0x04); poke(0x4000, 0x11); poke(0x5FFF, 0x12); poke(0x6000, 0x13);
    poke(PORT, 0x05); poke(0x4000, 0x21); poke(0x5FFF, 0x22);
    expect([0x4000, 0x5FFF, 0x6000].map(peek)).toEqual([0x21, 0x22, 0x13]);
    poke(PORT, 0x04);
    expect([0x4000, 0x5FFF, 0x6000].map(peek)).toEqual([0x11, 0x12, 0x13]);
  });

  it('has 64K of RAM with no two places sharing a byte', () => {
    setUpPorts();
    m.memory.ram.fill(0);
    const places: [() => void, number, number][] = [
      [() => poke(PORT, 0x04), 0x4000, 0x6000], [() => poke(PORT, 0x05), 0x4000, 0x6000],
      [() => {}, 0x6000, 0xA000],
      [() => selectBank(0x0F), 0xA000, 0xE000], [() => selectBank(0x17), 0xA000, 0xE000],
    ];
    const each = (visit: (a: number, n: number) => void) => {
      let n = 1;
      for (const [select, from, to] of places) { select(); for (let a = from; a < to; a += 0x800) visit(a, n++); }
      return n - 1;
    };
    expect(each((a, n) => poke(a, n))).toBe(32);
    each((a, n) => expect(peek(a), a.toString(16)).toBe(n));
    expect(m.memory.ram.length).toBe(64 * 1024);
  });

  it.each([[0xE7], [0x67], [0xA7], [0x27], [0x07]])(
    'has no RAM at A000 with port B directions %i: the 64K extension is not fitted', (direction) => {
      setUpPorts();
      selectBank(0x0F); poke(0xA000, 0x55);
      selectBank(direction); poke(0xA000, 0x66);
      expect(peek(0xA000)).toBe(0xFF);
      selectBank(0x0F);
      expect(peek(0xA000)).toBe(0x55);
    });

  it('has no bank selected after a reset', () => {
    setUpPorts();
    poke(0xA000, 0x55);
    m.reset();
    expect(peek(0xA000)).toBe(0xFF);
  });

  it('puts the ROM at E800-FFFF, the MC6846 part first', () => {
    const rom = new Uint8Array(0x1800);
    rom[0] = 0xE8; rom[0x7FF] = 0xEF; rom[0x800] = 0xF0; rom[0x17FF] = 0xFF;
    m.loadROM(rom);
    poke(0xE800, 0);
    expect([0xE7FF, 0xE800, 0xEFFF, 0xF000, 0xFFFF].map(peek)).toEqual([0xFF, 0xE8, 0xEF, 0xF0, 0xFF]);
  });
});

describe('TO7/70 cartridge slot', () => {
  it('reads FF when empty, whatever is written to it', () => {
    poke(0x0000, 0x12); poke(0x3FFF, 0x34);
    expect([peek(0x0000), peek(0x3FFF)]).toEqual([0xFF, 0xFF]);
  });

  it.each([[0x0000, 0], [0x0001, 1], [0x1FFE, 2], [0x1FFF, 3], [0x0ABD, 1]])(
    'a write to %i picks bank %i by its address, not the value', (addr, bank) => {
      m.insertCartridge(banks(4), 'a.m7');
      poke(addr ^ 1, 0);
      poke(addr, 0xFF);
      expect([peek(0x0000), peek(0x3FFF)]).toEqual([0xC0 | bank, 0xC0 | bank]);
    });

  it('stays in its bank for reads and for writes to 2000-3FFF', () => {
    m.insertCartridge(banks(4), 'a.m7');
    peek(0x0003); poke(0x2003, 0); poke(0x3FFF, 0);
    expect(peek(0x0000)).toBe(0xC0);
  });

  it('goes back to bank 0 on a reset', () => {
    m.insertCartridge(banks(4), 'a.m7');
    poke(0x0003, 0);
    m.reset();
    expect(peek(0x0000)).toBe(0xC0);
  });

  it('repeats two banks through four numbers, and 8K through the window', () => {
    m.insertCartridge(banks(2), 'a.m7');
    poke(0x0003, 0); expect(peek(0)).toBe(0xC1);
    poke(0x0002, 0); expect(peek(0)).toBe(0xC0);
    m.insertCartridge(Uint8Array.from({ length: 0x2000 }, (_, i) => i >> 8), 'b.m7');
    expect([0x1FFF, 0x2000, 0x3FFF].map(peek)).toEqual([0x1F, 0x00, 0x1F]);
  });

  it.each([0, 0x10001])('refuses %i bytes and keeps what it has', (size) => {
    m.insertCartridge(banks(1), 'a.m7');
    expect(m.insertCartridge(new Uint8Array(size), 'b.m7')).toBe(false);
    expect([m.services.roms.cartridge.name, peek(0)]).toEqual(['a.m7', 0xC0]);
  });

  it('switches the machine off to change a cartridge: RAM is cleared', () => {
    poke(0x60FE, 0xA5);
    m.insertCartridge(banks(1), 'a.m7');
    expect(peek(0x60FE)).toBe(0);
    poke(0x60FE, 0xA5);
    m.ejectCartridge();
    expect([peek(0x60FE), peek(0)]).toEqual([0, 0xFF]);
  });

  it('takes the BASIC the shell offers unless it is not wanted or the slot is full', () => {
    const slot = m.services.roms.cartridge;
    const settings = (on: boolean) => ({ get: (key: string, fallback: unknown) => key === 'thomson-basic-cartridge' ? on : fallback }) as never;
    m.prepare(settings(false)); slot.insert(banks(1), ''); expect(peek(0)).toBe(0xFF);
    m.prepare(settings(true)); slot.insert(banks(1), ''); expect([peek(0), slot.name]).toEqual([0xC0, '']);
    slot.insert(banks(4).subarray(0x4000), 'game.m7'); expect([peek(0), slot.name]).toEqual([0xC1, 'game.m7']);
    slot.insert(banks(1), ''); expect(peek(0)).toBe(0xC1);
  });
});

describe('TO7/70 picture', () => {
  function cell(addr: number, shape: number, colour: number): void {
    poke(PORT, 0x04); poke(addr, colour);
    poke(PORT, 0x05); poke(addr, shape);
  }

  // Paper in bits 0-2, ink in bits 3-5, then a full-strength bit for each.
  it.each([
    ['full red on full blue', 0b11_001_100, RED, BLUE], ['black on black', 0b11_000_000, BLACK, BLACK],
    ['pastel red on full black', 0b10_001_000, PINK, BLACK], ['full black on pastel red', 0b01_000_001, BLACK, PINK],
    ['pastel white on pastel black', 0b00_111_000, ORANGE, GREY],
  ])('shows %s', (_name, colour, ink, paper) => {
    setUpPorts();
    cell(0x4000, 0b1000_0000, colour);
    m.tick();
    expect([m.gate.pixels32[at(0, 0)], m.gate.pixels32[at(1, 0)]]).toEqual([ink, paper]);
  });

  it.each([[0x14, RED], [0x24, GREEN], [0x44, BLUE], [0x74, WHITE], [0x00, GREY], [0x10, PINK]])(
    'port value %i gives the border its colour', (port, colour) => {
      setUpPorts();
      poke(PORT, port | 1);
      m.tick();
      expect([m.gate.pixels32[0], m.gate.pixels32[at(320, 199)]]).toEqual([colour, colour]);
    });
});

describe('TO7/70 timing and interrupts', () => {
  it.each([['rises as the picture starts', 0x06, PICTURE], ['falls as it ends', 0x04, PICTURE + 200 * LINE]])(
    'the picture signal on CA1 %s', (_what, control, edge) => {
      // LDA E7CA (5, reading in the last); BPL back (3); SPIN
      program([0xB6, 0xE7, 0xCA, 0x2A, 0xFB, ...SPIN]);
      setUpPorts(control);
      m.breakpoints.add(0x6105);
      m.tick();
      expect(m.breakpointHit).toBe(0x6105);
      // Seen between instructions, so up to one loop late, and the loop that
      // finds it runs to its end.
      expect(m.beam().t).toBeGreaterThanOrEqual(edge + 3);
      expect(m.beam().t).toBeLessThanOrEqual(edge + 16);
    });

  /** LDS #9F00; ANDCC #AF; spin. */
  const MAIN = [0x10, 0xCE, 0x9F, 0x00, 0x1C, 0xAF, ...SPIN];
  const install = (to: number, code: readonly number[]) => code.forEach((b, i) => poke(to + i, b));

  it('interrupts every 100,000 cycles with the monitor\'s timer values', () => {
    // INC 7000; LDA E7C0; LDA E7C6; RTI: read the status, then the counter.
    program(MAIN, { irq: 0x6200 });
    install(0x6200, [0x7C, 0x70, 0x00, 0xB6, 0xE7, 0xC0, 0xB6, 0xE7, 0xC6, 0x3B]);
    poke(TCR, 0x46); poke(TIMER, 0x30); poke(TIMER + 1, 0xD3);
    m.runUntil(5);          // 99,840 cycles
    expect(peek(0x7000)).toBe(0);
    m.runUntil(1);
    expect(peek(0x7000)).toBe(1);
    m.runUntil(45);         // 1,018,368 in all
    expect(peek(0x7000)).toBe(10);
  });

  it('counts the cycles between two reads of the timer', () => {
    // LDA E7C7 (5, reading in the last); NOP (2); LDB E7C7 (5); SPIN
    program([0xB6, 0xE7, 0xC7, 0x12, 0xF6, 0xE7, 0xC7, ...SPIN]);
    poke(TCR, 0x02);
    poke(TIMER, 0); poke(TIMER + 1, 200);
    for (let i = 0; i < 3; i++) m.stepInstruction();
    expect(m.cpu.a - m.cpu.b).toBe(7);
  });

  it('follows CP2 for the buzzer', () => {
    setUpPorts();
    m.activity.buzzerEdges = 0;
    poke(PCR, 0x38); poke(PCR, 0x38); poke(PCR, 0x30);
    expect(m.activity.buzzerEdges).toBe(2);
  });
});

describe('TO7/70 keyboard', () => {
  /** Every contact the PIA reports closed: 7 - row on PB0-PB2, and a 0 on port A
   *  for each closed one. */
  function closed(): string[] {
    const out: string[] = [];
    for (let row = 0; row < 8; row++) {
      poke(PORT_B, 7 - row);
      const bits = peek(KEYS_IN);
      for (let col = 0; col < 8; col++) if ((bits & (1 << col)) === 0) out.push(`${row},${col}`);
    }
    return out;
  }
  const press = (code: string, key: string, extra = {}) =>
    m.services.input.keyDown({ code, key, shift: false, ctrl: false, alt: false, ...extra });

  beforeEach(() => setUpPorts());

  it('reports no key with none held', () => { expect(closed()).toEqual([]); });

  it.each(KEYS)('reads row %i, column %i for "%s"', (row, col, ch) => {
    press('', ch);
    expect(closed()).toEqual([`${row},${col}`]);
  });

  it.each(NAMED)('reads row %i, column %i for the host key %s', (row, col, code) => {
    press(code, code);
    expect(closed()).toEqual([`${row},${col}`]);
  });

  it('has no BASIC key', () => {
    press('AltLeft', 'Alt');
    expect(closed()).toEqual([]);
  });

  it('reads several keys of one row at once', () => {
    press('KeyD', 'd'); press('KeyE', 'e');
    expect(closed()).toEqual(['4,3', '4,5']);
  });
});

describe('TO7/70 as a machine', () => {
  it('reads the pen button low with no pen, and the tape high from the recorder at rest', () => {
    setUpPorts();
    expect(peek(PORT) & 0x82).toBe(0x80);
  });

  it('claims only its own 6K ROM away from the TO7/70', () => {
    const rom = new Uint8Array(0x1800);
    expect(['zx48k', 'mo5', 'to770'].map((model) => thomsonEntry.detectModelForRom(rom, model as 'mo5')))
      .toEqual([null, null, 'to770']);
  });

  it('takes a .m7 and a .rom as cartridges, and a 6K .rom with a reset vector as its own', async () => {
    const mount = (data: Uint8Array, name: string) => m.services.media.mount(data, name);
    expect(await mount(banks(1), 'a.m7')).toMatchObject({ ok: true, target: 'cartridge' });
    expect(await mount(banks(4).subarray(0x4000, 0x8000), 'b.rom')).toMatchObject({ ok: true, target: 'cartridge' });
    expect(peek(0)).toBe(0xC1);
    const rom = new Uint8Array(0x1800);
    rom.set([0xF9, 0x8D], 0x17FE);
    expect(await mount(rom, 'to770.rom')).toMatchObject({ ok: true, target: 'rom' });
    expect(m.cpu.pc).toBe(0xF98D);
  });

  it('asks for the other machine when given its cartridge', async () => {
    const requestModel = vi.fn(async () => true);
    const mo5 = new Mo5Machine();
    mo5.attachHost({ requestModel, setStatus: () => {} } as unknown as MachineHost);
    expect(await mo5.services.media.mount(banks(1), 'a.m7')).toMatchObject({ ok: true, replay: true });
    expect(requestModel).toHaveBeenCalledWith('to770', expect.any(String));
    expect(mo5.services.roms.cartridge.name).toBe('');
    mo5.destroy();
    // With no one to ask, it is refused.
    for (const name of ['a.m5', 'a.mo5']) {
      expect(await m.services.media.mount(banks(1), name)).toMatchObject({ ok: false, message: `${name} is a cartridge for the MO5` });
    }
  });

  it('goes on exactly the same from a saved state', async () => {
    // Count timer interrupts into a RAM bank and copy the count to the picture.
    program([0x10, 0xCE, 0x9F, 0x00, 0x1C, 0xAF, 0xB6, 0xE7, 0xC7, 0xB7, 0x40, 0x00, 0x20, 0xF8], { irq: 0x6200 });
    [0x7C, 0xA0, 0x00, 0xB6, 0xE7, 0xC0, 0xB6, 0xE7, 0xC6, 0x3B].forEach((b, i) => poke(0x6200 + i, b));
    m.memory.cartridge.fit(banks(4), 'a.m7');
    setUpPorts();
    poke(PORT, 0x25); poke(0x0002, 0);
    poke(TCR, 0xC6); poke(TIMER, 0x03); poke(TIMER + 1, 0x21);
    m.runUntil(7);
    const saved = await m.services.snapshots.save('.thomsonstate');
    const copy = new To770Machine();
    copy.loadROM(m.memory.rom);
    expect((await copy.services.snapshots.apply(saved, 'a.thomsonstate')).ok).toBe(true);
    copy.stop();
    expect([copy.memory.readByte(0), copy.services.roms.cartridge.name]).toEqual([0xC2, 'a.m7']);
    m.runUntil(3); copy.runUntil(3);
    expect(m.memory.ram[0x8000]).toBeGreaterThan(20);
    expect(copy.cpu.tStates).toBe(m.cpu.tStates);
    expect(copy.memory.ram).toEqual(m.memory.ram);
    expect(copy.pixels).toEqual(m.pixels);
    copy.destroy();
  });
});
