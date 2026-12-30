/**
 * Atari 2600 memory map, frames and stops. The map and the frame rules are
 * those of docs/plans/atari-2600.md §1 and §5.1.
 */

import { describe, expect, it } from 'vitest';
import type { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';
import {
  boot, COLUBK, CYCLES_PER_LINE, frame, jmp, lda, lines, ORG, row, sta, VSYNC, WSYNC,
} from './program.ts';

const LDX = 0xA2, TXS = 0x9A, PHA = 0x48, LDA_ZP = 0xA5, LDA_ABS = 0xAD, STA_ABS = 0x8D;

/** Run `count` instructions. */
function step(m: Atari2600Machine, count: number): Atari2600Machine {
  for (let i = 0; i < count; i++) m.stepInstruction();
  return m;
}

describe('memory map', () => {
  it('puts the stack page in the RAM, and in the TIA below $0180', () => {
    const m = step(boot([...lda(0x5A), LDX, 0xFF, TXS, PHA, LDX, COLUBK, TXS, PHA]), 7);
    expect(m.riot.ram[0x7F]).toBe(0x5A);
    expect(m.memory.peekByte(0x00FF)).toBe(0x5A);
    expect(m.tia.regs[COLUBK]).toBe(0x5A);
  });

  it('repeats every 8K, with A9 choosing the RAM or the ports', () => {
    const m = boot([...lda(0x77), STA_ABS, 0x80, 0xE4]);   // $E480: A12 = 0, A9 = 0
    step(m, 2);
    expect(m.riot.ram[0]).toBe(0x77);
    expect(m.memory.peekByte(0x0280)).toBe(0xFF);          // SWCHA, nothing plugged in
    expect(m.memory.peekByte(0x1000)).toBe(m.memory.peekByte(ORG));
  });

  it('leaves D5-D0 of a TIA read as the bus last had them', () => {
    expect(step(boot([LDA_ZP, 0x07]), 1).cpu.a).toBe(0x07);
    // INPT4 at $0C, seen again at $3C: D7 high with no button, D6 never driven high.
    expect(step(boot([LDA_ZP, 0x3C]), 1).cpu.a).toBe(0x80 | 0x3C);
  });

  it('answers from an empty slot with the last byte on the bus', () => {
    const m = boot([LDA_ABS, 0x34, 0x12]);
    step(m, 1);
    m.memory.cart.eject();
    m.memory.lastBus = 0x9C;
    expect(m.memory.readByte(0x1234)).toBe(0x9C);
  });

  it('shows a 2K cartridge twice', () => {
    const m = boot([]);
    const rom = new Uint8Array(0x800).fill(0xEA);
    rom[0] = 0x11;
    m.memory.cart.insert(rom, '2K', 'plain');
    expect([m.memory.peekByte(0xF000), m.memory.peekByte(0xF800), m.memory.peekByte(0xF7FF)]).toEqual([0x11, 0x11, 0xEA]);
  });

  it('times the 6532 by the cycle the CPU reaches it on', () => {
    // STA TIM8T writes on its 4th cycle. The first LDA INTIM reads 4 cycles
    // later (10 - 1), the third 12 later, past the step at 9.
    const read = [LDA_ABS, 0x84, 0x02];
    const m = step(boot([...lda(10), STA_ABS, 0x95, 0x02, ...read, ...read, ...read]), 3);
    expect(m.cpu.a).toBe(9);
    expect(step(m, 1).cpu.a).toBe(9);
    expect(step(m, 1).cpu.a).toBe(8);
  });
});

/** The length in lines of each of the next `count` frames. */
function frameLines(m: Atari2600Machine, count: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    m.runUntil(1);
    out.push(m.beamInfo().linesPerFrame);
  }
  return out;
}

describe('frames', () => {
  it.each([262, 312, 200])('follow a program that makes %i lines', (total) => {
    const m = boot([...frame(total), ...jmp(ORG)]);
    m.runUntil(3);                                         // finding the sync
    expect(frameLines(m, 4)).toEqual([total, total, total, total]);
  });

  it('follow a count that changes from frame to frame', () => {
    const m = boot([...frame(262), ...frame(264), ...jmp(ORG)]);
    m.runUntil(4);
    expect(frameLines(m, 4).sort()).toEqual([262, 262, 264, 264]);
  });

  it('are the standard length with no sync at all', () => {
    const m = boot(jmp(ORG));
    expect(frameLines(m, 3)).toEqual([262, 262, 262]);
  });

  it('go back to the standard length when the syncs stop', () => {
    const m = boot([...frame(262), ...frame(262), ...frame(262), ...jmp(ORG + 3 * frame(262).length)]);
    // The frame after the last sync runs to the limit; later ones do not wait.
    expect(frameLines(m, 6).slice(-2)).toEqual([262, 262]);
  });

  it('start on the line the sync came on, wherever in it that was', () => {
    // The sync is stored 5 cycles into its line; COLUBK changes 100 lines later.
    const m = boot([
      ...frame(262).slice(0, 6), ...lines(3), ...lda(0), ...sta(VSYNC), ...sta(COLUBK),
      ...lines(97), ...lda(0x46), ...sta(COLUBK), ...lines(161), ...jmp(ORG),
    ]);
    m.runUntil(4);
    // Lines 0-99 end on the 3 + 97 WSYNCs; line 100 has changed by its first pixel.
    expect([row(m, 99)[0], row(m, 100)[0], row(m, 100)[159]]).toEqual([0, 0x46, 0x46]);
  });

  it('do not end on a second sync that comes too soon', () => {
    const blip = [...lda(2), ...sta(VSYNC), ...sta(WSYNC), ...lda(0), ...sta(VSYNC)];
    const m = boot([...frame(20), ...blip, ...lines(241), ...jmp(ORG)]);
    m.runUntil(4);
    expect(frameLines(m, 3)).toEqual([262, 262, 262]);
  });

  it('keep the same picture from frame to frame', () => {
    const m = boot([...frame(262).slice(0, -5), ...jmp(ORG)]);
    m.runUntil(4);
    const before = m.tia.picture.slice();
    m.runUntil(3);
    expect(m.tia.picture).toEqual(before);
  });
});

describe('stopping in a frame that a sync will end', () => {
  /** A bar whose colour depends on the line, so a slipped line shows. */
  const PROGRAM = [
    ...frame(20), LDX, 220, /* loop: */ 0x8A, 0x0A, ...sta(WSYNC), ...sta(COLUBK), 0xCA, 0xD0, 0xF7,
    ...lines(22), ...jmp(ORG),
  ];

  it.each([1, 40, 150, 261])('at line %i leaves everything as a straight run does', (line) => {
    const straight = boot(PROGRAM);
    const stopped = boot(PROGRAM);
    straight.runUntil(8);
    stopped.beamTarget = { frame: 5, t: line * CYCLES_PER_LINE + 10 };
    stopped.runUntil(10);
    expect(stopped.stopReason?.kind).toBe('beam');
    expect(stopped.beam().frame).toBe(5);
    while (stopped.frameNumber < 8) stopped.runUntil(1);
    expect(stopped.cpu.tStates).toBe(straight.cpu.tStates);
    expect(stopped.beamInfo().linesPerFrame).toBe(straight.beamInfo().linesPerFrame);
    expect(stopped.tia.picture).toEqual(straight.tia.picture);
  });

  it('on the instruction after the sync, still ends the frame there', () => {
    const m = boot(PROGRAM);
    m.runUntil(5);
    const start = m.frameNumber;
    m.breakpoints.add(ORG + 6);                            // after STA VSYNC
    m.runUntil(1);
    m.breakpoints.clear();
    while (m.frameNumber < start + 3) m.runUntil(1);
    expect(frameLines(m, 2)).toEqual([262, 262]);
  });
});
