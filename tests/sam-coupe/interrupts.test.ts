import { describe, expect, it } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';

function board(program: number[]) {
  const m = new SamCoupeMachine('sam-coupe', null, 512);
  const rom = new Uint8Array(32768);
  rom.set(program);
  m.loadROM(rom);
  m.reset();
  writePort(m, 0xfc, 0x40, 0);
  return m;
}

describe('SAM display interrupts', () => {
  it('reads only FRAME when an IN straddles the frame edge after LINE 182', () => {
    // Solar Flare menu. Run entirely in ROM with interrupts masked.
    // LD B,0 / DJNZ -2 takes 7 + 255 * 13 + 8 = 3330 T per loop.
    const m = board([
      ...Array.from({ length: 35 }, () => [0x06, 0, 0x10, 0xfe]).flat(),
      0xdb, 0xf9, // sample idle STATUS after LINE expires, finishing at T116568
      ...Array(809).fill(0),
      0xdb, 0xf9, // starts at T119804, samples at T7 of the next frame
    ]);
    writePort(m, 0xf9, 182, 0);
    m.runUntil(1);
    expect(m.cpu.tStates).toBe(119816);
    expect(m.cpu.a).toBe(0xf7);
    m.destroy();
  });

  it('can accept FRAME twice if EI and RET complete while it is still low', () => {
    // Scrolly Bars and Bouncy Balls accepts two interrupts per FRAME.
    // EI delays acceptance through RET, which must finish before re-entry.
    const code = [
      0x31, 0, 0xc0, 0xed, 0x56, 0xfb, 0x76, 0x76, // LD SP,C000 / IM 1 / EI / HALT twice
    ];
    while (code.length < 0x38) code.push(0);
    code.push(0x14, 0xdb, 0xf9, 0, 0xfb, 0xc9); // INC D / IN A,(F9) / NOP / EI / RET
    const m = board(code);
    m.cpu.d = 0;
    m.runUntil(1);
    expect(m.cpu.d).toBe(2);
    expect(m.cpu.a).toBe(0xf7);
    expect(m.cpu.sp).toBe(0xc000);
    m.destroy();
  });

  it('does not queue FRAME when the instruction after EI ends at T128', () => {
    const m = board([...Array(30).fill(0), 0xfb, 0x76]); // EI at T120, HALT at T124
    m.runUntil(1);
    expect(m.cpu.halted).toBe(true);
    expect(m.cpu.pc).toBe(32);
    m.destroy();
  });

  it.each([-8, 0, 8])('programs LINE with an OUT finishing %i T from the row 0 compare', offset => {
    // The exact tie is provisional. A late write waits for the next frame.
    const m = board([0xd3, 0xf9]);
    m.cpu.a = 0;
    m.cpu.tStates = 26112 + offset - 11;
    m.cpu.step();
    expect(m.cpu.tStates).toBe(26112 + offset);
    expect(readPort(m, 0xfff9, 26127)).toBe(offset <= 0 ? 0xfe : 0xff);
    m.asic.beginFrame(1);
    expect(readPort(m, 0xfff9, 26112)).toBe(0xfe);
    m.destroy();
  });

  it('keeps the active pulse through reprogramming and inhibits LINE beyond row 191', () => {
    const m = board([]);
    writePort(m, 0xf9, 190, 0);
    const t = 258 * 384;
    expect(readPort(m, 0xfff9, t + 7)).toBe(0xfe);
    writePort(m, 0xf9, 190, t + 8);
    writePort(m, 0xf9, 191, t + 80);
    expect(readPort(m, 0xfff9, t + 127)).toBe(0xfe);
    expect(readPort(m, 0xfff9, t + 128)).toBe(0xff);
    expect(readPort(m, 0xfff9, t + 384)).toBe(0xfe);
    writePort(m, 0xf9, 192, t + 400);
    expect(readPort(m, 0xfff9, t + 768)).toBe(0xff);
    m.destroy();
  });
});
