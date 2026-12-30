/**
 * The Tube ULA, and the boards of the 6502 and Z80 Second Processors.
 *
 * Expected results come from Acorn Application Note 004 (the flags, the status
 * bits, the three interrupts, the two resets, R3 in pairs), the Z80 Second
 * Processor Service Manual (R1 holds 24 bytes), the 6502 Second Processor Service
 * Manual (the boot ROM; 5.3, 7.5.1 and the circuit diagram for its clock and
 * refresh), the Z80 one's (5.3 the ROM's latch, 5.4 its wait state, 5.6 the interrupt's
 * vector, 5.9 its wait for the BBC), Simon Inns's drawing of the 65C102 board, and tests
 * others made on Ferranti chips for what a write to a full register does. The boot ROMs here are our own.
 */

import { describe, it, expect } from 'vitest';
import {
  TubeUla, TUBE_I, TUBE_J, TUBE_M, TUBE_P, TUBE_Q, TUBE_T, TUBE_V,
} from '@/machines/bbc/second-processor/tube-ula.ts';
import { Tube6502 } from '@/machines/bbc/second-processor/tube-6502.ts';
import { TubeZ80 } from '@/machines/bbc/second-processor/tube-z80.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const SET = 0x80;
const AVAILABLE = 0x80;
const ROOM = 0x40;
/** Register numbers. */
const S1 = 0, D1 = 1, S2 = 2, D2 = 3, S3 = 4, D3 = 5, S4 = 6, D4 = 7;

/** A chip, with a count of the NMIs it has raised. */
function chip(flags = 0): { t: TubeUla; nmis: () => number } {
  const t = new TubeUla();
  let nmis = 0;
  t.onNmi = () => { nmis++; };
  if (flags !== 0) t.hostWrite(S1, SET | flags);
  return { t, nmis: () => nmis };
}
/** Take the byte a reset leaves in R3 towards the host. */
const dropDummy = (t: TubeUla): void => { t.hostRead(D3); };

describe('Tube ULA control flags', () => {
  it('sets or clears only the flags named, as bit 7 says', () => {
    const { t } = chip();
    t.hostWrite(S1, 0x92);                       // the application note's example: V and I
    expect(t.hostRead(S1) & 0x3F).toBe(0x12);
    t.hostWrite(S1, SET | TUBE_Q);
    expect(t.hostRead(S1) & 0x3F).toBe(0x13);
    t.hostWrite(S1, 0x12);
    expect(t.hostRead(S1) & 0x3F).toBe(0x01);
  });

  it('shows the flags to the parasite too, but T to neither', () => {
    const { t } = chip(TUBE_T | TUBE_J);
    expect(t.parasiteRead(S1) & 0x3F).toBe(TUBE_J);
    expect(t.hostRead(S1)).toBe(ROOM | TUBE_J);
  });

  it('lets only the host write them', () => {
    const { t } = chip(TUBE_J);
    t.parasiteWrite(S1, 0xFF);
    expect(t.hostRead(S1) & 0x3F).toBe(TUBE_J);
  });

  it.each([S2, S3, S4])('reads the unused bits of status register %i as ones', (reg) => {
    const { t } = chip();
    expect(t.hostRead(reg) & 0x3F).toBe(0x3F);
    expect(t.parasiteRead(reg) & 0x3F).toBe(0x3F);
  });

  it('tells the board when P is set and when it is cleared, once each', () => {
    const { t } = chip();
    const seen: boolean[] = [];
    t.onParasiteReset = (held) => seen.push(held);
    t.hostWrite(S1, SET | TUBE_P);
    t.hostWrite(S1, SET | TUBE_P | TUBE_Q);
    t.hostWrite(S1, TUBE_P);
    expect(seen).toEqual([true, false]);
  });
});

describe('Tube ULA one-byte registers', () => {
  const ways = [
    ['R1 to the parasite', 'hostWrite', 'parasiteRead', 'hostRead', S1],
    ['R2 to the parasite', 'hostWrite', 'parasiteRead', 'hostRead', S2],
    ['R4 to the parasite', 'hostWrite', 'parasiteRead', 'hostRead', S4],
    ['R2 to the host', 'parasiteWrite', 'hostRead', 'parasiteRead', S2],
    ['R4 to the host', 'parasiteWrite', 'hostRead', 'parasiteRead', S4],
  ] as const;

  it.each(ways)('%s: both sides see it fill and empty', (_name, put, take, watch, reg) => {
    const { t } = chip();
    expect([t[take](reg) & AVAILABLE, t[watch](reg) & ROOM]).toEqual([0, ROOM]);
    t[put](reg + 1, 0x5A);
    expect([t[take](reg) & AVAILABLE, t[watch](reg) & ROOM]).toEqual([AVAILABLE, 0]);
    expect(t[take](reg + 1)).toBe(0x5A);
    expect([t[take](reg) & AVAILABLE, t[watch](reg) & ROOM]).toEqual([0, ROOM]);
  });

  it.each(ways)('%s: a second write replaces the first', (_name, put, take, _watch, reg) => {
    const { t } = chip();
    t[put](reg + 1, 1);
    t[put](reg + 1, 2);
    expect(t[take](reg + 1)).toBe(2);
    expect(t[take](reg) & AVAILABLE).toBe(0);
  });
});

describe('Tube ULA R1 to the host', () => {
  it('holds 24 bytes, says it is full at the 24th, and ignores a 25th', () => {
    const { t } = chip();
    for (let i = 0; i < 23; i++) t.parasiteWrite(D1, i);
    expect(t.parasiteRead(S1) & ROOM).toBe(ROOM);
    t.parasiteWrite(D1, 23);
    expect(t.parasiteRead(S1) & ROOM).toBe(0);
    t.parasiteWrite(D1, 99);
    const got: number[] = [];
    while ((t.hostRead(S1) & AVAILABLE) !== 0) got.push(t.hostRead(D1));
    expect(got).toEqual(Array.from({ length: 24 }, (_, i) => i));
  });

  it('keeps its order when it wraps', () => {
    const { t } = chip();
    let next = 0;
    let want = 0;
    for (let round = 0; round < 10; round++) {
      for (let i = 0; i < 17; i++) t.parasiteWrite(D1, next++ & 0xFF);
      for (let i = 0; i < 17; i++) expect(t.hostRead(D1)).toBe(want++ & 0xFF);
    }
  });
});

describe('Tube ULA R3 to the parasite', () => {
  it('looks like one byte when V is clear, but still holds two and ignores a third', () => {
    const { t } = chip();
    t.hostWrite(D3, 1);
    expect(t.hostRead(S3) & ROOM).toBe(0);
    t.hostWrite(D3, 2);
    t.hostWrite(D3, 3);
    expect([t.parasiteRead(D3), t.parasiteRead(D3)]).toEqual([1, 2]);
    expect(t.hostRead(S3) & ROOM).toBe(ROOM);
  });

  it('in pairs, has room until both bytes are in and again only when both are out', () => {
    const { t } = chip(TUBE_V);
    const room = (): number => t.hostRead(S3) & ROOM;
    t.hostWrite(D3, 1);
    expect(room()).toBe(ROOM);
    t.hostWrite(D3, 2);
    expect(room()).toBe(0);
    t.parasiteRead(D3);
    expect(room()).toBe(0);
    t.parasiteRead(D3);
    expect(room()).toBe(ROOM);
  });
});

describe('Tube ULA R3 to the host', () => {
  it('in pairs, is available from the second byte in to the second byte out', () => {
    const { t } = chip(TUBE_V);
    dropDummy(t);
    const available = (): number => t.hostRead(S3) & AVAILABLE;
    t.parasiteWrite(D3, 1);
    expect(available()).toBe(0);
    t.parasiteWrite(D3, 2);
    expect(available()).toBe(AVAILABLE);
    expect(t.hostRead(D3)).toBe(1);
    expect(available()).toBe(AVAILABLE);
    expect(t.hostRead(D3)).toBe(2);
    expect(available()).toBe(0);
  });
});

describe('Tube ULA interrupts', () => {
  it('raises the host\'s IRQ for R4 only while Q is set', () => {
    const { t } = chip();
    t.parasiteWrite(D4, 1);
    expect(t.hostIrq).toBe(false);
    t.hostWrite(S1, SET | TUBE_Q);
    expect(t.hostIrq).toBe(true);
    t.hostRead(D4);
    expect(t.hostIrq).toBe(false);
  });

  it.each([[TUBE_I, D1, TUBE_J], [TUBE_J, D4, TUBE_I]])('raises the parasite\'s IRQ with flag %i for register %i alone', (flag, data, other) => {
    const { t } = chip(other);
    t.hostWrite(data, 1);
    expect(t.irq).toBe(false);
    t.hostWrite(S1, SET | flag);
    expect(t.irq).toBe(true);
    t.parasiteRead(data);
    expect(t.irq).toBe(false);
  });

  it('keeps the parasite\'s IRQ while either of two causes stands', () => {
    const { t } = chip(TUBE_I | TUBE_J);
    t.hostWrite(D1, 1);
    t.hostWrite(D4, 1);
    t.parasiteRead(D1);
    expect(t.irq).toBe(true);
    t.parasiteRead(D4);
    expect(t.irq).toBe(false);
  });

  it('raises no NMI when M is set after a reset, because of the byte left in R3', () => {
    const { t, nmis } = chip(TUBE_M);
    expect(t.nmi).toBe(false);
    dropDummy(t);
    expect([t.nmi, nmis()]).toEqual([true, 1]);
  });

  it('raises an NMI for each byte from the host, dropping the line between them', () => {
    const { t, nmis } = chip(TUBE_M);
    t.hostWrite(D3, 1);
    expect(t.nmi).toBe(true);
    t.parasiteRead(D3);
    expect(t.nmi).toBe(false);
    t.hostWrite(D3, 2);
    expect(nmis()).toBe(2);
  });

  it('in pairs, waits for the second byte and holds until both are taken', () => {
    const { t, nmis } = chip(TUBE_M | TUBE_V);
    t.hostWrite(D3, 1);
    expect(nmis()).toBe(0);
    t.hostWrite(D3, 2);
    t.parasiteRead(D3);
    expect(t.nmi).toBe(true);
    t.parasiteRead(D3);
    expect([t.nmi, nmis()]).toEqual([false, 1]);
  });

  it('raises an NMI when the host has emptied R3', () => {
    const { t, nmis } = chip(TUBE_M);
    dropDummy(t);
    t.parasiteWrite(D3, 7);
    expect(t.nmi).toBe(false);
    t.hostRead(D3);
    expect(nmis()).toBe(2);
  });

  it('shows the parasite the NMI\'s condition in R3\'s bit 7, whatever M says', () => {
    const { t } = chip();
    expect(t.parasiteRead(S3) & AVAILABLE).toBe(0);
    dropDummy(t);
    expect(t.parasiteRead(S3) & AVAILABLE).toBe(AVAILABLE);   // no data, but nothing for the host
    expect(t.nmi).toBe(false);
  });
});

describe('Tube ULA resets', () => {
  /** Every register full, and every flag but P and T set. */
  function loaded(): TubeUla {
    const { t } = chip(TUBE_Q | TUBE_I | TUBE_J | TUBE_M | TUBE_V);
    for (const reg of [D1, D2, D3, D3, D4]) { t.hostWrite(reg, 0xAA); t.parasiteWrite(reg, 0xBB); }
    return t;
  }
  const allButDummy = { toParasite: [0, 0, 0, 0], toHost: [0, 0, 1, 0] };

  it('T empties the registers but for one byte in R3, and leaves the flags', () => {
    const t = loaded();
    t.hostWrite(S1, SET | TUBE_T);
    expect(t.waiting()).toEqual(allButDummy);
    expect(t.hostRead(S1) & 0x3F).toBe(TUBE_Q | TUBE_I | TUBE_J | TUBE_M | TUBE_V);
    expect([t.irq, t.nmi, t.hostIrq]).toEqual([false, false, false]);
  });

  it('T has to be cleared before it works again', () => {
    const t = loaded();
    t.hostWrite(S1, SET | TUBE_T);
    t.hostWrite(D2, 1);
    t.hostWrite(S1, SET | TUBE_T);
    expect(t.waiting().toParasite[1]).toBe(1);
    t.hostWrite(S1, TUBE_T);
    t.hostWrite(S1, SET | TUBE_T);
    expect(t.waiting().toParasite[1]).toBe(0);
  });

  it('the reset line clears the flags as well', () => {
    const t = loaded();
    t.reset();
    expect(t.waiting()).toEqual(allButDummy);
    expect(t.hostRead(S1)).toBe(ROOM);
  });
});

// ── The board ──────────────────────────────────────────────────────────────

/** A board whose ROM is `code` at &F800, with NMI, reset and IRQ vectors. */
function board(code: number[], { nmi = 0x0300, irq = 0x0400 } = {}): Tube6502 {
  const rom = new Uint8Array(0x1000);
  rom.set(code, 0x800);
  rom.set([nmi & 0xFF, nmi >> 8, 0x00, 0xF8, irq & 0xFF, irq >> 8], 0xFFA);
  return new Tube6502(rom);
}
const JMP_SELF = [0x4C, 0x00, 0xF8];

/** A board out of its ROM, with `code` over and over from &0400 to &EFFF. */
function running(kind: '6502' | '65c102', code: number[]): Tube6502 {
  const b = new Tube6502(new Uint8Array(0x1000), kind);
  b.romIn = false;
  b.ram.set([0xAD, 0xF8, 0xFE, 0x4C, 0x00, 0x04], 0x0200);
  for (let at = 0x0400; at + code.length < 0xF000; at += code.length) b.ram.set(code, at);
  b.cpu.pc = 0x0200;
  // The loop from the Tube access on is at full speed.
  (b as unknown as { cycle: number }).cycle = 4;
  b.run(1000);
  return b;
}
/** MHz of the CPU's own cycles, over 20 ms. */
function speed(b: Tube6502): number {
  const start = b.cpu.tStates;
  b.run(40_000);
  return (b.cpu.tStates - start) / 20_000;
}

describe('6502 Second Processor board', () => {
  it('starts from its ROM at 3/16 MHz: 3 cycles for 32 of the BBC\'s, less one in 40 for refresh', () => {
    const b = board(JMP_SELF);
    b.run(32 * 1000);
    expect(Math.abs(b.cpu.tStates - 3000 * 39 / 40)).toBeLessThanOrEqual(3);
    expect(b.romIn).toBe(true);
  });

  it('writes to the RAM under the ROM, and takes the ROM out at the first Tube access', () => {
    // LDA #&EA:STA &F900 : LDX &F900 : JMP &0200, where RAM has LDA &FEF8:LDY &F900:JMP &0206
    const b = board([0xA9, 0xEA, 0x8D, 0x00, 0xF9, 0xAE, 0x00, 0xF9, 0x4C, 0x00, 0x02]);
    b.ram.set([0xAD, 0xF8, 0xFE, 0xAC, 0x00, 0xF9, 0x4C, 0x06, 0x02], 0x0200);
    b.run(1000);
    expect([b.cpu.x, b.cpu.y]).toEqual([0x00, 0xEA]);   // the ROM's byte, then the RAM's
    expect(b.romIn).toBe(false);
  });

  it('has its ROM all over the top 32K', () => {
    // LDA &8FFA: the NMI vector's low byte, at &FFFA
    const b = board([0xAD, 0xFA, 0x8F, ...JMP_SELF], { nmi: 0x0347 });
    b.run(100);
    expect(b.cpu.a).toBe(0x47);
  });

  it('has GTE\'s 65C02, to which Rockwell\'s bit instructions are NOPs', () => {
    // LDA #&FF : STA &70 : RMB0 &70 (a NOP, then BVS, not taken) : self
    const code = [0xA9, 0xFF, 0x85, 0x70, 0x07, 0x70, 0x02, 0x4C, 0x07, 0xF8];
    const b = board(code);
    b.run(1000);
    expect([b.ram[0x70], b.cpu.pc]).toEqual([0xFF, 0xF807]);
  });

  // 12 MHz: a cycle of the CPU's is 4, one that writes is 5.
  it('runs LDA &70 at 2.925 MHz: one cycle in 40 is refresh', () => {
    expect(speed(running('6502', [0xA5, 0x70]))).toBeCloseTo(3 * 39 / 40, 3);
  });
  it('runs STA &70 at 2.705 MHz: 13 of them and a refresh take 13 * 13 + 4', () => {
    expect(speed(running('6502', [0x85, 0x70]))).toBeCloseTo(12 * 39 / 173, 3);
  });
  it('waits for an opcode fetch to refresh, and then counts from there', () => {
    // INC &0070, 6 cycles: the fetch comes 4, 3, 2 and 1 cycles after the counter asks,
    // which then takes 44, 44, 44 and 40 to ask again. So 28 INCs take 172 cycles.
    expect(speed(running('6502', [0xEE, 0x70, 0x00]))).toBeCloseTo(12 * 168 / (172 * 4 + 28), 3);
  });

  it('keeps time however the BBC\'s is dealt out', () => {
    const [a, b] = [running('6502', [0x85, 0x70]), running('6502', [0x85, 0x70])];
    let host = 0;
    for (let i = 0; host < 50_000; i++) { const n = 2 + (i % 6); a.run(n); host += n; }
    b.run(host);
    expect([a.cpu.pc, a.cpu.tStates]).toEqual([b.cpu.pc, b.cpu.tStates]);
  });

  it('is held by P, and starts again from the ROM when let go', () => {
    const b = board(JMP_SELF);
    b.ram.set([0xAD, 0xF8, 0xFE, 0x4C, 0x03, 0x02], 0x0200);
    b.cpu.pc = 0x0200;
    b.run(200);
    b.tube.hostWrite(S1, SET | TUBE_P);
    const stopped = b.cpu.pc;
    b.run(1000);
    expect(b.cpu.pc).toBe(stopped);
    b.tube.hostWrite(S1, TUBE_P);
    expect([b.cpu.pc, b.romIn]).toEqual([0xF800, true]);
  });

  it('keeps its RAM through the BBC\'s reset', () => {
    const b = board(JMP_SELF);
    b.ram[0x0800] = 0x0D;
    b.reset();
    expect([b.ram[0x0800], b.romIn, b.cpu.pc]).toEqual([0x0D, true, 0xF800]);
  });

  /** A board out of its ROM, in a loop, whose NMI handler takes a byte from R3
   *  and stores it at &1000 up. */
  function receiver(): Tube6502 {
    const b = board(JMP_SELF);
    // PHA : LDA &FEFD : STA (&80) : INC &80 : BNE +2 : INC &81 : PLA : RTI
    b.ram.set([0x48, 0xAD, 0xFD, 0xFE, 0x92, 0x80, 0xE6, 0x80, 0xD0, 0x02, 0xE6, 0x81, 0x68, 0x40], 0x0300);
    b.ram.set([0x00, 0x03], 0xFFFA);
    b.ram.set([0x00, 0x10], 0x80);
    b.ram.set([0xAD, 0xF8, 0xFE, 0x4C, 0x03, 0x02], 0x0200);
    b.cpu.pc = 0x0200;
    b.run(200);
    b.tube.hostWrite(S1, SET | TUBE_M);
    return b;
  }

  // AN 004's table of transfers: a byte every 24 µs to an NMI routine, or 256 of them
  // every 10 µs to a polling loop.
  it('loses nothing of 16K sent a byte every 24 µs to an NMI routine', () => {
    const b = receiver();
    for (let i = 0; i < 0x4000; i++) {
      b.hostWrite(D3, (i * 7) & 0xFF, 3);
      for (const n of [4, 2, 5, 2, 4, 3, 6, 7, 5, 4, 6]) b.run(n);   // 48 cycles
    }
    b.run(100);
    const wrong = Array.from({ length: 0x4000 }, (_, i) => i).filter(i => b.ram[0x1000 + i] !== ((i * 7) & 0xFF));
    expect(wrong).toEqual([]);
  });

  it('loses nothing of 256 bytes sent every 10 µs to a polling loop', () => {
    const b = board(JMP_SELF);
    // LDA &FEF8 : LDY #0 : loop LDA &FEFC : BPL loop : LDA &FEFD : STA &1000,Y : INY : BNE loop : self
    b.ram.set([0xAD, 0xF8, 0xFE, 0xA0, 0x00, 0xAD, 0xFC, 0xFE, 0x10, 0xFB, 0xAD, 0xFD, 0xFE,
      0x99, 0x00, 0x10, 0xC8, 0xD0, 0xF2, 0x4C, 0x13, 0x02], 0x0200);
    b.cpu.pc = 0x0200;
    b.run(400);
    for (let i = 0; i < 0x100; i++) {
      b.hostWrite(D3, (i * 7) & 0xFF, 3);
      for (const n of [4, 2, 5, 2, 4, 3]) b.run(n);   // 20 cycles
    }
    b.run(100);
    expect(Array.from(b.ram.subarray(0x1000, 0x1100))).toEqual(Array.from({ length: 0x100 }, (_, i) => (i * 7) & 0xFF));
  });

  it('carries on from a snapshot taken in the middle of a transfer', () => {
    const a = receiver();
    const send = (b: Tube6502, from: number, to: number): void => {
      for (let i = from; i < to; i++) { b.tube.hostWrite(D3, i); b.run(20); }
    };
    send(a, 0, 50);
    a.tube.hostWrite(D3, 50);                    // taken by the NMI after the snapshot
    a.tube.hostWrite(D2, 0x42);
    for (let i = 0; i < 9; i++) a.tube.parasiteWrite(D1, i);
    a.run(1);
    const w = new StateWriter();
    a.saveState(w);
    const b = board(JMP_SELF);
    b.loadState(new StateReader(w.finish()));
    b.run(19);
    send(b, 51, 100);
    b.run(100);
    expect(Array.from(b.ram.subarray(0x1000, 0x1000 + 100))).toEqual(Array.from({ length: 100 }, (_, i) => i));
    expect(b.tube.waiting()).toEqual({ toParasite: [0, 1, 0, 0], toHost: [9, 0, 1, 0] });
    expect(b.tube.hostRead(D1)).toBe(0);
    expect(b.tube.parasiteRead(D2)).toBe(0x42);
  });
});

/** A Z80 board: `rom` at &0000 of its ROM, `nmi` at &0066, `ram` pieces by address. */
function z80Board(rom: number[], ram: Record<number, number[]> = {}, nmi: number[] = []): TubeZ80 {
  const image = new Uint8Array(0x1000);
  image.set(rom, 0);
  image.set(nmi, 0x66);
  const b = new TubeZ80(image);
  for (const [at, bytes] of Object.entries(ram)) b.ram.set(bytes, Number(at));
  return b;
}
const JR_SELF = [0x18, 0xFE];
const jp = (to: number): number[] => [0xC3, to & 0xFF, to >> 8];

describe('65C102 Co-Processor board', () => {
  it('waits a cycle for each read of its ROM, at 4 MHz', () => {
    // JMP &F800: three reads, so 6 cycles, less one in 64
    const rom = new Uint8Array(0x1000);
    rom.set(JMP_SELF, 0x800);
    rom.set([0x00, 0xF8], 0xFFC);
    const b = new Tube6502(rom, '65c102');
    b.run(2_000_000);
    expect(Math.abs(b.cpu.tStates / (4_000_000 * 63 / 64) - 0.5)).toBeLessThan(0.0001);
  });

  it('has Rockwell\'s 65C102, with its bit instructions', () => {
    // LDA #&FF : STA &70 : RMB0 &70 : self
    const rom = new Uint8Array(0x1000);
    rom.set([0xA9, 0xFF, 0x85, 0x70, 0x07, 0x70, 0x4C, 0x06, 0xF8], 0x800);
    rom.set([0x00, 0xF8], 0xFFC);
    const b = new Tube6502(rom, '65c102');
    b.run(100);
    expect(b.ram[0x70]).toBe(0xFE);
  });

  it('loses its ROM to a read of the Tube, not to a write', () => {
    // STA &FEF8 : LDA &FEF8 : self
    const rom = new Uint8Array(0x1000);
    rom.set([0x8D, 0xF8, 0xFE, 0xAD, 0xF8, 0xFE, 0x4C, 0x06, 0xF8], 0x800);
    rom.set([0x00, 0xF8], 0xFFC);
    const b = new Tube6502(rom, '65c102');
    b.ram.set([0x4C, 0x06, 0xF8], 0xF806);
    while (b.cpu.pc < 0xF803) b.run(1);
    expect(b.romIn).toBe(true);
    b.run(20);
    expect([b.romIn, b.cpu.pc]).toEqual([false, 0xF806]);
  });

  it.each([['LDA &70', [0xA5, 0x70]], ['STA &70', [0x85, 0x70]], ['INC &0070', [0xEE, 0x70, 0x00]]])(
    'runs %s at 3.9375 MHz: one cycle in 64 is refresh, however late, and writes are not held',
    (_name, code) => {
      expect(speed(running('65c102', code))).toBeCloseTo(4 * 63 / 64, 3);
    });
});

/** The private clocks, for the time each side has had. */
interface Clocks { behind: number; refreshIn: number }
const clocks = (b: Tube6502 | TubeZ80): Clocks => b as unknown as Clocks;

describe('both sides at the chip at once', () => {
  /** For every way the BBC's cycles can fall against a loop of the board's that is
   *  `phases` of them round: the BBC reads R1's status once, in the last cycle of a
   *  four-cycle instruction. How long that put the board back, in its own crystal's
   *  cycles, `perCycle` to one of its CPU's. */
  function heldBy(make: () => Tube6502 | TubeZ80, phases: number, perCycle: number): number[] {
    return Array.from({ length: phases }, (_, wait) => {
      const [met, alone] = [make(), make()];
      for (const b of [met, alone]) {
        clocks(b).refreshIn = 1e6;
        b.run(200 + wait);
      }
      met.hostRead(S1, 3);
      for (const b of [met, alone]) { b.run(4); b.run(20); }
      // What an instruction was held for has gone from `behind` and not into the count.
      const time = (b: Tube6502 | TubeZ80): number => b.cpu.tStates * perCycle + clocks(b).behind;
      return time(alone) - time(met);
    });
  }
  const POLL = [0xAD, 0xF8, 0xFE, 0x4C, 0x00, 0x04];   // LDA &FEF8 : JMP, 7 cycles

  function polling(kind: '6502' | '65c102'): Tube6502 {
    const b = running(kind, [0xEA]);
    b.ram.set(POLL, 0x0400);
    b.cpu.pc = 0x0400;
    return b;
  }

  it('stops the 3 MHz 6502 from when both are there until the BBC has gone', () => {
    // Its cycle is 4 of the crystal's and the BBC's is 6. Ending 2, 4 or 6 after the
    // 6502's began, the BBC's holds it for that long; ending 8 after, for all its 6.
    expect(heldBy(() => polling('6502'), 14, 4).filter(n => n !== 0).sort()).toEqual([2, 4, 6, 6]);
  });

  it('never stops the 65C102', () => {
    expect(heldBy(() => polling('65c102'), 7, 4)).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it('has the Z80 wait only when the BBC was there first', () => {
    // IN A,(0) : JR, 23 cycles. WAIT is looked at a cycle and a half after the port is on
    // the bus, so the BBC's cycle is gone by then, or costs one more or two.
    const make = (): TubeZ80 => z80Board(jp(0x9000), { 0x9000: [0xDB, 0x00, 0x18, 0xFC] });
    expect(heldBy(make, 23, 2).filter(n => n !== 0).sort()).toEqual([2, 4]);
  });

  // The BBC writes R1 in the fourth cycle of an instruction, and the board reads R1's status
  // over and over. Times are in the board's crystal cycles from the start of that instruction.
  // `reads` is when the read begins, after `at` of the board's own cycles since its reset, and
  // `sees` whether one that begins then finds the byte.
  const LDA_IND_Y = [0xB1, 0x80, 0x4C, 0x00, 0x04];   // LDA (&80),Y : JMP, 8 cycles, to &FEF8
  const later = (kind: '6502' | '65c102'): Tube6502 => {
    const b = running(kind, [0xEA]);
    b.ram.set(LDA_IND_Y, 0x0400);
    b.ram.set([0xF8, 0xFE], 0x80);
    b.cpu.pc = 0x0400;
    b.cpu.y = 0;
    return b;
  };
  it.each<[string, () => Tube6502 | TubeZ80, number, (at: number) => number, (from: number) => boolean]>([
    // The BBC is there from 18 to 24, and goes first if they meet at all.
    ['the 6502, in LDA &FEF8', () => polling('6502'), 4, at => at * 4 + 12, from => from + 4 > 18],
    ['the 6502, in LDA (&80),Y', () => later('6502'), 4, at => at * 4 + 16, from => from + 4 > 18],
    // From 24 to 32, and nothing waits: the byte is there as the BBC's cycle ends.
    ['the 65C102, in LDA &FEF8', () => polling('65c102'), 4, at => at * 4 + 12, from => from + 4 >= 32],
    ['the 65C102, in LDA (&80),Y', () => later('65c102'), 4, at => at * 4 + 16, from => from + 4 >= 32],
    // From 18 to 24, in half cycles. The core reads two cycles after the port is on the bus.
    ['the Z80, in IN A,(0)', () => z80Board(jp(0x9000), { 0x9000: [0xDB, 0x00, 0x18, 0xFC] }), 2,
      at => at * 2 - 4, from => from >= 18],
  ])('shows a byte of the BBC\'s in its turn to %s', (_name, make, perCycle, reads, sees) => {
    let [before, after] = [0, 0];
    for (let wait = 0; wait < 84; wait++) {
      const b = make();
      clocks(b).refreshIn = 1e6;
      b.run(200 + wait);
      const { tube } = b;
      const start = b.cpu.tStates * perCycle + clocks(b).behind;
      const read = tube.parasiteRead.bind(tube);
      const wrong: number[] = [];
      tube.parasiteRead = (reg) => {
        const from = reads(b.cpu.tStates) - start;
        const value = read(reg);
        const seen = (value & AVAILABLE) !== 0;
        if (seen !== sees(from)) wrong.push(from);
        if (seen) after++; else before++;
        return value;
      };
      b.hostWrite(D1, 1, 3);
      b.run(4);
      b.run(6);
      expect(wrong).toEqual([]);
    }
    expect([before > 20, after > 20]).toEqual([true, true]);
  });

  it('carries on the same from a snapshot between any two of the BBC\'s instructions', () => {
    for (const make of [() => polling('6502'), () => polling('65c102'),
      () => z80Board(jp(0x9000), { 0x9000: [0xDB, 0x00, 0x18, 0xFC] })]) {
      const a = make();
      const b = make();
      for (let i = 0; i < 60; i++) {
        for (const board of i < 30 ? [a] : [a, b]) { board.hostRead(S1, 3); board.run(4 + (i % 3)); }
        if (i !== 29) continue;
        const w = new StateWriter();
        a.saveState(w);
        b.loadState(new StateReader(w.finish()));
      }
      expect([b.cpu.pc, clocks(b).behind]).toEqual([a.cpu.pc, clocks(a).behind]);
    }
  });
});

describe('Z80 Second Processor board', () => {
  it('runs from its ROM after a reset, with a wait state on each read of it', () => {
    // LD A,(&0000): 13 cycles, and four reads.
    const b = z80Board([0x3A, 0x00, 0x00, ...JR_SELF], { 0x0000: [0x99] });
    b.run(3);                                    // 9 cycles, and it is begun
    expect(b.cpu.a).toBe(0x3A);                  // the ROM's byte, not the RAM's
    expect(b.cpu.tStates).toBe(13 + 4);          // three of the instruction, one of data
  });

  it('writes to the RAM under the ROM, and loses the ROM on a fetch from &8000 up', () => {
    // LD A,&5A : LD (&0010),A : LD A,(&0010) : LD B,A : JP &8000
    const b = z80Board(
      [0x3E, 0x5A, 0x32, 0x10, 0x00, 0x3A, 0x10, 0x00, 0x47, ...jp(0x8000)],
      { 0x8000: [0x3A, 0x10, 0x00, ...JR_SELF] },
    );
    b.run(100);
    expect([b.cpu.b, b.cpu.a, b.romIn]).toEqual([0x00, 0x5A, false]);
  });

  it('keeps the ROM for a jump below &8000, and its RAM then runs without waits', () => {
    const low = z80Board(jp(0x7000), { 0x7000: JR_SELF });
    low.run(50);
    expect(low.romIn).toBe(true);
    const high = z80Board(jp(0x8000), { 0x8000: jp(0x7000), 0x7000: JR_SELF });
    high.run(50);
    expect(high.romIn).toBe(false);
    const start = high.cpu.tStates;
    high.run(2_000_000);                         // a second: 6 MHz to within one JR of 12
    expect(Math.abs(high.cpu.tStates - start - 6_000_000)).toBeLessThan(12);
  });

  /** Out of its ROM and looping at &9000, with an NMI handler at &9100 that takes
   *  a byte from R3 and stores it at (HL), HL going up. */
  function receiver(): TubeZ80 {
    const b = z80Board(jp(0x9000), {
      0x0066: [0xAA, 0xBB, 0xCC],                // what CP/M keeps there
      0x9000: [0x31, 0x00, 0xF0, 0x21, 0x00, 0xA0, ...JR_SELF],
      0x9100: [0xF5, 0xDB, 0x05, 0x77, 0x23, 0xF1, 0xED, 0x45],   // PUSH AF:IN A,(5):LD (HL),A:INC HL:POP AF:RETN
    }, jp(0x9100));
    b.run(100);
    b.tube.hostWrite(S1, SET | TUBE_M);
    return b;
  }

  it('takes an NMI\'s jump from the ROM and leaves the RAM at &0066 alone', () => {
    const b = receiver();
    b.tube.hostWrite(D3, 0x42);
    b.run(60);
    expect(b.ram[0xA000]).toBe(0x42);
    expect(b.romIn).toBe(false);
    expect(Array.from(b.ram.subarray(0x66, 0x69))).toEqual([0xAA, 0xBB, 0xCC]);
    b.run(100);
    expect(b.cpu.hl).toBe(0xA001);               // taken once
  });

  /** The BBC sends `count` bytes, one every `gap` cycles, as in AN 004's table of
   *  transfers. Which of them did not arrive at &A000 up. */
  function lost(b: TubeZ80, count: number, gap: number): number[] {
    for (let i = 0; i < count; i++) {
      b.tube.hostWrite(D3, (i * 7) & 0xFF);
      for (let t = 0; t < gap; t += 4) b.run(4);
    }
    b.run(100);
    return Array.from({ length: count }, (_, i) => i).filter(i => b.ram[0xA000 + i] !== ((i * 7) & 0xFF));
  }

  it('loses nothing of 16K sent a byte every 24 µs to an NMI routine', () => {
    expect(lost(receiver(), 0x4000, 48)).toEqual([]);
  });

  it('loses nothing of 256 bytes sent every 10 µs to a polling loop', () => {
    // LD BC,&0005 : LD HL,&A000 : loop IN A,(4) : OR A : JP P,loop : INI : JP NZ,loop
    const b = z80Board(jp(0x9000), {
      0x9000: [0x01, 0x05, 0x00, 0x21, 0x00, 0xA0,
        0xDB, 0x04, 0xB7, 0xF2, 0x06, 0x90, 0xED, 0xA2, 0xC2, 0x06, 0x90, ...JR_SELF],
    });
    b.tube.parasiteRead(D3);                     // the byte a reset leaves is the other way
    b.run(100);
    expect(lost(b, 0x100, 20)).toEqual([]);
  });

  it('finds an interrupt\'s handler at &FFFE, once interrupts are on, and again while the cause stands', () => {
    // LD SP,&F000 : LD A,&FF : LD I,A : IM 2 : NOPs : EI : loop
    const b = z80Board(jp(0x9000), {
      0x9000: [0x31, 0x00, 0xF0, 0x3E, 0xFF, 0xED, 0x47, 0xED, 0x5E, ...new Array<number>(40).fill(0), 0xFB, ...JR_SELF],
      0x9200: [0x04, 0xFB, 0xC9],                // INC B : EI : RET
      0xFFFE: [0x00, 0x92],
    });
    b.cpu.b = 0;
    b.tube.hostWrite(S1, SET | TUBE_I);
    b.tube.hostWrite(D1, 1);
    b.run(40);
    expect(b.cpu.b).toBe(0);                     // still in the NOPs, interrupts off
    b.run(200);
    const taken = b.cpu.b;
    expect(taken).toBeGreaterThan(1);
    b.tube.parasiteRead(D1);
    b.run(20);
    const after = b.cpu.b;
    b.run(500);
    expect(b.cpu.b).toBe(after);
  });

  it('answers every port, repeating every eight', () => {
    // IN A,(&F3) reads R2's data, as port 3 does; OUT (&0B),A writes it.
    const b = z80Board(jp(0x9000), { 0x9000: [0xDB, 0xF3, 0xD3, 0x0B, ...JR_SELF] });
    b.tube.hostWrite(D2, 0x37);
    b.run(60);
    expect(b.tube.hostRead(D2)).toBe(0x37);
  });

  it('starts from the ROM again after a reset or P, with its RAM as it was', () => {
    const b = receiver();
    b.ram[0x0100] = 0xC9;
    b.reset();
    expect([b.cpu.pc, b.romIn, b.ram[0x0100]]).toEqual([0, true, 0xC9]);
    b.run(100);
    b.tube.hostWrite(S1, SET | TUBE_P);
    const stopped = b.cpu.pc;
    b.run(1000);
    expect(b.cpu.pc).toBe(stopped);
    b.tube.hostWrite(S1, TUBE_P);
    expect([b.cpu.pc, b.romIn]).toEqual([0, true]);
  });

  it('carries on from a snapshot with an NMI not yet taken', () => {
    const a = receiver();
    a.tube.hostWrite(D3, 0x42);
    const w = new StateWriter();
    a.saveState(w);
    const b = z80Board(jp(0x9000), {}, jp(0x9100));
    b.loadState(new StateReader(w.finish()));
    b.run(60);
    expect(b.ram[0xA000]).toBe(0x42);
  });
});
