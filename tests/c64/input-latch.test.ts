/**
 * Where in the frame a program sees a key, joystick or mouse button change on
 * the C64 and the C128.
 *
 * On the hardware a finger has nothing to do with the beam, so over many
 * presses a program polling CIA 1 sees them all over the frame. The host here
 * delivers input between frames, and handing it over as it comes put every
 * change on raster line 0. Operation Hanoi hangs on that: its title screen
 * waits for the raster line before the one it saw fire go down on, and for
 * line 0 that is 255, which its interrupt handler always hides.
 */

import { describe, it, expect } from 'vitest';
import { C64Machine } from '@/machines/c64/c64-machine.ts';
import { C64_MOUSE_PORT1 } from '@/machines/c64/services/input.ts';
import { C128Machine } from '@/machines/c128/c128-machine.ts';
import { Asm, OP } from '../snapshot/native-state-helpers.ts';

const AND_ABS = 0x2D;
const INC_ABS = 0xEE;
const CODE = 0x2000;
/** Where the programs leave the raster line (low byte, $D011) and a count. */
const LINE = 0x0340, D011 = 0x0341, COUNT = 0x0342;
/** A PAL frame. */
const LINES = 312;

/** Note the raster line, then count. */
const note = (a: Asm): Asm => a.abs(OP.LDA_ABS, 0xD012).abs(OP.STA_ABS, LINE)
  .abs(OP.LDA_ABS, 0xD011).abs(OP.STA_ABS, D011).abs(INC_ABS, COUNT);

/** Wait for bit 4 of either port to go low (fire on port 1 or 2, or SPACE,
 *  whose column 7 is driven low), note the line, wait for it to go high. */
function pollFire(): Asm {
  const a = new Asm(CODE);
  a.b(OP.SEI, OP.LDA_IMM, 0x80).abs(OP.STA_ABS, 0xDC02);
  a.b(OP.LDA_IMM, 0x7F).abs(OP.STA_ABS, 0xDC00);
  a.label('up').abs(OP.LDA_ABS, 0xDC00).abs(AND_ABS, 0xDC01).b(OP.AND_IMM, 0x10).br(OP.BNE, 'up');
  note(a);
  a.label('down').abs(OP.LDA_ABS, 0xDC00).abs(AND_ABS, 0xDC01).b(OP.AND_IMM, 0x10).br(OP.BEQ, 'down');
  return a.abs(OP.JMP, 'up');
}

/** Look at port 2's fire once a frame, on line 250, and count the frames it is held. */
function pollOnceAFrame(): Asm {
  const a = new Asm(CODE);
  a.b(OP.SEI);
  a.label('wait').abs(OP.LDA_ABS, 0xD012).b(OP.CMP_IMM, 250).br(OP.BNE, 'wait');
  a.abs(OP.LDA_ABS, 0xDC00).b(OP.AND_IMM, 0x10).br(OP.BNE, 'line');
  a.abs(INC_ABS, COUNT);
  a.label('line').abs(OP.LDA_ABS, 0xD012).b(OP.CMP_IMM, 250).br(OP.BEQ, 'line');
  return a.abs(OP.JMP, 'wait');
}

function c64(prog: Asm): C64Machine {
  const m = new C64Machine('c64', null);
  m.reset();
  m.memory.writeByte(0, 0x2F);
  m.memory.writeByte(1, 0x35);                       // RAM and I/O, no ROM
  m.memory.ram.set(prog.assemble(), CODE);
  m.memory.ram[COUNT] = 0;                           // power-on RAM is not clear
  m.cpu.pc = CODE;
  return m;
}

/** A C128 whose Z80 has already handed over to the 8502. */
function c128(prog: Asm): C128Machine {
  const m = new C128Machine(null);
  m.reset();
  m.memory.mmu.write(0, 0x3E);                       // RAM and I/O
  m.memory.ram.set(prog.assemble(), CODE);
  m.memory.ram.set([CODE & 0xFF, CODE >> 8], 0xFFFC);
  m.memory.mmu.write(5, 0xB1);                       // the 8502 runs
  return m;
}

type Machine = C64Machine | C128Machine;

/** The raster line the program saw each of `count` presses on. */
function linesSeen(m: Machine, press: (down: boolean) => void, count = 64): number[] {
  const ram = m.memory.ram, seen: number[] = [];
  for (let k = 0; k < count; k++) {
    const before = ram[COUNT];
    press(true);
    m.tick(); m.tick();
    press(false);
    m.tick(); m.tick();
    expect(ram[COUNT], `press ${k + 1} is seen once`).toBe((before + 1) & 0xFF);
    seen.push(ram[LINE] | ((ram[D011] & 0x80) << 1));
  }
  return seen;
}

/** How many fell in each quarter of the frame. */
function quarters(lines: number[]): number[] {
  const q = [0, 0, 0, 0];
  for (const l of lines) q[Math.floor(l * 4 / LINES)]++;
  return q;
}

/** 64 presses, 16 to a quarter if they fall evenly: at least 6 in each. */
function expectAllOverTheFrame(lines: number[]): void {
  expect(Math.min(...quarters(lines)), `presses per quarter of the frame: ${quarters(lines)}`).toBeGreaterThanOrEqual(6);
}

const stick = (m: Machine) => (down: boolean): void => m.joystickPress('fire', down, 2);
const space = (m: Machine) => (down: boolean): void => m.keyboard.setKey('space', down);

describe('the raster line a program sees input change on', () => {
  it('is anywhere in the frame for a joystick on the C64', () => {
    const m = c64(pollFire());
    m.tick();
    expectAllOverTheFrame(linesSeen(m, stick(m)));
  });

  it('is anywhere in the frame for a key on the C64', () => {
    const m = c64(pollFire());
    m.tick();
    expectAllOverTheFrame(linesSeen(m, space(m)));
  });

  it('is anywhere in the frame for a mouse button on the C64', () => {
    const m = c64(pollFire());
    m.setMousePort(1);
    m.tick();
    expectAllOverTheFrame(linesSeen(m, (down) => m.services.input.mice!.button(0, down, C64_MOUSE_PORT1)));
  });

  it('is anywhere in the frame for RESTORE, which is an NMI', () => {
    const a = new Asm(CODE);
    a.b(OP.SEI).label('stop').abs(OP.JMP, 'stop');
    note(a.label('nmi')).b(OP.RTI);
    const m = c64(a);
    m.memory.ram.set([a.addr('nmi') & 0xFF, a.addr('nmi') >> 8], 0xFFFA);
    m.tick();
    expectAllOverTheFrame(linesSeen(m, (down) => { m.keyboard.restore = down; }));
  });

  it('is anywhere in the frame for a joystick and a key on the C128', () => {
    for (const input of [stick, space]) {
      const m = c128(pollFire());
      m.tick(); m.tick();
      expect(m.cpuIs8502).toBe(true);
      expectAllOverTheFrame(linesSeen(m, input(m)));
    }
  });

  it('is the same again from the same snapshot', async () => {
    const m = c64(pollFire());
    for (let f = 0; f < 5; f++) m.tick();
    const file = await m.services.snapshots.save('.c64state');
    const again = new C64Machine('c64', null);
    const r = await again.services.snapshots.apply(file, 'x.c64state');
    expect(r.ok, r.message).toBe(true);
    expect(linesSeen(again, stick(again), 16)).toEqual(linesSeen(m, stick(m), 16));
  });
});

describe('input held for a short time', () => {
  it('lasts long enough for a program that looks once a frame to see a one-frame tap', () => {
    const m = c64(pollOnceAFrame());
    m.tick();
    const missed: number[] = [];
    for (let k = 0; k < 128; k++) {
      const before = m.memory.ram[COUNT];
      m.joystickPress('fire', true, 2);
      m.tick();
      m.joystickPress('fire', false, 2);
      for (let f = 0; f < 3; f++) m.tick();
      if (m.memory.ram[COUNT] === before) missed.push(k);
    }
    expect(missed, 'taps the program never saw').toEqual([]);
  });

  it('is there from the first line when it is held as the machine comes out of reset', () => {
    const m = c64(pollFire());
    m.keyboard.setKey('space', true);
    m.tick();
    expect(m.memory.ram[COUNT]).toBe(1);
    expect(m.memory.ram[LINE] | ((m.memory.ram[D011] & 0x80) << 1)).toBeLessThan(3);
  });
});
