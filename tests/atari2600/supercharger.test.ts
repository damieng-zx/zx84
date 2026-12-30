/**
 * The Starpath Supercharger: its banks, how its RAM is written, and our loader in
 * place of its ROM. Expectations are docs/plans/atari-2600.md §6.5.
 */

import { describe, expect, it } from 'vitest';
import { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';
import { jmp, row } from './program.ts';

const LOAD = 0x2100, HEADER = 0x2000;
/** Bank 3 low and bank 1 high, with the RAM free to be written. */
const USUAL = 0x0B;
const START = 0xF200;

interface Part { control?: number; number?: number; blocks?: number; fill?: number; program?: readonly number[] }

/** One load: every bank full of its own number (or `fill`), and `program`, which
 *  stops by itself unless given, at $F200, in bank 3. */
function part({ control = USUAL, number = 0, blocks = 24, fill, program = jmp(START) }: Part = {}): Uint8Array {
  const out = new Uint8Array(LOAD);
  for (let bank = 0; bank < 3; bank++) out.fill(fill ?? bank + 1, bank * 0x800, (bank + 1) * 0x800);
  out.set(program, 0x1200);
  out.set([START & 0xFF, START >> 8, control, blocks, 0, number], HEADER);
  for (let n = 0; n < 24; n++) out[HEADER + 0x10 + n] = ((n & 7) << 2) | (n >> 3);
  return out;
}

function tape(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.length * LOAD);
  parts.forEach((p, n) => out.set(p, n * LOAD));
  return out;
}

/** Run until the CPU is at `at`. */
function runTo(m: Atari2600Machine, at: number): void {
  for (let n = 0; n < 20_000; n++) {
    if (m.cpu.pc === at) return;
    m.stepInstruction();
  }
  throw new Error(`never got to $${at.toString(16)}`);
}

function boot(image: Uint8Array): Atari2600Machine {
  const m = new Atari2600Machine('atari2600');
  m.fitCartridge(image, 'test');
  m.stop();
  runTo(m, START);
  return m;
}

/** Choose the banks, as a program does. */
function control(m: Atari2600Machine, value: number): void {
  m.memory.readByte(0xF000 + value);
  m.memory.readByte(0xFFF8);
}

/** Put a byte in the latch, and make `changes` - 1 changes of address after it. */
function latch(m: Atari2600Machine, value: number, changes = 5): void {
  m.memory.readByte(0xF000 + value);
  for (let n = 1; n < changes; n++) m.memory.readByte(0x80 + n);
}

describe('banks', () => {
  // [control bits 2-4, the bank in the lower half, and in the upper]
  it.each([
    [0, 3, 'ROM'], [1, 1, 'ROM'], [2, 3, 1], [3, 1, 3], [4, 3, 'ROM'], [5, 2, 'ROM'], [6, 3, 2], [7, 2, 3],
  ])('%i shows %s low and %s high', (bits, lower, upper) => {
    const m = boot(part());
    control(m, bits << 2);
    expect(m.memory.peekByte(0xF500)).toBe(lower);
    if (upper === 'ROM') expect(m.memory.readBlock(0xFFFC, 2), "the loader's reset vector").toEqual(Uint8Array.of(0x10, 0xF8));
    else expect(m.memory.peekByte(0xFD00)).toBe(upper);
  });
});

describe('writing the RAM', () => {
  it('stores the latched byte where the bus is five changes of address later', () => {
    const m = boot(part());
    latch(m, 0x5A);
    m.memory.readByte(0xF700);
    expect(m.memory.peekByte(0xF700)).toBe(0x5A);
    m.memory.readByte(0xF701);
    expect(m.memory.peekByte(0xF701), 'and only there').toBe(3);
  });

  it.each([4, 6])('stores nothing at the address that comes %i changes later', (changes) => {
    const m = boot(part());
    latch(m, 0x5A, changes);
    m.memory.readByte(0xF700);
    expect(m.memory.peekByte(0xF700)).toBe(3);
  });

  it('does not count an address that is put out twice', () => {
    const m = boot(part());
    latch(m, 0x5A);
    m.memory.readByte(0x84);      // the address latch() ended on
    m.memory.readByte(0xF700);
    expect(m.memory.peekByte(0xF700)).toBe(0x5A);
  });

  it('answers the read that stores with the new byte', () => {
    const m = boot(part());
    latch(m, 0x5A);
    expect(m.memory.readByte(0xF700)).toBe(0x5A);
  });

  it('works in the upper half too, but not on the ROM', () => {
    const m = boot(part());
    latch(m, 0x5A);
    m.memory.readByte(0xFA00);
    expect(m.memory.peekByte(0xFA00)).toBe(0x5A);
    control(m, 0x02);             // ROM high, writing on
    const before = m.memory.peekByte(0xFFFC);
    latch(m, 0x5A);
    m.memory.readByte(0xFFFC);
    expect(m.memory.peekByte(0xFFFC)).toBe(before);
  });

  it('needs bit 1 of the control byte', () => {
    const m = boot(part());
    control(m, USUAL & ~2);
    latch(m, 0x5A);
    m.memory.readByte(0xF700);
    expect(m.memory.peekByte(0xF700)).toBe(3);
  });

  it('is called off when the latch goes to the control byte', () => {
    const m = boot(part());
    m.memory.readByte(0xF000 + USUAL);
    m.memory.readByte(0xFFF8);
    for (let n = 1; n < 4; n++) m.memory.readByte(0x80 + n);
    m.memory.readByte(0xF700);
    expect(m.memory.peekByte(0xF700)).toBe(3);
  });

  it('works for the instructions programs use: a latch, NOP, and a read', () => {
    // LDX #$5A, CMP $F000,X, NOP, CMP $F700, then stop
    const program = [0xA2, 0x5A, 0xDD, 0x00, 0xF0, 0xEA, 0xCD, 0x00, 0xF7, ...jmp(START + 9)];
    const m = boot(part({ program }));
    runTo(m, START + 9);
    expect(m.memory.peekByte(0xF700)).toBe(0x5A);
  });
});

describe('the loader', () => {
  it("starts the program with what Starpath's leaves", () => {
    const m = boot(part({ control: 0x19 }));
    const { cpu, riot } = m;
    expect({ x: cpu.x, y: cpu.y, sp: cpu.sp }).toEqual({ x: 0xFF, y: 0, sp: 0xFF });
    expect(riot.ram[0]).toBe(0x19);
    expect(riot.ram.slice(0x01, 0x1E)).toEqual(new Uint8Array(0x1D));
    // LDA $FFF8, JMP start
    expect([...riot.ram.slice(0x7A)]).toEqual([0xAD, 0xF8, 0xFF, 0x4C, START & 0xFF, START >> 8]);
    expect([m.memory.peekByte(0xF500), m.memory.peekByte(0xFD00)], 'banks 3 and 2').toEqual([3, 2]);
  });

  it('puts each block where the header says', () => {
    const image = part();
    image.fill(0x77, 0x000, 0x100);
    // The first block to page 5 of bank 2, and the one that was for there first.
    image[HEADER + 0x10] = (5 << 2) | 1;
    image[HEADER + 0x10 + 13] = 0;
    const m = boot(image);
    control(m, 7 << 2);                       // bank 2 low
    expect(m.memory.peekByte(0xF500)).toBe(0x77);
    expect(m.memory.peekByte(0xF400)).toBe(2);
  });

  /** Ask for the part numbered `number`, as a program does. */
  function ask(m: Atari2600Machine, number: number, entry = 0xF800): void {
    m.riot.ram[0x7A] = number;
    control(m, 0);
    m.cpu.pc = entry;
    m.stepInstruction();
  }

  it('brings in the part asked for, and leaves alone what it does not cover', () => {
    const m = boot(tape(part(), part({ number: 4, blocks: 0 }), part({ number: 5, blocks: 8, fill: 0x55 })));
    ask(m, 5);
    runTo(m, START);
    control(m, 3 << 2);
    expect([m.memory.peekByte(0xF500), m.memory.peekByte(0xFD00)], 'bank 1 is new and bank 3 is not').toEqual([0x55, 3]);
  });

  it('goes back to the first part from $F80A', () => {
    const m = boot(tape(part(), part({ number: 1, fill: 0x55 })));
    ask(m, 1);
    runTo(m, 0x00FA);
    ask(m, 1, 0xF80A);
    runTo(m, START);
    expect(m.memory.cart.banksInUse).toContain('load 1 of 2');
  });

  it('shows a steady red picture when there is no such part', () => {
    const m = boot(part());
    ask(m, 9);
    for (let n = 0; n < 5; n++) m.tick();
    expect(m.linesPerFrame).toBe(262);
    expect(new Set(row(m, 100))).toEqual(new Set([0x44]));
  });

  it('plays on to the next load with the same number when it is switched off and on', () => {
    const m = boot(tape(part(), part({ number: 0 }), part({ number: 3 })));
    const seen = [];
    for (let n = 0; n < 3; n++) {
      seen.push(m.memory.cart.banksInUse.slice(-11));
      m.reset();
      runTo(m, START);
    }
    expect(seen).toEqual(['load 1 of 3', 'load 2 of 3', 'load 1 of 3']);
  });
});

describe('telling it from other cartridges', () => {
  it('goes by the size, for as many loads as there are', () => {
    for (const image of [part(), tape(part(), part(), part(), part())]) {
      const m = boot(image);
      expect(m.cartridgeInfo).toMatchObject({ detected: 'ar', board: 'ar' });
    }
  });
});
