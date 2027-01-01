/**
 * Turbo does not draw the frames nobody sees. Only the picture may depend on
 * that: interrupts, the CRTC and the program go on as they would have, and the
 * picture a turbo burst leaves is the one that frame has when all are drawn.
 *
 * The program recolours the border from every raster interrupt, going on
 * through the colours from frame to frame, so no two frames in a row look the
 * same: a picture left over from an earlier frame is told apart.
 */

import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { CpcMachine } from '@/machines/cpc/cpc-machine.ts';
import type { Asic } from '@/machines/cpc/asic.ts';

const HANDLER = 0x0038;

/** Cartridge page 0: IM 1, a loop that bumps bytes at 0x8100-0x81FF, and an
 *  interrupt handler that counts at 0x8000 and sets the border from it. */
function firmwarePage(): Uint8Array {
  const fw = new Uint8Array(0x4000);
  fw.set([
    0xF3,             // DI
    0xED, 0x56,       // IM 1
    0x31, 0xF0, 0xBF, // LD SP,0xBFF0
    0x21, 0x00, 0x81, // LD HL,0x8100
    0xFB,             // EI
    0x34,             // 000A: INC (HL)
    0x2C,             // INC L
    0x18, 0xFC,       // JR 000A
  ], 0);
  fw.set([
    0xF5, 0xC5,       // PUSH AF : PUSH BC
    0x01, 0x10, 0x7F, // LD BC,0x7F10
    0xED, 0x49,       // OUT (C),C   select the border
    0x3A, 0x00, 0x80, // LD A,(0x8000)
    0x3C,             // INC A
    0xE6, 0x1F,       // AND 0x1F
    0x32, 0x00, 0x80, // LD (0x8000),A
    0xF6, 0x40,       // OR 0x40
    0xED, 0x79,       // OUT (C),A   border colour
    0xC1, 0xF1,       // POP BC : POP AF
    0xFB,             // EI
    0xED, 0x4D,       // RETI
  ], HANDLER);
  return fw;
}

/** The firmware's CRTC set-up for the standard 40×25 screen. */
const CRTC_REGS = [63, 40, 46, 0x8E, 38, 0, 25, 30, 0, 7, 0, 0, 0x30, 0];

/** `unlocked`: a Plus with its raster interrupt, split screen and a sprite on. */
function boot(unlocked = false): CpcMachine {
  const m = new CpcMachine('cpc6128plus', null);
  const pages: (Uint8Array | undefined)[] = new Array(32).fill(undefined);
  pages[0] = firmwarePage();
  m.memory.loadCartridge(pages);
  m.reset();
  CRTC_REGS.forEach((v, r) => { m.crtc.selectRegister(r); m.crtc.writeRegister(v); });
  if (unlocked) {
    const asic = m.gateArray as Asic;
    asic.locked = false;
    asic.rasterInterruptLine = 100;
    asic.splitLine = 120;
    asic.splitStartAddress = 0x1000;
    asic.asicPalette[16 + 5] = 0xFFFFFFFF;
    asic.registerPage.fill(0x05, 0, 0x100);      // sprite 0: solid, pen 5
    asic.registerPage.set([40, 0, 90, 0, 0x05], 0x2000);   // at 40,90, both ways ×1
  }
  return m;
}

const burst = (m: CpcMachine, ms: number): void =>
  (m as unknown as { runTurboBurst(ms: number): void }).runTurboBurst(ms);

/** As bytes: a failed toEqual would try to print 800,000 of them. */
const samePicture = (a: Uint8Array, b: Uint8Array): boolean => Buffer.compare(a, b) === 0;

/** All a program could tell, and where the clock is: everything but the picture. */
function state(m: CpcMachine) {
  const c = m.cpu, g = m.gateArray;
  return {
    t: c.tStates, pc: c.pc, sp: c.sp, af: [c.a, c.f], hl: [c.h, c.l], r: c.r, frame: m.frameNumber,
    pens: Array.from(g.pens), mode: g.mode, crtc: [m.crtc.displayStart, m.crtc.vsyncActive],
    ram: createHash('sha256').update(m.memory.ramSnapshot()).digest('hex'),
  };
}

describe.each([false, true])('CPC turbo (Plus features on: %s)', (unlocked) => {
  it('goes on exactly the same over frames it does not draw', () => {
    const drawn = boot(unlocked), skipped = boot(unlocked);
    try {
      drawn.runUntil(2); skipped.runUntil(2);
      const before = skipped.pixels.slice();
      skipped.gateArray.drawing = false;
      // Move sprite 0, which would show in a picture it must not be put in.
      if (unlocked) for (const m of [drawn, skipped]) (m.gateArray as Asic).registerPage[0x2000] = 80;
      drawn.runUntil(5); skipped.runUntil(5);
      expect(state(skipped)).toEqual(state(drawn));
      expect(samePicture(skipped.pixels, before)).toBe(true);
      expect(samePicture(drawn.pixels, before)).toBe(false);
    } finally { drawn.destroy(); skipped.destroy(); }
  });

  it('ends a burst on the picture of the frame it has reached', () => {
    const turbo = boot(unlocked), drawn = boot(unlocked);
    try {
      turbo.runUntil(1);
      burst(turbo, 5);
      expect(turbo.frameNumber).toBeGreaterThanOrEqual(3);   // at least one unseen, then one drawn
      drawn.runUntil(turbo.frameNumber);
      expect(state(turbo)).toEqual(state(drawn));
      expect(samePicture(turbo.pixels, drawn.pixels)).toBe(true);
    } finally { turbo.destroy(); drawn.destroy(); }
  });

  it('draws again once turbo is over', () => {
    const turbo = boot(unlocked), drawn = boot(unlocked);
    try {
      burst(turbo, 0);
      turbo.runUntil(1);
      drawn.runUntil(turbo.frameNumber);
      expect(samePicture(turbo.pixels, drawn.pixels)).toBe(true);
    } finally { turbo.destroy(); drawn.destroy(); }
  });
});

describe('CPC turbo with something looking at every frame', () => {
  // The picture at a stop shows the frame as far as the beam has got.
  const arm: [string, (m: CpcMachine) => void][] = [
    ['breakpoint', (m) => { m.breakpoints.add(HANDLER); }],
    ['trap', (m) => { m.onTrap = (pc, resume) => pc === HANDLER && !resume; }],
  ];
  it.each(arm)('a %s in turbo stops on the same picture as at normal speed', (_name, set) => {
    const turbo = boot(), normal = boot();
    try {
      turbo.runUntil(3); normal.runUntil(3);
      set(turbo); set(normal);
      burst(turbo, 1000);
      normal.runUntil(1000);
      expect(turbo.stopReason).not.toBeNull();
      expect(turbo.cpu.tStates).toBe(normal.cpu.tStates);
      expect(samePicture(turbo.pixels, normal.pixels)).toBe(true);
    } finally { turbo.destroy(); normal.destroy(); }
  });

  it('draws every frame while a watchpoint or a beam target is set', () => {
    for (const set of [
      (m: CpcMachine) => m.memWatchpoints.push({ start: 0x9000, end: 0x9000, mode: 'write' }),
      (m: CpcMachine) => m.portWatchpoints.add(0xFB7F),
      (m: CpcMachine) => { m.beamTarget = { frame: 1000, t: 0 }; },
    ]) {
      const turbo = boot(), drawn = boot();
      try {
        set(turbo);
        burst(turbo, 0);
        drawn.runUntil(turbo.frameNumber);
        expect(turbo.frameNumber).toBe(1);             // the frame asked for, and no extra one
        expect(samePicture(turbo.pixels, drawn.pixels)).toBe(true);
      } finally { turbo.destroy(); drawn.destroy(); }
    }
  });

  it('draws every frame while a Gunstick is fitted: it sees the picture', () => {
    const m = boot();
    const inside = m as unknown as { stepFrame(): void };
    try {
      m.runUntil(2);
      const step = inside.stepFrame.bind(m);
      let frames = 0, changed = 0;
      inside.stepFrame = () => {
        const before = m.pixels.slice();
        step();
        frames++;
        if (!samePicture(m.pixels, before)) changed++;
      };
      burst(m, 0);
      expect([frames, changed]).toEqual([2, 1]);      // without one: one unseen, one drawn
      frames = changed = 0;
      m.gunstick.fitted = true;
      burst(m, 0);
      expect([frames, changed]).toEqual([1, 1]);
    } finally { m.destroy(); }
  });
});
