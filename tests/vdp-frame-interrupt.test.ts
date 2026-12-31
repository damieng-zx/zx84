/**
 * When the VDP's frame flag rises, and the interrupt it causes arrives, on the
 * machines built round a TMS9918A-family chip: MSX, MTX and Einstein.
 *
 *  - TMS9918A/9928A/9929A (TI data manual, section 2.3.1): F is set "at the end
 *    of the raster scan of the last line of the active display", and INT is
 *    active while F and the interrupt enable are both 1. Section 2.1.5: the
 *    interrupt comes at the end of each active area. The active display is 192
 *    lines, so F rises with 192 lines done.
 *  - V9938 (Einstein 256, NMS 8245): the technical data book does not say when F is set.
 *    It calls the chip software-compatible with the TMS9918A (part 2, section
 *    1-1), and its vertical display parameters (appendix 7-2, 7-3) put the
 *    bottom border straight after the 192 lines (LN = 0) or 212 (LN = 1).
 *    MSX Computer Magazine 51 ("Interrupts") places F right after the last line
 *    of the active display, so it rises with 192 or 212 lines done.
 *
 * Line 0 of every beam here is the first active line. The programs loop on
 * `JR $`, at most 13 cycles, so MARGIN is several instructions and yet a small
 * part of a line (about 228 or 256 cycles).
 */

import { describe, it, expect } from 'vitest';
import { MsxMachine } from '@/machines/msx/msx-machine.ts';
import { MtxMachine } from '@/machines/mtx/mtx-machine.ts';
import { EinsteinMachine } from '@/machines/einstein/einstein-machine.ts';

type VdpMachine = MsxMachine | MtxMachine | EinsteinMachine;
const MARGIN = 40;
const HANDLER = 0x0040;

/** Set VDP register `reg` through the control port. */
const vdpReg = (port: number, reg: number, val: number): number[] =>
  [0x3E, val, 0xD3, port, 0x3E, 0x80 | reg, 0xD3, port];

/** `setup`, then EI and JR $. IM 1 lands at 0x0038 and IM 2 (I = 1) at
 *  HANDLER whatever the vector; both read the status port, which clears F. */
function program(size: number, vdpPort: number, setup: number[]): Uint8Array {
  const rom = new Uint8Array(size);
  const main = [0xF3, 0x31, 0x00, 0xF0, ...setup, 0xFB, 0x18, 0xFE]; // DI; LD SP,F000h; …; EI; JR $
  rom.set([0xC3, 0x00, 0x02], 0x0000);                                 // JP 0200h
  rom.set(main, 0x0200);
  const loop = 0x0200 + main.length - 2;
  // No memory for a stack is assumed on the MSX, so the handler jumps back.
  rom.set([0xDB, vdpPort, 0xFB, 0xC3, loop & 0xFF, loop >> 8], 0x0038); // IN A,(vdp); EI; JP loop
  rom.set([0xF5, 0xDB, vdpPort, 0xF1, 0xFB, 0xED, 0x4D], HANDLER);      // PUSH AF; IN A,(vdp); POP AF; EI; RETI
  for (let v = 0x0100; v < 0x0200; v += 2) rom[v] = HANDLER;            // the IM 2 table
  return rom;
}

const IM1 = [0xED, 0x56];
/** LD A,1; OUT (80h),A: the 256 masks the VDP until bit 0 is set (its manual, appendix K). */
const UNMASK_256 = [0x3E, 0x01, 0xD3, 0x80];
const IM2 = [0x3E, 0x01, 0xED, 0x47, 0xED, 0x5E]; // LD A,1; LD I,A; IM 2

function msx(model: 'hx-10' | 'hb-55'): MsxMachine {
  const m = new MsxMachine(model);
  m.loadROM(program(0x8000, 0x99, [...vdpReg(0x99, 1, 0xE0), ...IM1]));
  m.reset();
  return m;
}

/** The MSX2. Line interrupts stay off (R0 bit 4 clear), so F is the only source. */
function msx2(r9: number): MsxMachine {
  const m = new MsxMachine('nms-8245');
  m.loadROM(program(0x8000, 0x99, [...vdpReg(0x99, 1, 0x60), ...vdpReg(0x99, 9, r9), ...IM1]));
  m.reset();
  return m;
}

function mtx(): MtxMachine {
  const m = new MtxMachine('mtx512', null);
  m.loadROM(program(0x2000, 0x02, [
    ...vdpReg(0x02, 1, 0xE0), ...IM2,
    0x3E, 0x00, 0xD3, 0x08,  // CTC vector base 0
    0x3E, 0xC5, 0xD3, 0x08,  // channel 0: interrupt, counter, time constant follows
    0x3E, 0x01, 0xD3, 0x08,  // one VDP edge per interrupt
  ]));
  m.reset();
  return m;
}

function einstein(model: 'einstein-tc01' | 'einstein-256', r9 = 0): EinsteinMachine {
  const m = new EinsteinMachine(model, null);
  const is256 = model === 'einstein-256';
  m.loadROM(program(is256 ? 0x4000 : 0x2000, 0x09, [
    ...vdpReg(0x09, 1, 0x60),
    ...(is256 ? [...vdpReg(0x09, 9, r9), ...UNMASK_256] : []),
    ...IM2,
  ]));
  m.reset();
  return m;
}

/** Run to cycle `t` of frame `frame`. */
function runToBeam(m: VdpMachine, frame: number, t: number): void {
  m.beamTarget = { frame, t };
  for (let i = 0; i <= frame + 1; i++) {
    m.runUntil(1);
    if (m.stopReason !== null) break;
  }
  expect(m.beam().frame).toBe(frame);
  expect(m.beam().t - t).toBeGreaterThanOrEqual(0);
  expect(m.beam().t - t).toBeLessThan(MARGIN / 2);
}

const statusPort = (m: VdpMachine): number => m.kind === 'msx' ? 0x99 : m.kind === 'mtx' ? 0x02 : 0x09;

const MACHINES = [
  ['HX-10, PAL TMS9929A', () => msx('hx-10'), 192],
  ['HB-55, NTSC TMS9918A', () => msx('hb-55'), 192],
  ['NMS 8245, 192 lines', () => msx2(0x02), 192],
  ['NMS 8245, 212 lines', () => msx2(0x82), 212],
  ['MTX', mtx, 192],
  ['Einstein TC-01', () => einstein('einstein-tc01'), 192],
  ['Einstein 256, 192 lines', () => einstein('einstein-256', 0x02), 192],
  ['Einstein 256, 212 lines', () => einstein('einstein-256', 0x82), 212],
] as const;

describe.each(MACHINES)('frame flag: %s', (_name, boot, lines) => {
  it(`rises as display line ${lines} of ${lines} ends, not before and not a line after`, () => {
    const m = boot();
    try {
      const displayEnd = lines * m.beamInfo().cyclesPerLine;
      runToBeam(m, 2, displayEnd / 2);
      m.cpu.iff1 = m.cpu.iff2 = false;    // let F stand for the reads below
      m.cpu.portIn(statusPort(m));        // clear whatever the last frame left
      runToBeam(m, 2, displayEnd - MARGIN);
      expect(m.cpu.portIn(statusPort(m)) & 0x80).toBe(0);
      runToBeam(m, 2, displayEnd + MARGIN / 2);
      expect(m.cpu.portIn(statusPort(m)) & 0x80).toBe(0x80);
    } finally { m.destroy(); }
  });
});

// The TC-01's VDP INT is not wired to the CPU, so it has only the flag above.
describe.each(MACHINES.filter(([name]) => name !== 'Einstein TC-01'))('frame interrupt: %s', (_name, boot, lines) => {
  it(`is taken once a frame, with ${lines} lines done`, () => {
    const m = boot();
    try {
      m.runUntil(2);
      const at: number[] = [];
      m.cpu.onInterrupt = () => { at.push(Math.floor(m.beam().t / m.beamInfo().cyclesPerLine)); };
      m.runUntil(3);
      expect(at).toEqual([lines, lines, lines]);   // lines count from 0, so 0 to lines-1 are done
    } finally { m.destroy(); }
  });
});
