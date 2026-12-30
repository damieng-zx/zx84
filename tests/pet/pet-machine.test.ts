/**
 * The PET's board, against its schematics and the memory map in Commodore's
 * user manual: what answers where, the keyboard, the retrace interrupt, the
 * sound, the 8096's RAM board and the IEEE-488 lines.
 */

import { describe, expect, it } from 'vitest';
import type { PetModel } from '@/machines/pet/models.ts';
import { machine as build } from './firmware.ts';

/** A PET whose firmware has set up its chips. */
function machine(model: PetModel, values: Record<string, unknown> = {}) {
  const m = build(model, undefined, values);
  m.runUntil(2);
  return m;
}

const POKE = (m: ReturnType<typeof machine>, addr: number, v: number) => m.cpu.write(addr, v);
const PEEK = (m: ReturnType<typeof machine>, addr: number) => m.cpu.read(addr);

describe('PET memory', () => {
  it('has nothing above the RAM fitted, and gives the high byte of the address there', () => {
    const m = machine('pet2001', { 'pet-ram': '8k' });
    POKE(m, 0x1FFF, 0x5A);
    POKE(m, 0x2000, 0x5A);
    expect(PEEK(m, 0x1FFF)).toBe(0x5A);
    expect(PEEK(m, 0x2000)).toBe(0x20);
  });

  it('gives only the 2001 the choice of RAM', () => {
    const m = machine('pet3032', { 'pet-ram': '4k' });
    expect(m.memory.ramSize).toBe(0x8000);
  });

  it.each([['pet3032', 0x400], ['pet8032', 0x800]] as const)('repeats the %s screen every %i bytes to $8FFF', (model, size) => {
    const m = machine(model);
    POKE(m, 0x8000, 0x12);
    POKE(m, 0x8FFF, 0x34);
    expect(PEEK(m, 0x8000 + size)).toBe(0x12);
    expect(PEEK(m, 0x8000 + size - 1)).toBe(0x34);
  });

  it('leaves the ROM sockets below BASIC empty, and BASIC 4 fills the one at $B000', () => {
    expect(PEEK(machine('pet3032'), 0xB000)).toBe(0xB0);
    expect(PEEK(machine('pet4032'), 0xB000)).toBe(0x11);
    expect(PEEK(machine('pet4032'), 0xAFFF)).toBe(0xAF);
  });

  it('cannot be written in ROM', () => {
    const m = machine('pet3032');
    POKE(m, 0xC000, 0x99);
    expect(PEEK(m, 0xC000)).toBe(0x11);
  });
});

describe('the 8096 board', () => {
  const board = () => {
    const m = machine('pet8032', { 'pet-64k-board': true });
    m.cpu.setIRQ(false);
    return m;
  };

  it('puts four blocks of RAM under the top half, two at a time', () => {
    const m = board();
    // Blocks 0 and 2, then 1 and 3.
    POKE(m, 0xFFF0, 0x80); POKE(m, 0x9000, 0x10); POKE(m, 0xC000, 0x12);
    POKE(m, 0xFFF0, 0x8C); POKE(m, 0x9000, 0x11); POKE(m, 0xC000, 0x13);
    expect([PEEK(m, 0x9000), PEEK(m, 0xC000)]).toEqual([0x11, 0x13]);
    POKE(m, 0xFFF0, 0x80);
    expect([PEEK(m, 0x9000), PEEK(m, 0xC000)]).toEqual([0x10, 0x12]);
    POKE(m, 0xFFF0, 0x00);
    expect(PEEK(m, 0xC000)).toBe(0x11);           // the ROM again
  });

  it('lets the screen and the I/O show through when told to', () => {
    const m = board();
    POKE(m, 0x8000, 0x41);
    POKE(m, 0xFFF0, 0x80); POKE(m, 0x8000, 0x77);
    expect(PEEK(m, 0x8000)).toBe(0x77);
    POKE(m, 0xFFF0, 0xE0);
    expect(PEEK(m, 0x8000)).toBe(0x41);
    expect(PEEK(m, 0xE811) & 0x3F).toBe(0x3C);    // the control register the firmware set
  });

  it('write-protects each half of the window on its own', () => {
    const m = board();
    POKE(m, 0xFFF0, 0x80); POKE(m, 0x9000, 1); POKE(m, 0xD000, 1);
    POKE(m, 0xFFF0, 0x81); POKE(m, 0x9000, 2); POKE(m, 0xD000, 2);
    expect([PEEK(m, 0x9000), PEEK(m, 0xD000)]).toEqual([1, 2]);
    POKE(m, 0xFFF0, 0x82); POKE(m, 0x9000, 3); POKE(m, 0xD000, 3);
    expect([PEEK(m, 0x9000), PEEK(m, 0xD000)]).toEqual([3, 2]);
  });

  it('is not there on a plain 8032', () => {
    const m = machine('pet8032');
    POKE(m, 0xFFF0, 0x80);
    expect(PEEK(m, 0xC000)).toBe(0x11);
  });
});

describe('PET interrupts', () => {
  it('come once a frame from the retrace: 60.1 Hz without a 6845', () => {
    const m = machine('pet3032');
    const before = m.memory.ram[3], t = m.cpu.tStates;
    m.runUntil(60);
    expect((m.memory.ram[3] - before) & 0xFF).toBe(60);
    // 260 lines of 64 cycles.
    expect(Math.round((m.cpu.tStates - t) / 60)).toBe(16640);
  });
});

describe('the PET keyboard port', () => {
  const read = (m: ReturnType<typeof machine>, row: number) => { POKE(m, 0xE810, row); return PEEK(m, 0xE812); };

  it('reads the keys of the chosen row, low where one is down', () => {
    const m = machine('pet3032');
    m.keyboard.setKey('a', true);                 // row 4, bit 0 on the graphics keyboard
    expect([read(m, 4), read(m, 5)]).toEqual([0xFE, 0xFF]);
  });

  it('has A in another place on the business keyboard', () => {
    const m = machine('pet8032');
    m.keyboard.setKey('a', true);                 // row 3, bit 0
    expect([read(m, 3), read(m, 4)]).toEqual([0xFE, 0xFF]);
  });

  it('selects nothing for rows 10 to 15', () => {
    const m = machine('pet3032');
    for (const name of ['q', 'a', 'z', 'space', 'return']) m.keyboard.setKey(name, true);
    for (let row = 10; row < 16; row++) expect(read(m, row), `row ${row}`).toBe(0xFF);
  });
});

describe('PET sound', () => {
  it('plays the shift register on CB2: eight bits, half as fast as timer 2 counts', () => {
    const m = machine('pet3032');
    // The usual way: POKE 59467,16 : POKE 59466,15 : POKE 59464,rate
    POKE(m, 0xE84B, 0x10); POKE(m, 0xE84A, 0x0F); POKE(m, 0xE848, 140);
    let edges = 0;
    m.via.onCb2Change = () => { edges++; };
    const t = m.cpu.tStates;
    m.runUntil(60);
    const hz = edges / 2 / ((m.cpu.tStates - t) / 1e6);
    // 00001111 is one cycle in eight shifts of 2 × (140 + 2) microseconds.
    expect(hz).toBeCloseTo(1e6 / (8 * 2 * 142), 0);
  });
});

describe('the IEEE-488 port', () => {
  it('reads back the lines it pulls itself', () => {
    const m = machine('pet3032');
    // NRFD out is PB1 and comes back on PB6; ATN is PB2. High is off.
    expect(PEEK(m, 0xE840) & 0x40).toBe(0x40);
    POKE(m, 0xE840, 0x1C);
    expect(PEEK(m, 0xE840) & 0x40).toBe(0);
  });

  it('puts the data from PIA 2 port B on the lines, true low, and reads them on port A', () => {
    const m = machine('pet3032');
    POKE(m, 0xE823, 0x38); POKE(m, 0xE822, 0xFF); POKE(m, 0xE823, 0x3C);   // port B all outputs
    POKE(m, 0xE821, 0x3C);
    POKE(m, 0xE822, 0xA5);
    expect(PEEK(m, 0xE820)).toBe(0xA5);
  });
});

describe('PET snapshots', () => {
  it('bring back a machine that carries on just the same', async () => {
    const values = { 'pet-64k-board': true };
    const a = machine('pet8032', values);
    a.memory.board![0x1234] = 0x99;
    a.runUntil(7);
    const file = await a.services.snapshots.save('.petstate');
    const b = machine('pet8032', values);
    const result = await b.services.media.mount(file, 'x.petstate');
    expect(result.ok, result.message).toBe(true);
    a.runUntil(9); b.runUntil(9);
    expect(b.memory.board![0x1234]).toBe(0x99);
    expect(b.cpu.tStates).toBe(a.cpu.tStates);
    expect(b.memory.ram).toEqual(a.memory.ram);
  });

  it('are refused by a PET with different RAM, which is left alone', async () => {
    const file = await machine('pet2001').services.snapshots.save('.petstate');
    const b = machine('pet2001', { 'pet-ram': '16k' });
    b.memory.ram[0x500] = 0x42;
    const result = await b.services.media.mount(file, 'x.petstate');
    expect(result.ok).toBe(false);
    expect([b.memory.ramSize, b.memory.ram[0x500]]).toEqual([0x4000, 0x42]);
  });
});
