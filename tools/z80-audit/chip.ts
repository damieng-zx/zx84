/** A Z80 chip on a flat 64 KB memory, one half clock at a time, over `Netlist`. */
import { Netlist } from './netlist.ts';

/** One T-state: address, M1, RFSH and HALT after the rising clock edge, strobes after the falling one. */
export interface TState {
  /** Machine cycle and T-state counters; `t` is 0 in a wait state. */
  m: number; t: number;
  ab: number;
  m1: boolean; rfsh: boolean; mreq: boolean; iorq: boolean; rd: boolean; wr: boolean; halt: boolean;
}

export interface Regs {
  a: number; f: number; b: number; c: number; d: number; e: number; h: number; l: number;
  a_: number; f_: number; b_: number; c_: number; d_: number; e_: number; h_: number; l_: number;
  ix: number; iy: number; sp: number; pc: number; i: number; r: number; wz: number;
  iff1: number; iff2: number;
}

export type Access = { kind: 'M1' | 'MR' | 'MW' | 'IR' | 'IW' | 'IA'; addr: number; data: number; t: number };

export class Chip {
  readonly mem = new Uint8Array(0x10000);
  ioRead: (port: number) => number = () => 0xFF;
  /** Byte an interrupting device puts on the bus during the acknowledge. */
  vector = 0xFF;
  /** Whole T-states since the last `mark()`. */
  t = 0;
  accesses: Access[] = [];
  trace: TState[] = [];
  readonly net: Netlist;
  private readonly p: Record<string, number> = {};
  private readonly ab: number[];
  private readonly db: number[];
  private readonly reg = new Map<string, number[]>();
  private readonly boot: ReturnType<Netlist['save']>;
  private driving = -1;

  constructor(explorerDir: string) {
    const n = this.net = new Netlist(explorerDir);
    for (const s of ['clk', '_reset', '_wait', '_int', '_nmi', '_busrq', '_m1', '_rd', '_wr', '_mreq', '_iorq',
      '_rfsh', '_halt', 't1', 't2', 't3', 't4', 't5', 't6', 'm1', 'm2', 'm3', 'm4', 'm5',
      'ex_af', 'ex_bcdehl', 'ex_dehl0', 'ex_dehl1', 'iff1', 'iff2']) this.p[s] = n.net(s);
    this.ab = Array.from({ length: 16 }, (_, i) => n.net(`ab${i}`));
    this.db = Array.from({ length: 8 }, (_, i) => n.net(`db${i}`));
    for (const r of ['a', 'f', 'b', 'c', 'd', 'e', 'h', 'l', 'aa', 'ff', 'bb', 'cc', 'dd', 'ee', 'hh', 'll', 'w', 'z',
      'pch', 'pcl', 'sph', 'spl', 'ixh', 'ixl', 'iyh', 'iyl', 'i', 'r']) {
      this.reg.set(r, Array.from({ length: 8 }, (_, i) => n.net(`reg_${r}${i}`)));
    }
    n.set(this.p._reset, false);
    n.set(this.p.clk, true);
    for (const s of ['_busrq', '_int', '_nmi', '_wait']) n.set(this.p[s], true);
    n.settleAll();
    // An odd count leaves the clock low, so every tick() opens on a rising edge.
    for (let i = 0; i < 21; i++) this.half(false);
    n.set(this.p._reset, true);
    this.boot = n.save();
  }

  /** Back to just after reset. Memory is the caller's. */
  reset(): void {
    this.net.restore(this.boot);
    this.driving = -1;
    this.mark();
    this.vector = 0xFF;
  }

  /** Run `ticks` ahead, read the registers, and put everything back. */
  peekRegs(ticks: number): { regs: Regs; ab: number } {
    const saved = this.net.save();
    const { t, driving, accesses, trace } = this;
    this.accesses = [];
    this.trace = [];
    for (let i = 0; i < ticks; i++) this.tick();
    const r = { regs: this.regs(), ab: this.trace.at(-1)!.ab };
    this.net.restore(saved);
    this.t = t; this.driving = driving; this.accesses = accesses; this.trace = trace;
    return r;
  }

  mark(): void { this.t = 0; this.accesses = []; this.trace = []; }

  pin(name: '_int' | '_nmi' | '_wait' | '_reset', high: boolean): void { this.net.set(this.p[name], high); }
  is(name: string): boolean { return this.net.get(this.p[name]) === 1; }
  addr(): number { return this.net.bus(this.ab); }
  data(): number { return this.net.bus(this.db); }

  private drive(v: number): void {
    if (v === this.driving) return;
    this.driving = v;
    for (let i = 0; i < 8; i++) this.net.set(this.db[i], ((v >> i) & 1) === 1);
  }

  private half(live: boolean): void {
    const n = this.net;
    const rising = n.get(this.p.clk) === 0;
    if (rising && live) {
      const mreq = !this.is('_mreq'), iorq = !this.is('_iorq'), rd = !this.is('_rd');
      if (mreq && rd) this.drive(this.mem[this.addr()]);
      else if (iorq && !this.is('_m1')) this.drive(this.vector);
      else if (iorq && rd) this.drive(this.ioRead(this.addr()) & 0xFF);
    }
    n.set(this.p.clk, rising);
  }

  /** Advance one whole datasheet T-state: rising clock edge, then falling. */
  tick(): TState {
    this.half(true);
    const s: TState = {
      m: 0, t: 0, ab: this.addr(),
      m1: !this.is('_m1'), rfsh: !this.is('_rfsh'), halt: !this.is('_halt'),
      mreq: false, iorq: !this.is('_iorq'), rd: false, wr: false,
    };
    for (let i = 1; i <= 5; i++) if (this.is(`m${i}`)) { s.m = i; break; }
    for (let i = 1; i <= 6; i++) if (this.is(`t${i}`)) { s.t = i; break; }
    this.half(true);
    s.mreq = !this.is('_mreq'); s.iorq = s.iorq || !this.is('_iorq');
    s.rd = !this.is('_rd'); s.wr = !this.is('_wr');
    // Each access is logged once, stamped with the first T-state of its cycle.
    const log = (kind: Access['kind'], data: number, t: number) => { this.accesses.push({ kind, addr: s.ab, data, t }); };
    if (s.mreq && s.rd && s.t === 1) log(s.m1 ? 'M1' : 'MR', this.mem[s.ab], this.t);
    else if (s.mreq && s.wr && s.t === 2) {
      const v = this.data();
      log('MW', v, this.t - 1);
      this.mem[s.ab] = v;
    } else if (s.iorq && s.m1) {
      const last = this.accesses[this.accesses.length - 1];
      if (last?.kind !== 'IA' || this.t - last.t > 3) log('IA', this.vector, this.t);
    } else if (s.iorq && s.rd && s.t === 2) log('IR', this.ioRead(s.ab) & 0xFF, this.t - 1);
    else if (s.iorq && s.wr && s.t === 2) log('IW', this.data(), this.t - 1);
    this.trace.push(s);
    this.t++;
    return s;
  }

  private r8(name: string): number { return this.net.bus(this.reg.get(name)!); }

  /** Programmer's view of the registers, through the exchange flip-flops. */
  regs(): Regs {
    const af = this.is('ex_af'), exx = this.is('ex_bcdehl');
    const bank = (on: boolean, x: string) => this.r8(on ? x : x + x);
    // Each bank has its own DE/HL swap flip-flop.
    const swap0 = this.is('ex_dehl0'), swap1 = this.is('ex_dehl1');
    const pair = (alt: boolean) => {
      const physMain = exx !== alt;
      const swap = !(physMain ? swap1 : swap0);
      const g = (x: string) => this.r8(physMain ? x : x + x);
      return swap
        ? { b: g('b'), c: g('c'), d: g('h'), e: g('l'), h: g('d'), l: g('e') }
        : { b: g('b'), c: g('c'), d: g('d'), e: g('e'), h: g('h'), l: g('l') };
    };
    const m = pair(false), s = pair(true);
    return {
      a: bank(af, 'a'), f: bank(af, 'f'), a_: bank(!af, 'a'), f_: bank(!af, 'f'), ...m,
      b_: s.b, c_: s.c, d_: s.d, e_: s.e, h_: s.h, l_: s.l,
      ix: (this.r8('ixh') << 8) | this.r8('ixl'), iy: (this.r8('iyh') << 8) | this.r8('iyl'),
      sp: (this.r8('sph') << 8) | this.r8('spl'), pc: (this.r8('pch') << 8) | this.r8('pcl'),
      i: this.r8('i'), r: this.r8('r'), wz: (this.r8('w') << 8) | this.r8('z'),
      iff1: +this.is('iff1'), iff2: +this.is('iff2'),
    };
  }
}
