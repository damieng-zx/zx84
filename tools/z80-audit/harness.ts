/** Runs the same machine code on the netlist chip and on our core, and compares them. */
import { Z80 } from '@/cores/z80.ts';
import { Chip, type Access, type Regs, type TState } from './chip.ts';

export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** Answers an input: depends on the whole port number so a wrong address shows. */
export const ioByte = (port: number): number => ((port * 0x9D) ^ (port >> 5) ^ 0x3C) & 0xFF;

export interface OurStep { accesses: Access[]; internal: Map<number, number>; tStates: number; raw: string[] }

export class Ours {
  readonly cpu = new Z80();
  readonly mem = new Uint8Array(0x10000);
  private step_: OurStep = { accesses: [], internal: new Map(), tStates: 0, raw: [] };
  private t0 = 0;
  private lastFetch = 0;
  vector = 0xFF;

  constructor() {
    const c = this.cpu;
    const now = () => c.tStates - this.t0;
    c.read8 = (a) => {
      if (a !== (a & 0xFFFF)) this.step_.raw.push(`read8(${a.toString(16)})`);
      const data = this.mem[a & 0xFFFF];
      this.tagFetch();
      this.step_.accesses.push({ kind: 'MR', addr: a & 0xFFFF, data, t: now() });
      return data;
    };
    c.write8 = (a, v) => {
      if (a !== (a & 0xFFFF)) this.step_.raw.push(`write8(${a.toString(16)})`);
      this.tagFetch();
      this.mem[a & 0xFFFF] = v;
      this.step_.accesses.push({ kind: 'MW', addr: a & 0xFFFF, data: v, t: now() });
    };
    // By design the core samples an input 3T into its 4T cycle; stamp the cycle's start.
    c.portInHandler = (p) => {
      this.tagFetch();
      const data = ioByte(p);
      this.step_.accesses.push({ kind: 'IR', addr: p, data, t: now() - 3 });
      return data;
    };
    c.portOutHandler = (p, v) => { this.tagFetch(); this.step_.accesses.push({ kind: 'IW', addr: p, data: v, t: now() }); };
    c.contend = (a) => { this.step_.internal.set(now(), a); };
  }

  /** The core has one read hook for opcodes and data; the fetch counter tells them apart. */
  private tagFetch(): void {
    const f = this.cpu.fetches;
    if (f !== this.lastFetch) {
      const l = this.step_.accesses[this.step_.accesses.length - 1];
      if (l?.kind === 'MR') l.kind = 'M1';
      this.lastFetch = f;
    }
  }

  run(action: () => void): OurStep {
    this.t0 = this.cpu.tStates;
    this.lastFetch = this.cpu.fetches;
    this.step_ = { accesses: [], internal: new Map(), tStates: 0, raw: [] };
    action();
    this.tagFetch();
    this.step_.tStates = this.cpu.tStates - this.t0;
    return this.step_;
  }

  step(): OurStep { return this.run(() => this.cpu.step()); }

  regs(): Regs {
    const c = this.cpu;
    return {
      a: c.a, f: c.f, b: c.b, c: c.c, d: c.d, e: c.e, h: c.h, l: c.l,
      a_: c.a_, f_: c.f_, b_: c.b_, c_: c.c_, d_: c.d_, e_: c.e_, h_: c.h_, l_: c.l_,
      ix: c.ix, iy: c.iy, sp: c.sp, pc: c.pc, i: c.i, r: c.r, wz: c.memptr, iff1: +c.iff1, iff2: +c.iff2,
    };
  }
}

export interface Setup {
  af: number; bc: number; de: number; hl: number; af_: number; bc_: number; de_: number; hl_: number;
  ix: number; iy: number; sp: number; wz: number; i: number; r: number; im: 0 | 1 | 2; ei: boolean; pc: number;
}

const w = (v: number): [number, number] => [v & 0xFF, (v >> 8) & 0xFF];

/** Machine code that loads every register. Runs on both sides, so it needs no back door into the chip. */
export function preamble(s: Setup): number[] {
  const ld = (rr: number, v: number) => [rr, ...w(v)];
  // POP AF from a scratch pair kept inside the preamble itself is set up by the caller at `STACK`.
  return [
    0x3E, s.i, 0xED, 0x47,
    0xED, [0x46, 0x56, 0x5E][s.im],
    s.ei ? 0xFB : 0xF3,
    ...ld(0x31, STACK), 0xF1, 0x08,
    ...ld(0x01, s.bc_), ...ld(0x11, s.de_), ...ld(0x21, s.hl_), 0xD9,
    ...ld(0x11, s.de), ...ld(0x21, s.hl),
    0xDD, ...ld(0x21, s.ix), 0xFD, ...ld(0x21, s.iy),
    0x3E, s.r, 0xED, 0x4F,
    0xF1,
    ...ld(0x31, s.sp),
    0xED, 0x4B, ...w(STACK + 4),             // LD BC,(nn): leaves WZ = nn + 1 and Q = 0
    0xC3, ...w(s.pc),                        // JP: WZ = target
  ];
}
/** Preamble and its data live at the bottom of memory, where reset starts. */
export const STACK = 0x0060;

export interface StepDiff { field: string; ours: string; chip: string }

const hex = (v: number, n = 4) => v.toString(16).padStart(n, '0').toUpperCase();
export const showAccess = (a: Access) => `${a.kind}@${a.t} ${hex(a.addr)}=${hex(a.data, 2)}`;

/** A register file as the chip holds it in T3 of the fetch after an instruction, once the overlapped tail is done. */
export class Pair {
  readonly ours = new Ours();
  constructor(readonly chip: Chip) { chip.ioRead = ioByte; }

  start(image: Uint8Array, s: Setup): void {
    const { chip, ours } = this;
    const mem = image.slice();
    const code = preamble(s);
    mem.set(code, 0);
    mem.set([...w(s.af_), ...w(s.af), ...w(s.bc)], STACK);
    chip.mem.set(mem);
    ours.mem.set(mem);
    chip.reset();
    ours.cpu.reset();
    // Run the chip to the first fetch at the test address.
    let guard = 0;
    while (!(chip.accesses.at(-1)?.kind === 'M1' && chip.accesses.at(-1)!.addr === s.pc)) {
      chip.tick();
      if (++guard > 1000) throw new Error('chip lost in the preamble');
    }
    while (ours.cpu.pc !== s.pc) ours.cpu.step();
    // The T-state just run is T1 of the instruction under test.
    this.head = chip.trace.at(-1)!;
    this.headAccess = chip.accesses.at(-1)!;
  }

  private head!: TState;
  private headAccess!: Access;
  chipTrace: TState[] = [];

  /** Run one instruction (as our core counts them) on both and list every difference. */
  step(opts: { act?: () => void; m1Count?: number } = {}): { diffs: StepDiff[]; ours: OurStep; chipAccesses: Access[]; t: number } {
    const { chip, ours } = this;
    const f0 = ours.cpu.fetches;
    const o = ours.run(opts.act ?? (() => ours.cpu.step()));
    const m1s = opts.m1Count ?? (ours.cpu.fetches - f0);
    // Chip: collect until the (m1s + 1)th opcode fetch begins.
    chip.mark();
    chip.t = 1;
    const acc: Access[] = [{ ...this.headAccess, t: 0 }];
    const trace: TState[] = [this.head];
    let fetches = 1;
    let done = false;
    let guard = 0;
    while (!done) {
      const before = chip.accesses.length;
      const s = chip.tick();
      const isFetch = s.m1 && s.t === 1;
      if (isFetch) {
        fetches++;
        if (fetches > m1s) {
          done = true;
          this.head = s;
          this.headAccess = chip.accesses.at(-1)!;
          break;
        }
      }
      trace.push(s);
      for (const a of chip.accesses.slice(before)) acc.push(a);
      if (++guard > 400) throw new Error('chip did not reach the next fetch');
    }
    const t = trace.length;
    this.chipTrace = trace;
    // Registers settle during the overlapped fetch: look ahead, then rewind.
    const peek = chip.peekRegs(2);
    const cr = peek.regs;
    const or = ours.regs();
    const diffs: StepDiff[] = [];
    if (o.tStates !== t) diffs.push({ field: 'T', ours: String(o.tStates), chip: String(t) });
    const sa = o.accesses.map(showAccess).join(' '), ca = acc.map(showAccess).join(' ');
    if (sa !== ca) diffs.push({ field: 'bus', ours: sa, chip: ca });
    for (const x of o.raw) diffs.push({ field: 'rawaddr', ours: x, chip: '16-bit bus' });
    // Internal T-states: no strobe on the chip, outside refresh and outside a bus cycle.
    const busy = new Set<number>();
    for (const a of acc) {
      const len = a.kind === 'M1' || a.kind === 'IR' || a.kind === 'IW' ? 4 : a.kind === 'IA' ? 5 : 3;
      for (let i = 0; i < len; i++) busy.add(a.t + i);
    }
    const io: string[] = [], ic: string[] = [];
    const ioLow: string[] = [], icLow: string[] = [];
    for (let i = 0; i < Math.max(t, o.tStates); i++) {
      const chipInt = i < t && !busy.has(i);
      const a = o.internal.get(i);
      if (!chipInt && a === undefined) continue;
      const x = a === undefined ? '--' : hex(a), y = chipInt ? hex(trace[i].ab) : '--';
      if (x.slice(0, 2) !== y.slice(0, 2)) { io.push(`${i}:${x}`); ic.push(`${i}:${y}`); }
      // Known pattern: we show R already stepped (7 bits), the chip not yet. Anything else is its own field.
      else if (x !== y && (((parseInt(y, 16) + 1) ^ parseInt(x, 16)) & 0x7F) !== 0) diffs.push({ field: 'internalOdd', ours: `${i}:${x}`, chip: y });
      else if (x !== y) { ioLow.push(`${i}:${x}`); icLow.push(`${i}:${y}`); }
    }
    if (io.length) diffs.push({ field: 'internal', ours: io.join(' '), chip: ic.join(' ') });
    if (ioLow.length) diffs.push({ field: 'internalLow', ours: ioLow.join(' '), chip: icLow.join(' ') });
    for (const k of Object.keys(or) as (keyof Regs)[]) {
      if (k === 'pc' || k === 'r') continue;
      if (or[k] !== cr[k]) diffs.push({ field: k, ours: hex(or[k], 2), chip: hex(cr[k], 2) });
    }
    // T3 of that fetch puts I:R on the bus before R is stepped.
    const ir = (or.i << 8) | or.r;
    if (ir !== peek.ab) diffs.push({ field: 'refreshIR', ours: hex(ir), chip: hex(peek.ab) });
    if (or.pc !== this.head.ab) diffs.push({ field: 'pc', ours: hex(or.pc), chip: hex(this.head.ab) });
    this.chipRegs = cr;
    return { diffs, ours: o, chipAccesses: acc, t };
  }
  chipRegs!: Regs;
}
