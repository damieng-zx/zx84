/**
 * AMX mouse — movement interrupts, delivered to a real program.
 *
 * Every test here runs machine code on a whole Spectrum. Nothing is stubbed and
 * the interrupt flip-flops are never forced, so a step only counts when the
 * program's own handler ran and read the direction port.
 *
 * What the hardware does (Zilog UM0081 for the PIO; the AMX interface puts X on
 * port A and Y on port B, in mode 1):
 *   - a request is held until the CPU accepts it;
 *   - a port asks again only after the RETI that ends its handler;
 *   - port A has priority: its request is taken first, and while it is being
 *     serviced port B cannot interrupt. Port A can interrupt port B's handler;
 *   - a port whose interrupt is disabled asks for nothing and holds nobody up.
 * The ULA's frame interrupt has no vector: the bus reads 0xFF.
 */

import { describe, it, expect } from 'vitest';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { RzxPlayer } from '@/machines/spectrum/rzx-player.ts';
import type { SpectrumModel } from '@/models.ts';

const MAIN = 0xC000;
const FRAME_ISR = 0xBDBD;    // the 257-byte table at 0xBE00 is filled with 0xBD
const TABLE = 0xBE00;
const X_ISR = 0xA000;
const Y_ISR = 0xA100;
const VEC_X = 0x10;
const VEC_Y = 0x20;

// 16-bit counters
const FRAMES = 0x9000;
const RIGHT = 0x9002;
const LEFT = 0x9004;
const UP = 0x9006;
const DOWN = 0x9008;
// Bytes used by the handlers that let themselves be interrupted
const DEPTH_X = 0x9010;
const DEPTH_Y = 0x9011;
const X_IN_X = 0x9012;
const Y_IN_Y = 0x9013;
const Y_IN_X = 0x9014;
const X_IN_Y = 0x9015;

const lo = (n: number): number => n & 0xFF;
const hi = (n: number): number => n >> 8;

const PUSH_AF_HL = [0xF5, 0xE5];
const POP_HL_AF = [0xE1, 0xF1];
const EI_RETI = [0xFB, 0xED, 0x4D];
const EI_RET = [0xFB, 0xC9];
/** LD HL,(n) / INC HL / LD (n),HL — 7 bytes */
const count = (n: number): number[] => [0x2A, lo(n), hi(n), 0x23, 0x22, lo(n), hi(n)];
/** Read a direction port and count the step: bit 0 clear or set. */
const countStep = (port: number, clear: number, set: number): number[] => [
  0xDB, port,              // IN A,(port)
  0x1F,                    // RRA
  0x38, 9,                 // JR C,+9
  ...count(clear), 0x18, 7, // JR +7
  ...count(set),
];

const X_HANDLER = [...PUSH_AF_HL, ...countStep(0x1F, RIGHT, LEFT), ...POP_HL_AF, ...EI_RETI];
const Y_HANDLER = [...PUSH_AF_HL, ...countStep(0x3F, UP, DOWN), ...POP_HL_AF, ...EI_RETI];

const BUSY_LOOP = [0x18, 0xFE];             // JR $
const HALT_LOOP = [0x76, 0x18, 0xFD];       // HALT / JR $-1

const INT_ON = 0x83;
const INT_OFF = 0x03;

interface Setup {
  model?: SpectrumModel;
  loop?: number[];
  xHandler?: number[];
  yHandler?: number[];
  xInt?: number;
  yInt?: number;
}

function poke(s: Spectrum, addr: number, bytes: number[]): void {
  bytes.forEach((b, i) => s.memory.writeByte(addr + i, b));
}

/** A machine running the driver, with its set-up code already executed. */
function machine(o: Setup = {}): Spectrum {
  const s = new Spectrum(o.model ?? 'zx48k', null);
  s.loadROM(new Uint8Array(64 * 1024));
  s.services.input.mice!.setMode('amx');

  poke(s, TABLE, new Array(257).fill(hi(FRAME_ISR)));
  poke(s, TABLE + VEC_X, [lo(X_ISR), hi(X_ISR)]);
  poke(s, TABLE + VEC_Y, [lo(Y_ISR), hi(Y_ISR)]);
  poke(s, FRAME_ISR, [0xE5, ...count(FRAMES), 0xE1, ...EI_RET]);
  poke(s, X_ISR, o.xHandler ?? X_HANDLER);
  poke(s, Y_ISR, o.yHandler ?? Y_HANDLER);

  const out = (port: number, value: number): number[] => [0x3E, value, 0xD3, port];
  poke(s, MAIN, [
    0xF3,                                    // DI
    0x3E, hi(TABLE), 0xED, 0x47, 0xED, 0x5E, // LD A,table / LD I,A / IM 2
    ...out(0x5F, 0x4F), ...out(0x7F, 0x4F),  // mode 1
    ...out(0x5F, VEC_X), ...out(0x7F, VEC_Y),
    ...out(0x5F, o.xInt ?? INT_ON), ...out(0x7F, o.yInt ?? INT_ON),
    0xFB,                                    // EI
    ...(o.loop ?? BUSY_LOOP),
  ]);
  s.cpu.pc = MAIN;
  s.cpu.sp = 0xFF00;
  s.runUntil(2);
  return s;
}

const move = (s: Spectrum, dx: number, dy: number): void => s.services.input.mice!.motion(dx, dy, 'amx');
const byte = (s: Spectrum, addr: number): number => s.memory.readByte(addr);
const word = (s: Spectrum, addr: number): number => byte(s, addr) | (byte(s, addr + 1) << 8);
const steps = (s: Spectrum): Record<string, number> => ({
  right: word(s, RIGHT), left: word(s, LEFT), up: word(s, UP), down: word(s, DOWN),
});
const pending = (s: Spectrum): number[] => [s.amxMouse.pendingX, s.amxMouse.pendingY];

describe('AMX mouse — every step reaches the program', () => {
  for (const model of ['zx48k', 'zx128kplus3'] as const) {
    for (const [name, loop] of [['a busy loop', BUSY_LOOP], ['a HALT loop', HALT_LOOP]] as const) {
      it(`right and down, ${model}, ${name}`, () => {
        const s = machine({ model, loop });
        move(s, 10, 5);
        s.runUntil(1);
        expect(steps(s)).toEqual({ right: 10, left: 0, up: 0, down: 5 });
        expect(pending(s)).toEqual([0, 0]);
      });
    }
  }

  it('left and up', () => {
    const s = machine();
    move(s, -7, -9);
    s.runUntil(1);
    expect(steps(s)).toEqual({ right: 0, left: 7, up: 9, down: 0 });
  });

  it('a change of direction from one frame to the next', () => {
    const s = machine();
    for (const [dx, dy] of [[3, -4], [-5, 6], [2, -1]]) { move(s, dx, dy); s.runUntil(1); }
    expect(steps(s)).toEqual({ right: 5, left: 5, up: 5, down: 6 });
  });

  it('a movement too fast for one frame carries on in the next', () => {
    // At most 200 steps a frame over the two axes, so this needs two.
    // The frame interrupt's pulse is 32 T long, so a step due right at the end
    // of the first frame would have its handler running through the pulse.
    const s = machine();
    const before = word(s, FRAMES);
    move(s, 150, 150);
    s.runUntil(3);
    expect(steps(s)).toEqual({ right: 150, left: 0, up: 0, down: 150 });
    expect(word(s, FRAMES) - before).toBe(3);
  });

  it('spreads the steps over the frame', () => {
    const s = machine({ model: 'zx48k' });
    move(s, 3, 0);
    // The three steps come at quarters of the 69888 T frame.
    const at: number[] = [];
    s.breakpoints.add(X_ISR);
    for (let i = 0; i < 3; i++) { s.runUntil(1); at.push(s.beam().t); }
    [17472, 34944, 52416].forEach((want, i) => {
      expect(at[i]).toBeGreaterThanOrEqual(want);
      expect(at[i]).toBeLessThan(want + 60);
    });
  });
});

describe('AMX mouse — the frame interrupt', () => {
  it('still runs once a frame while the mouse moves', () => {
    const s = machine();
    const before = word(s, FRAMES);
    for (let i = 0; i < 20; i++) { move(s, 40, -30); s.runUntil(1); }
    expect(word(s, FRAMES) - before).toBe(20);
    expect(steps(s)).toEqual({ right: 800, left: 0, up: 600, down: 0 });
  });
});

describe('AMX mouse — interrupt enable', () => {
  it('delivers nothing with both ports disabled', () => {
    const s = machine({ xInt: INT_OFF, yInt: INT_OFF });
    move(s, 10, 5);
    s.runUntil(3);
    expect(steps(s)).toEqual({ right: 0, left: 0, up: 0, down: 0 });
  });

  it('a disabled X port does not hold up Y', () => {
    const s = machine({ xInt: INT_OFF });
    move(s, 10, 5);
    s.runUntil(1);
    expect(steps(s)).toEqual({ right: 0, left: 0, up: 0, down: 5 });
  });

  it('a disabled Y port does not hold up X', () => {
    const s = machine({ yInt: INT_OFF });
    move(s, 5, 10);
    s.runUntil(1);
    expect(steps(s)).toEqual({ right: 5, left: 0, up: 0, down: 0 });
  });
});

describe('AMX mouse — the request is held until accepted', () => {
  it('gets in through a short EI window, whenever it comes', () => {
    // LD B,0 / DJNZ $ / EI / NOP / DI / JR loop: one chance to interrupt every
    // 3355 T or so, about 20 a frame.
    const s = machine({ loop: [0xF3, 0x06, 0, 0x10, 0xFE, 0xFB, 0x00, 0xF3, 0x18, 0xF7] });
    move(s, 6, -4);
    s.runUntil(2);
    expect(steps(s)).toEqual({ right: 6, left: 0, up: 4, down: 0 });
  });

  it('is still there when DI lasts past the end of the frame', () => {
    // LD HL,3000 / DEC HL / LD A,H / OR L / JR NZ / EI / NOP / DI / JR loop:
    // one chance every 78046 T, longer than the 69888 T frame. A request
    // withdrawn at each frame start and made again part-way through would be
    // missed whenever the window came first.
    const s = machine({ loop: [
      0xF3, 0x21, lo(3000), hi(3000), 0x2B, 0x7C, 0xB5, 0x20, 0xFB, 0xFB, 0x00, 0xF3, 0x18, 0xF3,
    ] });
    move(s, 1, 0);
    s.runUntil(3);
    expect(steps(s).right).toBe(1);
  });
});

describe('AMX mouse — priority and RETI', () => {
  // Handlers that enable interrupts at once and then take about 3350 T, far
  // longer than the gap between steps. They note who they interrupted.
  // LD A,(depth) / OR A / JR Z,+4 / LD HL,seen / INC (HL)
  const noteIf = (depth: number, seen: number): number[] =>
    [0x3A, lo(depth), hi(depth), 0xB7, 0x28, 4, 0x21, lo(seen), hi(seen), 0x34];
  const slow = (own: number, ownSeen: number, other: number, otherSeen: number, body: number[]): number[] => [
    0xFB, ...PUSH_AF_HL, 0xC5,                          // EI / PUSH AF,HL,BC
    ...noteIf(own, ownSeen), ...noteIf(other, otherSeen),
    0x21, lo(own), hi(own), 0x34,                       // INC (own)
    ...body,
    0x06, 0, 0x10, 0xFE,                                // LD B,0 / DJNZ $
    0x21, lo(own), hi(own), 0x35,                       // DEC (own)
    0xC1, ...POP_HL_AF, 0xED, 0x4D,                     // POPs / RETI
  ];
  const slowX = slow(DEPTH_X, X_IN_X, DEPTH_Y, X_IN_Y, countStep(0x1F, RIGHT, LEFT));
  const slowY = slow(DEPTH_Y, Y_IN_Y, DEPTH_X, Y_IN_X, countStep(0x3F, UP, DOWN));

  it('a handler that has enabled interrupts is interrupted only by the higher port', () => {
    const s = machine({ xHandler: slowX, yHandler: slowY });
    // Y falls behind, so one of its handlers is running when each X comes due.
    move(s, 5, 40);
    s.runUntil(4);
    expect(steps(s)).toEqual({ right: 5, left: 0, up: 0, down: 40 });
    expect(byte(s, X_IN_X)).toBe(0);
    expect(byte(s, Y_IN_Y)).toBe(0);
    expect(byte(s, Y_IN_X)).toBe(0);
    expect(byte(s, X_IN_Y)).toBeGreaterThan(0);
  });

  it('a handler that ends without RETI gets no second step', () => {
    const s = machine({ xHandler: [...X_HANDLER.slice(0, -3), ...EI_RET] });
    move(s, 4, 0);
    s.runUntil(4);
    expect(steps(s).right).toBe(1);
  });

  it('X goes first when both are waiting', () => {
    const s = machine({ loop: [0xF3, 0x18, 0xFE] });   // DI / JR $
    move(s, 1, 1);
    s.runUntil(2);
    expect(steps(s)).toEqual({ right: 0, left: 0, up: 0, down: 0 });
    poke(s, 0x9100, [0xFB, 0x18, 0xFE]);               // EI / JR $
    s.cpu.pc = 0x9100;
    s.breakpoints.add(X_ISR).add(Y_ISR);
    s.runUntil(1);
    expect(s.cpu.pc).toBe(X_ISR);
    s.runUntil(1);
    expect(s.cpu.pc).toBe(Y_ISR);
  });
});

describe('AMX mouse — the debugger', () => {
  it('stops at a breakpoint in the handler, once for every step, and loses none', () => {
    const s = machine();
    move(s, 4, 3);
    s.breakpoints.add(X_ISR);
    let stops = 0;
    for (let i = 0; i < 12; i++) { s.runUntil(1); if (s.breakpointHit === X_ISR) stops++; }
    expect(stops).toBe(4);
    expect(steps(s)).toEqual({ right: 4, left: 0, up: 0, down: 3 });
  });

  it('stops at a breakpoint in the main program while steps are waiting', () => {
    // LD B,0 / DJNZ $ / NOP / JR loop, with the breakpoint on the NOP.
    const s = machine({ loop: [0x06, 0, 0x10, 0xFE, 0x00, 0x18, 0xF9] });
    const nop = MAIN + 36;
    expect(byte(s, nop)).toBe(0x00);
    expect(byte(s, nop + 1)).toBe(0x18);
    move(s, 20, 20);
    s.breakpoints.add(nop);
    s.runUntil(1);
    expect(s.breakpointHit).toBe(nop);
    // Stopped at the first pass, early in the frame, not after the movement.
    expect(s.beam().t).toBeLessThan(5000);
  });
});

describe('AMX mouse — RZX playback', () => {
  it('delivers nothing: the recording already holds what the program read', () => {
    const s = machine();
    move(s, 10, 5);
    const frames = 4;                                  // of 2000 fetches, no port reads
    s.startRzx(new RzxPlayer({
      major: 0, minor: 13, creator: null,
      sessions: [{
        snapshot: null,
        input: {
          tStates: 0, frameCount: frames,
          fetches: new Uint16Array(frames).fill(2000), inCounts: new Uint16Array(frames),
          inStarts: new Uint32Array(frames), inValues: new Uint8Array(0),
        },
      }],
    }));
    const start = s.cpu.fetches;
    s.runUntil(3);
    expect(s.cpu.fetches - start).toBe(6000);
    expect(steps(s)).toEqual({ right: 0, left: 0, up: 0, down: 0 });
    expect(pending(s)).toEqual([10, 5]);
  });
});
