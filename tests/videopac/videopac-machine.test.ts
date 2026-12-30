/**
 * The console's board: address decoding by port 1, the interrupt, T1 and the
 * frame, from the G7000 service manual's schematic and waveforms. The programs
 * are 8048 code of our own in place of the BIOS.
 */

import { describe, it, expect } from 'vitest';
import { registry } from '@/machines/registry.ts';
import { NTSC_TIMING, PAL_TIMING } from '@/machines/videopac/constants.ts';
import { characterSet } from '@/machines/videopac/charset.ts';
import type { VideopacModel } from '@/machines/videopac/models.ts';
import { VideopacMachine } from '@/machines/videopac/videopac-machine.ts';

function boot(program: number[] = [0x04, 0x00], model: VideopacModel = 'g7000'): VideopacMachine {
  const m = new VideopacMachine(model, null);
  const rom = new Uint8Array(0x400);
  rom.set(program);
  m.loadROM(rom);
  m.reset();
  return m;
}

/** Set port 1's latch as a program would. */
function port1(m: VideopacMachine, val: number): void {
  m.cpu.p1 = val;
  m.cpu.writePort(1, val);
}

describe('Videopac clocks', () => {
  it('rates the 8048 at a third of the PAL crystal and three quarters of the NTSC one', () => {
    expect(boot().ratedClockHz).toBeCloseTo(17_734_476 / 3, -1);
    expect(boot(undefined, 'g7400').ratedClockHz).toBeCloseTo(17_734_476 / 3, -1);
    expect(boot(undefined, 'odyssey2').ratedClockHz).toBeCloseTo(7_159_090 * 0.75, -2);
  });
});

describe('Videopac address decoding', () => {
  // P13 low selects the video chip, P14 low the RAM, P16 high is copy mode.
  const RAM = 0xAF, VDC = 0xB7, COPY = 0xE7;

  it('reaches the RAM chip only below $80', () => {
    const m = boot();
    port1(m, RAM);
    m.cpu.writeExternal(0x7F, 0x12);
    m.cpu.writeExternal(0xFF, 0x34);
    expect([m.cpu.readExternal(0x7F), m.cpu.readExternal(0xFF)]).toEqual([0x12, 0xFF]);
  });

  it('reads RAM and writes the video chip in copy mode', () => {
    const m = boot();
    m.memory.external[0x01] = 0x5A;
    port1(m, COPY);
    expect(m.cpu.readExternal(0x01)).toBe(0x5A);
    m.cpu.writeExternal(0x01, 0x77);
    expect([m.memory.external[0x01], m.vdc.peek(0x01)]).toEqual([0x5A, 0x77]);
  });

  it('writes both when both are selected, and reads them ANDed', () => {
    const m = boot();
    port1(m, 0xA7);
    m.cpu.writeExternal(0x01, 0xF0);
    expect([m.memory.external[0x01], m.vdc.peek(0x01)]).toEqual([0xF0, 0xF0]);
    m.memory.external[0x01] = 0x3C;
    expect(m.cpu.readExternal(0x01)).toBe(0x30);
  });

  it('reads $FF from nothing', () => {
    const m = boot();
    port1(m, 0xFF);
    expect(m.cpu.readExternal(0x10)).toBe(0xFF);
  });

  it('makes the background bright while P17 is low', () => {
    const m = boot();
    port1(m, VDC);
    m.cpu.writeExternal(0xA3, 0x20);
    port1(m, VDC & 0x7F);
    m.tick();
    expect(m.vdc.dots[100 * m.vdc.width]).toBe(9);
  });
});

describe('Videopac interrupt', () => {
  const vblank = (m: VideopacMachine): void => {
    m.vdc.runTo(m.vdc.frameStart + 242 * m.timing.halfDotsPerLine + 366);
  };

  it('needs both the board and the 8245 answered; one read of $A1 does both', () => {
    const m = boot();
    vblank(m);
    expect(m.cpu.intLow()).toBe(true);
    port1(m, 0xB7);
    m.cpu.readExternal(0xA1);
    expect(m.cpu.intLow()).toBe(false);
  });

  it("the board's half is cleared by a read of $A1 with the video chip deselected, but not in copy mode", () => {
    const m = boot();
    vblank(m);
    port1(m, 0xFF);
    m.cpu.readExternal(0xA1);
    expect(m.board!.interrupt).toBe(true);
    port1(m, 0xBF);
    m.cpu.readExternal(0xA1);
    expect([m.board!.interrupt, m.vdc.irq]).toEqual([false, true]);
  });

  it('the board drops its half by itself after 21 lines (1.35 ms)', () => {
    const m = boot();
    vblank(m);
    m.vdc.runTo(m.vdc.frameStart + 263 * 456 + 365);
    expect(m.board!.interrupt).toBe(true);
    m.vdc.runTo(m.vdc.frameStart + 263 * 456 + 366);
    expect(m.board!.interrupt).toBe(false);
  });

  it('goes to $003 at the end of line 242', () => {
    // EN I; JMP $001.  $003: JMP $003.
    const m = boot([0x05, 0x04, 0x01, 0x04, 0x03]);
    m.reset();
    const taken: number[] = [];
    const before = m.cpu.onInterrupt!;
    m.cpu.onInterrupt = (v) => { taken.push(v, m.cpu.tStates); before(v); };
    m.tick();
    // Blanking starts 242 × 456 + 366 = 110718 half-dots in: cycle 6151 starts at
    // it. JMP takes two cycles, so entry is over within five more.
    expect(taken[0]).toBe(3);
    expect(taken[1] - 6151).toBeGreaterThanOrEqual(2);
    expect(taken[1] - 6151).toBeLessThanOrEqual(5);
    expect(taken).toHaveLength(2);
  });
});

describe('Videopac frame', () => {
  it('is 313 lines of 456 half-dots on PAL and 263 of 455 on NTSC', () => {
    expect(PAL_TIMING.frameHz).toBeCloseTo(49.70, 2);
    expect(NTSC_TIMING.frameHz).toBeCloseTo(59.83, 2);
    expect(PAL_TIMING.cpuHz).toBeCloseTo(394_099.5, 0);
    expect(NTSC_TIMING.cpuHz).toBeCloseTo(357_954.5, 0);
  });

  it.each([['g7000', 3, 142_728 * 3 / 18], ['odyssey2', 4, 119_665 * 4 / 20]] as const)(
    '%s: %i frames take %i cycles, though one is not a whole number', (model, frames, cycles) => {
      const m = boot([0x00, 0x04, 0x00], model);
      const start = m.cpu.tStates;
      for (let i = 0; i < frames; i++) m.tick();
      // The last instruction may run over by a cycle.
      expect(m.cpu.tStates - start - cycles).toBeGreaterThanOrEqual(0);
      expect(m.cpu.tStates - start - cycles).toBeLessThanOrEqual(1);
      expect(m.vdc.frames).toBe(frames);
    });

  // T1 is HBL OR VBL. It falls at the end of each line's blanking down to line
  // 241, and once more when the vertical blanking is over. NTSC's line 0 is
  // still blanked; PAL's 50 added lines are one long pulse.
  it.each([['g7000', 243], ['odyssey2', 242]] as const)('%s: T1 falls %i times a frame', (model, falls) => {
    const { vdc, timing } = boot(undefined, model);
    let count = 0;
    for (let at = 1; at <= timing.frame; at++) if (vdc.blanking(at - 1) && !vdc.blanking(at)) count++;
    expect(count).toBe(falls);
  });

  it('carries on exactly after a breakpoint in the middle', () => {
    const program = [0x23, 0xF7, 0x39, 0xB8, 0xA3, 0x17, 0x90, 0x04, 0x05];
    const whole = boot(program);
    whole.tick();
    const cut = boot(program);
    cut.breakpoints.add(0x006);
    for (let i = 0; i < 5; i++) cut.tick();
    cut.breakpoints.clear();
    cut.tick();
    expect(cut.vdc.frames).toBe(1);
    expect(cut.cpu.tStates).toBe(whole.cpu.tStates);
    expect(cut.pixels).toEqual(whole.pixels);
  });
});

describe('Videopac programs', () => {
  it('a register write lands on its own half-dot', () => {
    // MOV A,#$F7; OUTL P1,A; MOV R0,#$A3; MOV A,#$20; MOVX @R0,A; JMP $008.
    // MOVX starts after 8 cycles and puts its data out at the end of its first:
    // 9 cycles of 18 half-dots.
    const m = boot([0x23, 0xB7, 0x39, 0xB8, 0xA3, 0x23, 0x20, 0x90, 0x04, 0x08]);
    m.tick();
    expect([m.vdc.dots[161], m.vdc.dots[162]]).toEqual([0, 1]);
  });

  it('draws one of everything from a table', () => {
    // Copies page 3 to registers $00-$FF, then turns the grid and objects on.
    const program = [
      0x23, 0xB7,       // 00 MOV A,#$B7
      0x39,             // 02 OUTL P1,A
      0xB8, 0x00,       // 03 MOV R0,#0
      0xF8,             // 05 MOV A,R0
      0xE3,             // 06 MOVP3 A,@A
      0x90,             // 07 MOVX @R0,A
      0x18,             // 08 INC R0
      0xF8,             // 09 MOV A,R0
      0x96, 0x05,       // 0A JNZ $005
      0xB8, 0xA0,       // 0C MOV R0,#$A0
      0x23, 0x28,       // 0E MOV A,#$28
      0x90,             // 10 MOVX @R0,A
      0x04, 0x11,       // 11 JMP $011
    ];
    const rom = new Uint8Array(0x400);
    rom.set(program);
    const table = rom.subarray(0x300);
    table.fill(0xF8, 0x00, 0x80);                                  // objects off the bottom
    table.set([100, 20, 0x08], 0x00);                              // sprite 0, red
    table.set([0x01], 0x80);
    const block = 47 * 8 - 60;                                     // character 47 at line 120
    table.set([120, 60, block & 0xFF, (2 << 1) | (block >> 8)], 0x10);  // green
    for (let i = 0; i < 4; i++) table.set([160, 60, (47 * 8 - 80) & 0xFF, (4 << 1) | 1], 0x40 + i * 4);  // blue
    table[0xA3] = table[0xB3] = 0x05;                              // grid red + blue ($B3 is $A3 again)
    table[0xC0] = 0x01;
    const m = new VideopacMachine('g7000', null);
    m.loadROM(rom);
    m.reset();
    m.tick();
    m.tick();
    const dot = (line: number, h: number): number => m.vdc.dots[line * m.vdc.width + h];
    expect([dot(100, 49), dot(100, 50), dot(100, 52)]).toEqual([0, 9, 0]);
    expect([dot(120, 129), dot(120, 130), dot(133, 145), dot(134, 130)]).toEqual([0, 10, 10, 0]);
    expect([0, 32, 64, 96].map(x => dot(160, 130 + x))).toEqual([12, 12, 12, 12]);
    expect([dot(160, 146), dot(24, 26), dot(24, 62), dot(27, 26)]).toEqual([0, 5, 0, 0]);
  });
});

describe('Videopac ROM and registry', () => {
  it('takes the character shapes from the end of a 1.5K image', () => {
    const m = boot();
    expect(m.vdc.charset).toEqual(characterSet());
    const image = new Uint8Array(0x600);
    image.fill(0xA5, 0x400);
    m.loadROM(image);
    expect(m.vdc.charset).toEqual(new Uint8Array(0x200).fill(0xA5));
    expect(m.memory.readByte(0x400)).toBe(0xFF);
  });

  it('lays the three memories end to end for the debugger, and keeps ROM as it is', () => {
    const m = boot([0x11]);
    m.memory.writeByte(0x0000, 0x99);
    m.memory.writeByte(0x103F, 0x22);
    m.memory.writeByte(0x207F, 0x33);
    expect([m.memory.readByte(0), m.cpu.ram[0x3F], m.memory.external[0x7F]]).toEqual([0x11, 0x22, 0x33]);
    const snap = m.memory.snapshot();
    expect([snap[0], snap[0x103F], snap[0x1040], snap[0x207F]]).toEqual([0x11, 0x22, 0xFF, 0x33]);
  });

  it('does not claim just any 1K ROM', () => {
    const entry = registry.find(e => e.kind === 'videopac')!;
    expect(entry.detectModelForRom?.(new Uint8Array(0x400), 'g7000')).toBeNull();
  });
});
