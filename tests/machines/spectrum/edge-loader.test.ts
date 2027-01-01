/**
 * Edge loading must change nothing but the time a load takes. Two machines run
 * the same program from the same tape in turbo, one with edge loading and one
 * without, and everything in them has to match at the end of every frame.
 *
 * The loader here times each pulse with the usual counted loop and stores the
 * count, so a skip that is one pass out shows in memory as well as in the clock.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Spectrum, type SpectrumModel } from '@/machines/spectrum/spectrum.ts';
import type { TapeBlock } from '@/media/tape/tap.ts';

interface Inside {
  _tapeTurboActive: boolean;
  runTurboBurst(ms: number): void;
  stepFrame(): void;
}
const inside = (s: Spectrum): Inside => s as unknown as Inside;

const CODE = 0x8000;
/** T-states of one pass of the loop in `loader`. */
const PASS_T = 4 + 7 + 7 + 11 + 4 + 4 + 7 + 12;

interface LoaderOptions {
  /** INC or DEC of the register that counts, and what it starts from. */
  count?: number;
  from?: number;
  /** One byte run before everything: DI or EI. */
  first?: number;
  /** Instructions put in the loop, before its jump back's test. */
  inside?: number[];
  /** Instructions run between one pulse and the next. */
  between?: number[];
}

/**
 *        first ; LD IX,A000 ; LD C,0
 * edge:  LD r,from
 * loop:  INC r ; JR Z,late ; inside ; LD A,7F ; IN A,(FE) ; RRA ; XOR C ; AND 20 ; JR Z,loop
 * late:  LD A,C ; CPL ; LD C,A ; LD (IX+0),r ; INC IX ; between ; JR edge
 */
function loader({ count = 0x04, from = 0x80, first = 0xF3, inside: extra = [], between = [] }: LoaderOptions = {}): number[] {
  const r = (count >> 3) & 7, n = extra.length;
  const loop = [
    0x06 | r << 3, from,
    count, 0x28, 10 + n, ...extra, 0x3E, 0x7F, 0xDB, 0xFE, 0x1F, 0xA9, 0xE6, 0x20, 0x28, 256 - 13 - n,
    0x79, 0x2F, 0x4F, 0xDD, 0x70 | r, 0x00, ...INC_IX, ...between,
  ];
  return [first, 0xDD, 0x21, 0x00, 0xA0, 0x0E, 0x00, ...loop, 0x18, 256 - loop.length - 2];
}
const INC_IX = [0xDD, 0x23];
/** Address of the loop's INC. */
const LOOP = CODE + 9;
/** LD A,(at) ; XOR bits ; LD (at),A */
const flip = (at: number, bits: number): number[] => [0x3A, at & 0xFF, at >> 8, 0xEE, bits, 0x32, at & 0xFF, at >> 8];

const machines: Spectrum[] = [];
afterEach(() => { for (const s of machines.splice(0)) s.destroy(); });

function machine(code: number[], tape: TapeBlock[], edge: boolean, model: SpectrumModel = 'zx48k'): Spectrum {
  const s = new Spectrum(model, null);
  machines.push(s);
  s.loadROM(new Uint8Array(model === 'zx48k' ? 0x4000 : 0x8000));
  code.forEach((b, i) => s.memory.writeByte(CODE + i, b));
  s.cpu.pc = CODE;
  s.cpu.sp = 0xC000;
  s.tape.blocks = tape.map((b) => ({ ...b }));
  s.tape.startPlayback();
  s.resetTapeAdvance();
  s.edgeLoader.enabled = edge;
  return s;
}

/** One frame of tape turbo, as the frame driver runs it. */
function turboFrame(s: Spectrum): void {
  inside(s)._tapeTurboActive = true;
  inside(s).runTurboBurst(0);
}

/** Everything plain a part of the machine holds. */
function plain(o: object, skip: string[] = []): Record<string, unknown> {
  return Object.fromEntries(Object.entries(o).filter(([k, v]) =>
    typeof v !== 'object' && typeof v !== 'function' && !skip.includes(k)));
}

function expectSame(a: Spectrum, b: Spectrum, when: string): void {
  // _prevQ is dead between instructions: the next one sets it before use.
  expect(plain(b.cpu, ['_prevQ']), `CPU ${when}`).toEqual(plain(a.cpu, ['_prevQ']));
  expect(plain(b.tape), `deck ${when}`).toEqual(plain(a.tape));
  expect(plain(b.loaderDetector), `detector ${when}`).toEqual(plain(a.loaderDetector));
  expect(plain(b.activity), `activity ${when}`).toEqual(plain(a.activity));
  expect(Buffer.compare(a.memory.flat, b.memory.flat), `memory ${when}`).toBe(0);
}

/** Run both machines side by side and return the one with edge loading. */
function sideBySide(
  code: number[], tape: TapeBlock[], frames: number,
  { model, between }: { model?: SpectrumModel; between?: (s: Spectrum, frame: number) => void } = {},
): Spectrum {
  const a = machine(code, tape, false, model), b = machine(code, tape, true, model);
  for (let i = 0; i < frames; i++) {
    for (const s of [a, b]) { between?.(s, i); turboFrame(s); }
    expectSame(a, b, `after frame ${i}`);
  }
  expect(a.edgeLoader.skips).toBe(0);
  expect(b.edgeLoader.skips).toBeGreaterThan(0);
  return b;
}

/** Pulses of every length across three passes, so the edge falls at every
 *  T-state of a pass: just before the read, on it and just after. */
const everyPhase: TapeBlock = {
  kind: 'pulses', lengths: Array.from({ length: 600 }, (_, i) => 900 + (i * 5) % (3 * PASS_T)),
};
const tone = (count: number, pulseLen = 2168): TapeBlock => ({ kind: 'tone', pulseLen, count });
const data: TapeBlock = {
  kind: 'data', flag: 0xFF, data: Uint8Array.from([0xFF, 0x00, 0x55, 0xA3, 0x7E]), pause: 30,
  pilotPulse: 2168, syncPulse1: 667, syncPulse2: 735, bit0Pulse: 855, bit1Pulse: 1710,
  pilotCount: 200, usedBits: 8, source: 'turbo',
};
const direct: TapeBlock = {
  kind: 'direct', tStatesPerSample: 300, pause: 20, usedBits: 5,
  data: Uint8Array.from({ length: 400 }, (_, i) => [0xF0, 0xFF, 0x00, 0x3C][i % 4]),
};

describe.each<SpectrumModel>(['zx48k', 'zx128k'])('edge loading on the %s', (model) => {
  it('measures pulses ending at every point of a pass exactly as turbo alone does', () => {
    const s = sideBySide(loader(), [everyPhase], 14, { model });
    expect(s.edgeLoader.skippedT % PASS_T).toBe(0);
  });

  it('plays every kind of block the same', () => {
    const csw: TapeBlock = { kind: 'csw', pulses: Uint32Array.from({ length: 300 }, (_, i) => 700 + i * 7) };
    sideBySide(loader(), [
      tone(300), data, { kind: 'pause', duration: 100 }, direct, csw, { kind: 'set-level', level: 1 }, tone(50, 3000),
    ], 75, { model });
  });
});

describe('edge loading', () => {
  it('leaves only the first pass of a wait to run, and the one that sees the edge', () => {
    const frames = 70, pulses = 2000;
    const s = sideBySide(loader({ from: 0 }), [tone(pulses), { kind: 'pause', duration: 5 }, tone(1)], frames);
    const counted = s.memory.flat.subarray(0xA000, 0xA000 + pulses).reduce((n, v) => n + v, 0);
    const skipped = s.edgeLoader.skippedT / PASS_T;
    expect(skipped).toBeLessThanOrEqual(counted - 2 * pulses + 256);  // and the last wait's own count
    // The first frame has contention, and is not skipped through. Every other one
    // starts the wait it is in afresh, and stops a pass short of its end.
    const firstFrame = Math.ceil(69_888 / PASS_T);
    expect(skipped).toBeGreaterThan(counted - 2 * pulses - firstFrame - 4 * frames);
  });

  it.each<[string, LoaderOptions]>([
    ['down in B', { count: 0x05, from: 0x80 }],
    ['up in D', { count: 0x14, from: 0x80 }],
    ['down in E', { count: 0x1D, from: 0x80 }],
  ])('counts %s', (_, options) => {
    sideBySide(loader(options), [everyPhase, tone(200)], 20);
  });

  it.each<[string, LoaderOptions]>([
    ['up', { count: 0x04, from: 0xD0 }],
    ['down', { count: 0x05, from: 0x30 }],
  ])('lets a loader counting %s run out of patience by itself', (_, options) => {
    // 48 passes of 56T are 2,688T: shorter than these pulses, so it times out.
    const s = sideBySide(loader(options), [tone(200, 6000)], 20);
    expect(s.memory.flat.subarray(0xA000, 0xA020)).toContain(0);
  });

  it('keeps interrupts where they were, with a handler shorter than the INT pulse', () => {
    const im1 = (s: Spectrum, frame: number): void => {
      if (frame > 0) return;
      s.memory.flat.set([0xFB, 0xC9], 0x38);                   // EI ; RET: 14T
    };
    sideBySide(loader({ first: 0xFB }), [tone(3000)], 90, { between: im1 });
  });

  it('sees a key pressed between frames', () => {
    // No counter: wait for the level to change or, in bit 0, for a key.
    // loop: LD A,7F ; IN A,(FE) ; AND 41 ; CP 01 ; JR Z,loop ; INC (HL) ; JR loop
    const wait = [0xF3, 0x21, 0x00, 0xA0, 0x3E, 0x7F, 0xDB, 0xFE, 0xE6, 0x41, 0xFE, 0x01, 0x28, 0xF6, 0x34, 0x18, 0xF3];
    const s = sideBySide(wait, [{ kind: 'pause', duration: 2000 }, tone(10)], 40, {
      between: (m, frame) => m.keyboard.setKey(7, 0, frame % 3 === 1),
    });
    expect(s.memory.flat[0xA000]).not.toBe(0);
  });

  it('follows a loop that changes its own code between pulses', () => {
    // LD A,7F becomes LD A,FF and back: the same loop, reading other keys.
    const s = sideBySide(loader({ between: flip(LOOP + 4, 0x80) }), [tone(600, 3000)], 30);
    // Each version is taken up again as it comes: most of each wait still goes.
    expect(s.edgeLoader.skippedT).toBeGreaterThan(0.6 * 25 * 69_888);
    // NOP becomes INC DE and back: no longer a loop that can be skipped.
    sideBySide(loader({ inside: [0x00], between: flip(LOOP + 3, 0x13) }), [tone(600, 3000)], 30);
  });

  it('runs the passes in which a register is still settling', () => {
    // RR L takes eight passes to empty L, which every pass reads. What was left
    // of it at the edge is stored, and L is filled again.
    const settle = loader({ inside: [0xCB, 0x1D], between: [0xDD, 0x75, 0x00, ...INC_IX, 0x2E, 0xFF] });
    sideBySide(settle, [{ kind: 'pulses', lengths: Array.from({ length: 900 }, (_, i) => 350 + (i * 7) % 900) }], 12);
  });

  it('does not take another way round the same loop for the one it knows', () => {
    // loop: LD A,7F ; IN A,(FE) ; AND 01 ; JR NZ,up ; INC (HL) ; JR loop
    // up:   NOP ; JR loop
    // With SPACE down a pass is as many instructions, and ends where it began.
    const wait = [0xF3, 0x21, 0x00, 0xA0, 0x3E, 0x7F, 0xDB, 0xFE, 0xE6, 0x01, 0x20, 0x03, 0x34, 0x18, 0xF5, 0x00, 0x18, 0xF2];
    const s = sideBySide(wait, [{ kind: 'pause', duration: 2000 }, tone(10)], 30, {
      between: (m, frame) => m.keyboard.setKey(7, 0, frame % 4 === 3),
    });
    expect(s.memory.flat[0xA000]).not.toBe(0);
  });

  it.each<[string, number[], boolean]>([
    // loop: LD A,7F ; IN A,(FE) ; AND 01 ; JR NZ,up ; NOP ; JR loop
    // up:   NOP ; JR loop
    ['that parts after the read', [0x3E, 0x7F, 0xDB, 0xFE, 0xE6, 0x01, 0x20, 0x03, 0x00, 0x18, 0xF5, 0x00, 0x18, 0xF2], true],
    // loop: INC B ; LD A,7F ; rd: IN A,(FE) ; AND 01 ; JR NZ,up ; JR loop
    // up:   INC B ; LD A,7F ; JR rd: never back at the first INC B
    ['that misses the old one\'s count', [
      0x04, 0x3E, 0x7F, 0xDB, 0xFE, 0xE6, 0x01, 0x20, 0x02, 0x18, 0xF5, 0x04, 0x3E, 0x7F, 0x18, 0xF3,
    ], false],
  ])('learns the new way round when a loop settles into one %s', (_, code, later) => {
    let before = 0;
    const s = sideBySide([0xF3, ...code], [{ kind: 'pause', duration: 2000 }, tone(10)], 30, {
      between: (m, frame) => {
        // Down for the first half or the second.
        if (frame === (later ? 15 : 0)) m.keyboard.setKey(7, 0, true);
        if (frame === 15 && !later) m.keyboard.setKey(7, 0, false);
        if (frame === 15) before = m.edgeLoader.skippedT;
      },
    });
    expect(s.edgeLoader.skippedT - before).toBeGreaterThan(0.9 * 14 * 69_888);
  });

  it('does not take a read of another port for a read of the tape', () => {
    // loop: IN A,(C) ; AND D ; JR Z,loop: first for a high level on the tape, and
    // from then on, with C = 1F, for a joystick that is never moved.
    const wait = [0xF3, 0x01, 0xFE, 0x7F, 0x16, 0x40, 0xED, 0x78, 0xA2, 0x28, 0xFB, 0x0E, 0x1F, 0x18, 0xF7];
    sideBySide(wait, [{ kind: 'pause', duration: 60 }, tone(300, 3000)], 12);
  });

  it('plays on past a "stop the tape" block when the loader is still listening', () => {
    sideBySide(loader(), [tone(300), { kind: 'pause', duration: 0 }, tone(300), data], 40);
  });

  it('leaves the detector to stop the deck on the same read', () => {
    // A counted loader, then a loop that only waits for a key: after 3.8s of that
    // the detector stops the tape.
    const wait = [0x3E, 0x7F, 0xDB, 0xFE, 0xE6, 0x01, 0x20, 0xF8];
    const count = loader({ between: [0xDD, 0x7D, 0xFE, 0x80, 0x28, 0x02] });  // LD A,IXL ; CP 80 ; JR Z,+2
    const s = sideBySide([...count, ...wait], [tone(200), { kind: 'pause', duration: 10_000 }, tone(10)], 260);
    expect(s.tape.finished).toBe(false);
    expect(s.tape.paused).toBe(true);
  });

  /** LD A,n ; DEC A ; JR NZ back, and LD B,n ; DJNZ to itself. */
  const byA = (n: number): number[] => [0x3E, n, 0x3D, 0x20, 0xFD];
  const byB = (n: number): number[] => [0x06, n, 0x10, 0xFE];

  it.each<[string, number[]]>([
    ['DEC A ; JR NZ', [...byA(22), ...byA(1), ...byA(2)]],
    ['DEC A ; JR NZ, 256 times', byA(0)],
    ['DJNZ', [...byB(30), ...byB(1), ...byB(2)]],
    ['DJNZ, 256 times', byB(0)],
  ])('passes a fixed delay by %s exactly', (_, between) => {
    sideBySide(loader({ between }), [everyPhase, tone(900, 5000), data, direct], 90);
  });

  /** Polls the tape often enough to count as loading, in between `code`. */
  const polling = (code: number[], first = 0xF3): number[] => {
    const body = [0xDB, 0xFE, ...code];
    return [first, ...body, 0x18, 256 - body.length - 2];
  };
  /** A frame is 69,888T. 30 frames, less the first two, which are not skipped. */
  const LOADING_T = 28 * 69_888;

  it('runs only the last round of a delay', () => {
    // IN 11T, LD 7T, 19 rounds of 16T and one of 11T, JR 12T: 345T, of which 304T
    // go, 88%. A frame's end cuts into one delay a frame.
    const a = sideBySide(polling(byA(20)), [{ kind: 'pause', duration: 5000 }], 30);
    expect(a.edgeLoader.skippedT % 16).toBe(0);
    expect(a.edgeLoader.skippedT / LOADING_T).toBeGreaterThan(0.87);
    // The same with 19 rounds of 13T and one of 8T: 247T of 285T, 86.7%.
    const b = sideBySide(polling(byB(20)), [{ kind: 'pause', duration: 5000 }], 30);
    expect(b.edgeLoader.skippedT % 13).toBe(0);
    expect(b.edgeLoader.skippedT / LOADING_T).toBeGreaterThan(0.855);
  });

  it.each<[string, number[], number]>([
    ['DEC A ; JR NZ', byA(0), 255 * 16],
    ['DJNZ', byB(0), 255 * 13],
  ])('takes a count of 0 as 256 in %s', (_, between, delayT) => {
    const s = sideBySide(loader({ between }), [tone(360, 6000)], 30);
    // Every pulse has one delay. The first frames, and delays cut by a frame's
    // end, take off less than a tenth.
    expect(s.edgeLoader.skippedT).toBeGreaterThan(0.9 * 360 * delayT);
  });

  it('lets the frame interrupt in straight after an EI', () => {
    // LD B,4 ; EI ; DJNZ self ; DI: a frame often starts with interrupts off and
    // the EI next, and the interrupt then waits for one round of the DJNZ.
    const code = polling([0x06, 0x04, 0xFB, 0x10, 0xFE, 0xF3]);
    const s = sideBySide(code, [{ kind: 'pause', duration: 5000 }], 120, {
      between: (m, frame) => {
        // Handler: EX (SP),HL twice, INC (IX+0), RET, as long as the INT pulse.
        if (frame === 0) { m.memory.flat.set([0xE3, 0xE3, 0xDD, 0x34, 0x00, 0xC9], 0x38); m.cpu.ix = 0xA000; }
      },
    });
    expect(s.memory.flat[0xA000]).toBeGreaterThan(20);
  });

  it('leaves loops that only look like a delay alone', () => {
    const skips = (code: number[]): number => {
      const s = machine(polling(code), [{ kind: 'pause', duration: 5000 }], true);
      for (let i = 0; i < 10; i++) turboFrame(s);
      return s.edgeLoader.skips;
    };
    expect(skips(byA(8))).toBeGreaterThan(0);
    // DEC A ; JR NZ to the LD A before it would never end: to a NOP instead.
    expect(skips([0x3E, 8, 0x00, 0x3D, 0x20, 0xFC])).toBe(0);
    expect(skips([0x3E, 8, 0x3D, 0x28, 0xFD, 0x00])).toBe(0);      // JR Z
    expect(skips([0x06, 8, 0x00, 0x10, 0xFD])).toBe(0);            // NOP ; DJNZ
  });

  it('stops a delay short of a "stop the tape" block', () => {
    sideBySide(loader({ between: byB(0) }), [
      tone(41, 5000), { kind: 'pause', duration: 0 }, tone(41, 5000), { kind: 'pause', duration: 0 }, tone(300),
    ], 40);
  });

  describe('stands aside', () => {
    const skips = (setUp: (s: Spectrum) => void, frame = turboFrame): number => {
      const s = machine(loader(), [tone(300)], true);
      setUp(s);
      for (let i = 0; i < 5; i++) frame(s);
      return s.edgeLoader.skips;
    };

    it('at normal speed', () => {
      expect(skips(() => { })).toBeGreaterThan(0);
      expect(skips(() => { }, (s) => inside(s).stepFrame())).toBe(0);
    });

    it('while a breakpoint or a watchpoint is set, or a trap is fitted', () => {
      expect(skips((s) => { s.breakpoints.add(0x1234); })).toBe(0);
      expect(skips((s) => { s.portWatchpoints.add(0x1234); })).toBe(0);
      expect(skips((s) => { s.onTrap = () => undefined as never; })).toBe(0);
    });
  });

  it('is on unless turned off, and only the models compared so far take it', () => {
    const view = (on?: boolean) => ({
      get: <T,>(key: string, fallback: T): T =>
        (key === 'tape-edge-load' && on !== undefined ? on as T : fallback),
    });
    const enabled = (model: SpectrumModel, on?: boolean): boolean => {
      const s = machine([0], [], false, model);
      s.applySettings(view(on));
      return s.edgeLoader.enabled;
    };
    expect(enabled('zx48k')).toBe(true);
    expect(enabled('zx48k', false)).toBe(false);
    expect(enabled('zx48k', true)).toBe(true);
    expect(enabled('zx128k', true)).toBe(true);
    expect(enabled('zx128kplus3', true)).toBe(false);
    expect(enabled('pentagon128', true)).toBe(false);
  });
});

const ROM = resolve(__dirname, '../../../mcp/.cache/sinclair/48.rom');

describe.skipIf(!existsSync(ROM))('edge loading through the 48K ROM', () => {
  it('loads a block with LD-BYTES, and every frame matches', () => {
    // SCF ; LD A,FF ; LD IX,9000 ; LD DE,0100 ; CALL 0556 ; JR self
    const call = [0x37, 0x3E, 0xFF, 0xDD, 0x21, 0x00, 0x90, 0x11, 0x00, 0x01, 0xCD, 0x56, 0x05, 0x18, 0xFE];
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => (i * 73 + 11) & 0xFF);
    const block = Uint8Array.from([...bytes, bytes.reduce((x, b) => x ^ b, 0xFF)]);
    const tape: TapeBlock = {
      kind: 'data', flag: 0xFF, data: block, pause: 1000, pilotPulse: 2168, syncPulse1: 667, syncPulse2: 735,
      bit0Pulse: 855, bit1Pulse: 1710, pilotCount: 3223, usedBits: 8, source: 'standard',
    };
    const rom = new Uint8Array(readFileSync(ROM));
    const s = sideBySide(call, [tape], 200, {
      between: (m, frame) => {
        if (frame > 0) return;
        m.tapeFastRom = false;
        m.loadROM(rom);
      },
    });
    expect(s.cpu.pc).toBe(CODE + 13);                       // LD-BYTES came back
    expect(s.cpu.f & 1).toBe(1);                            // with no error
    expect([...s.memory.flat.subarray(0x9000, 0x9100)]).toEqual([...bytes]);
    // LD-BYTES first waits 1045 rounds of 3,349T without listening (LD-WAIT), and
    // contention stays on for that. Of the rest, a pilot pulse of 2,168T has a
    // delay of 21 x 16T and about 30 passes of 59T, all but two of them skipped:
    // over 90%. A short data pulse, 855T, has the delay and about 8 passes: 80%.
    const ones = block.reduce((n, b) => n + b.toString(2).replace(/0/g, '').length, 0);
    const played = 3223 * 2168 + 667 + 735 + 2 * 1710 * ones + 2 * 855 * (8 * block.length - ones);
    expect(s.edgeLoader.skippedT).toBeGreaterThan(0.8 * (played - 1045 * 3349));
  });
});
