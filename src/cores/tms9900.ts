/**
 * Texas Instruments TMS9900 CPU core.
 *
 * The 16-bit processor of the TI-99/4 and 4A and of TI's 990/4 and 990/5
 * minicomputers. Only the program counter, the workspace pointer and the status
 * register are on the chip: R0-R15 are sixteen words of memory at the workspace
 * pointer. There is no stack. A subroutine keeps its return address in R11
 * (BL), or gets a workspace of its own whose R13-R15 hold the caller's WP, PC
 * and ST (BLWP, XOP and interrupts), which RTWP restores.
 *
 * The bus is 16 bits wide and has no byte accesses: an instruction that
 * stores a byte reads the word, changes half of it and writes it back, and MOV
 * and CLR read what they are about to overwrite. A machine whose hardware is
 * upset by reads sees those too, so `readWord` and `writeWord` are called
 * exactly as often as the real chip uses the bus.
 *
 * Timing follows the instruction tables of the TMS 9900 Microprocessor Data
 * Manual (May 1976, section 3.6): a machine cycle is two clocks, and every
 * memory access is one machine cycle. `tStates` counts clocks as they pass, so
 * a hook sees the clock its access starts on. A machine adds its wait states by
 * raising `tStates` inside the hook. The totals and the number of accesses are
 * the manual's; where the idle cycles fall between the accesses is not in it,
 * and is this core's own arrangement.
 *
 * TI numbers bits from the most significant end; this file uses ordinary
 * masks. Names in comments (ST0, ST12-15) are TI's.
 *
 * UNVERIFIED (the manual does not settle them):
 *   - DIV takes 92 to 124 clocks "dependent upon the partial quotient". This
 *     core adds one machine cycle for each 1 bit in the quotient, which spans
 *     that range exactly.
 *   - ST7-ST11 are "not used (=0)": they read as 0 even when RTWP loads 1s.
 *   - ABS clears the carry. The manual lists carry as affected, no more.
 *   - An X that executes another X, without end, would hang the chip. Here the
 *     chain is cut after eight.
 *
 * Interrupts are level-sensitive: the machine presents the most urgent level
 * with `setInterrupt`. `step()` runs either one instruction or one interrupt
 * entry (or one idle machine cycle after IDLE).
 *
 * The core never calls back into the machine except through its hooks.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

// ── Status bits ─────────────────────────────────────────────────────────────
/** ST0: logical (unsigned) greater than. */
export const ST_LGT = 0x8000;
/** ST1: arithmetic (signed) greater than. */
export const ST_AGT = 0x4000;
export const ST_EQ = 0x2000;
export const ST_C = 0x1000;
export const ST_OV = 0x0800;
/** ST5: odd parity, set by byte operations. */
export const ST_OP = 0x0400;
/** ST6: an XOP is being executed. */
export const ST_X = 0x0200;
/** ST12-ST15: the interrupt mask. */
export const ST_MASK = 0x000F;
const ST_USED = 0xFE0F;
const ST_LAE = ST_LGT | ST_AGT | ST_EQ;

/** The vector of the LOAD (non-maskable) interrupt. */
export const VEC_LOAD = 0xFFFC;
/** The first XOP vector; each takes four bytes, as the interrupts' do from 0. */
export const VEC_XOP = 0x0040;

/** How the CPU last left one routine for another. */
export const Linkage = {
  None: 0,
  /** BL: the return address is in R11. */
  Branch: 1,
  /** BLWP, XOP or an interrupt: R13-R15 hold the caller's context. */
  Context: 2,
} as const;
export type Linkage = typeof Linkage[keyof typeof Linkage];

/** The external instructions, by the code they put on address lines A0-A2. */
export const External = { Idle: 2, Reset: 3, ClockOn: 5, ClockOff: 6, Load: 7 } as const;

/** How many X instructions may execute one another within one step. */
const MAX_X_CHAIN = 8;

/** 1 for a byte with an odd number of 1 bits. */
const ODD_PARITY = new Uint8Array(256);
for (let i = 1; i < 256; i++) ODD_PARITY[i] = ODD_PARITY[i >> 1] ^ (i & 1);

export class TMS9900 {
  /** Program counter. Always even. */
  pc = 0;
  /** Workspace pointer. Always even. */
  wp = 0;
  /** Status register. */
  st = 0;

  /** Cumulative clocks. During a bus hook it is the clock the access starts on;
   *  a hook adds its wait states here. */
  tStates = 0;

  /** The interrupt level being requested, or -1 for none. */
  interruptLevel = -1;
  /** A LOAD has been requested and not yet taken. */
  loadPending = false;
  /** IDLE was executed and no interrupt has come since. */
  idle = false;
  /** The instruction after BLWP, XOP or an interrupt entry always runs before
   *  another interrupt is looked at. */
  private inhibit = false;

  /** Workspace contexts entered and not left: up one at each BLWP, XOP and
   *  interrupt, down one at each RTWP. With no stack to measure, this is what
   *  tells a debugger that a routine has returned. It can go below zero. */
  contextDepth = 0;
  /** How the routine now running was most recently entered. */
  lastLinkage: Linkage = Linkage.None;

  /** Called when the CPU has just entered an interrupt (not BLWP or XOP), with
   *  its level, or -1 for LOAD. The context is saved and `tStates` is past the
   *  entry. */
  onInterrupt: ((level: number) => void) | null = null;
  /** An external instruction (see {@link External}). */
  onExternal: ((code: number) => void) | null = null;

  /** Memory bus. Addresses are always even. */
  readWord: (addr: number) => number = () => 0;
  writeWord: (addr: number, val: number) => void = () => {};
  /** Communications register unit: one bit at each of 4096 addresses. */
  cruIn: (bit: number) => number = () => 1;
  cruOut: (bit: number, val: number) => void = () => {};

  /** The RESET line: loads the level 0 vector and masks every interrupt.
   *  The chip also stores the old context, which means nothing after power-on
   *  and is left out here. */
  reset(): void {
    this.st = 0;
    this.interruptLevel = -1;
    this.loadPending = this.idle = this.inhibit = false;
    this.contextDepth = 0;
    this.lastLinkage = Linkage.None;
    this.tStates = 0;
    this.wp = this.readWord(0) & 0xFFFE;
    this.pc = this.readWord(2) & 0xFFFE;
    // Wait states the vectors cost are part of the reset, not of the run.
    this.tStates = 0;
  }

  /** Present the most urgent interrupt level (1-15), or -1 for none. */
  setInterrupt(level: number): void { this.interruptLevel = level; }
  /** Pulse the LOAD line. */
  load(): void { this.loadPending = true; }

  /** Whether the next `step()` enters an interrupt rather than running the
   *  instruction at pc. */
  interruptPending(): boolean {
    if (this.inhibit) return false;
    return this.loadPending
      || (this.interruptLevel >= 0 && this.interruptLevel <= (this.st & ST_MASK));
  }

  // ── Registers in memory ─────────────────────────────────────────────────
  private regAddr(r: number): number { return (this.wp + (r << 1)) & 0xFFFF; }

  // ── Bus cycles ──────────────────────────────────────────────────────────
  private rd(addr: number): number {
    const v = this.readWord(addr & 0xFFFE) & 0xFFFF;
    this.tStates += 2;
    return v;
  }
  private wr(addr: number, val: number): void {
    this.writeWord(addr & 0xFFFE, val & 0xFFFF);
    this.tStates += 2;
  }
  /** `n` machine cycles with the bus idle. */
  private alu(n: number): void { this.tStates += n << 1; }
  private fetch(): number {
    const v = this.rd(this.pc);
    this.pc = (this.pc + 2) & 0xFFFF;
    return v;
  }

  // ── Operands ────────────────────────────────────────────────────────────
  /** Work out a general operand's address. The caller reads the operand. The
   *  costs added here are the manual's address modification tables A (words)
   *  and B (bytes). */
  private operand(field: number, byte: boolean): number {
    const r = field & 15;
    switch ((field >> 4) & 3) {
      case 0: return this.regAddr(r);
      case 1: {
        const a = this.rd(this.regAddr(r));
        this.alu(1);
        return a;
      }
      case 2: {
        if (r === 0) {
          this.alu(1);
          const a = this.fetch();
          this.alu(2);
          return a;
        }
        const x = this.rd(this.regAddr(r));
        this.alu(1);
        const a = this.fetch();
        this.alu(1);
        return (a + x) & 0xFFFF;
      }
      default: {
        const at = this.regAddr(r);
        const a = this.rd(at);
        this.alu(byte ? 1 : 2);
        this.wr(at, a + (byte ? 1 : 2));
        return a;
      }
    }
  }

  // ── Status ──────────────────────────────────────────────────────────────
  /** L>, A> and EQ from comparing `a` with `b`, both 16-bit. */
  private compare(a: number, b: number): void {
    let st = this.st & ~ST_LAE;
    if (a === b) st |= ST_EQ;
    else {
      if (a > b) st |= ST_LGT;
      if ((a ^ 0x8000) > (b ^ 0x8000)) st |= ST_AGT;
    }
    this.st = st;
  }
  private flag(bit: number, on: boolean): void {
    if (on) this.st |= bit; else this.st &= ~bit;
  }
  private parity(byte: number): void { this.flag(ST_OP, ODD_PARITY[byte & 0xFF] !== 0); }

  /** a + b with every arithmetic flag. A byte operation passes its bytes in the
   *  high halves, with the low halves 0, so the same rules serve both. */
  private add(a: number, b: number): number {
    const sum = a + b;
    const r = sum & 0xFFFF;
    this.compare(r, 0);
    this.flag(ST_C, sum > 0xFFFF);
    this.flag(ST_OV, ((a ^ r) & (b ^ r) & 0x8000) !== 0);
    return r;
  }
  /** d - s. Carry is set when there is no borrow. */
  private sub(d: number, s: number): number {
    const r = (d - s) & 0xFFFF;
    this.compare(r, 0);
    this.flag(ST_C, d >= s);
    this.flag(ST_OV, ((d ^ s) & (d ^ r) & 0x8000) !== 0);
    return r;
  }

  // ── Context switches ────────────────────────────────────────────────────
  /** Enter the context whose WP and PC are given, saving this one in its
   *  R13-R15. Three memory accesses. */
  private enter(wp: number, pc: number): void {
    const { wp: oldWp, pc: oldPc, st: oldSt } = this;
    this.wp = wp & 0xFFFE;
    this.wr(this.regAddr(13), oldWp);
    this.wr(this.regAddr(14), oldPc);
    this.wr(this.regAddr(15), oldSt);
    this.pc = pc & 0xFFFE;
    this.contextDepth++;
    this.lastLinkage = Linkage.Context;
    this.inhibit = true;
  }

  /** An interrupt entry: 22 clocks and five accesses. */
  private takeInterrupt(): void {
    const load = this.loadPending;
    const level = load ? 0 : this.interruptLevel;
    const vector = load ? VEC_LOAD : level << 2;
    this.idle = false;
    this.alu(3);
    const wp = this.rd(vector);
    const pc = this.rd(vector + 2);
    this.alu(3);
    this.enter(wp, pc);
    this.st = (this.st & ~ST_MASK) | (level > 0 ? level - 1 : 0);
    if (load) this.loadPending = false;
    this.onInterrupt?.(load ? -1 : level);
  }

  // ── Execution ───────────────────────────────────────────────────────────
  step(): void {
    if (this.interruptPending()) { this.takeInterrupt(); return; }
    this.inhibit = false;
    if (this.idle) { this.alu(1); return; }
    const op = this.fetch();
    this.alu(1);
    this.execute(op, 0);
  }

  /** Run a fetched and decoded instruction. */
  private execute(op: number, chain: number): void {
    if (op >= 0x4000) this.dualOperand(op);
    else if (op >= 0x2000) this.registerOperand(op);
    else if (op >= 0x1000) this.jumpOrBit(op);
    else if (op >= 0x0C00) this.alu(1);      // undefined
    else if (op >= 0x0800) this.shift(op);
    else if (op >= 0x0400) this.singleOperand(op, chain);
    else if (op >= 0x0200) this.immediate(op);
    else this.alu(1);                        // undefined
  }

  /** Two general operands: SZC S C A MOV SOC and their byte forms. */
  private dualOperand(op: number): void {
    const byte = (op & 0x1000) !== 0;
    const kind = op >> 13;                   // 2 SZC, 3 S, 4 C, 5 A, 6 MOV, 7 SOC
    const sa = this.operand(op & 0x3F, byte);
    let s = this.rd(sa);
    if (byte) s = (sa & 1) ? (s << 8) & 0xFF00 : s & 0xFF00;
    this.alu(1);
    const da = this.operand((op >> 6) & 0x3F, byte);
    const word = this.rd(da);
    const d = !byte ? word : (da & 1) ? (word << 8) & 0xFF00 : word & 0xFF00;
    let r: number;
    switch (kind) {
      case 2: r = d & ~s & 0xFFFF; this.compare(r, 0); break;
      case 3: r = this.sub(d, s); break;
      case 4:
        this.compare(s, d);
        if (byte) this.parity(s >> 8);
        this.alu(2);
        return;
      case 5: r = this.add(d, s); break;
      case 6: r = s; this.compare(r, 0); break;
      default: r = d | s; this.compare(r, 0); break;
    }
    if (byte) {
      this.parity(r >> 8);
      r = (da & 1) ? (word & 0xFF00) | (r >> 8) : r | (word & 0xFF);
    }
    this.alu(1);
    this.wr(da, r);
  }

  /** A general operand and a register, XOP number or CRU bit count. */
  private registerOperand(op: number): void {
    const kind = (op >> 10) & 7;
    const n = (op >> 6) & 15;
    if (kind === 4) { this.ldcr(op, n || 16); return; }
    if (kind === 5) { this.stcr(op, n || 16); return; }
    const sa = this.operand(op & 0x3F, false);
    const s = this.rd(sa);
    this.alu(1);
    if (kind === 3) {                        // XOP
      this.alu(4);
      const wp = this.rd(VEC_XOP + (n << 2));
      const pc = this.rd(VEC_XOP + 2 + (n << 2));
      this.wr((wp & 0xFFFE) + 22, sa);       // R11 of the new workspace
      this.alu(4);
      this.enter(wp, pc);
      this.st |= ST_X;
      return;
    }
    const da = this.regAddr(n);
    const d = this.rd(da);
    switch (kind) {
      case 0: this.flag(ST_EQ, (s & ~d) === 0); this.alu(2); return; // COC
      case 1: this.flag(ST_EQ, (s & d) === 0); this.alu(2); return;  // CZC
      case 2: {                              // XOR
        const r = s ^ d;
        this.compare(r, 0);
        this.alu(1);
        this.wr(da, r);
        return;
      }
      case 6: {                              // MPY
        const p = s * d;
        this.alu(19);
        this.wr(da, Math.floor(p / 0x10000));
        this.wr(da + 2, p & 0xFFFF);
        return;
      }
      default: {                             // DIV
        if (s <= d) {                        // the quotient needs over 16 bits
          this.flag(ST_OV, true);
          this.alu(3);
          return;
        }
        this.flag(ST_OV, false);
        this.alu(1);
        const n32 = d * 0x10000 + this.rd(da + 2);
        const q = Math.floor(n32 / s);
        let ones = 0;
        for (let b = q; b !== 0; b >>= 1) ones += b & 1;
        this.alu(37 + ones);
        this.wr(da, q);
        this.wr(da + 2, n32 - q * s);
      }
    }
  }

  /** The CRU address in R12 (its bits 3-14). */
  private cruBase(): number { return (this.rd(this.regAddr(12)) >> 1) & 0xFFF; }

  private ldcr(op: number, count: number): void {
    const byte = count <= 8;
    const sa = this.operand(op & 0x3F, byte);
    let s = this.rd(sa);
    if (byte) s = (sa & 1) ? s & 0xFF : s >> 8;
    this.compare(byte ? s << 8 : s, 0);
    if (byte) this.parity(s);
    this.alu(1);
    const base = this.cruBase();
    this.alu(5);
    for (let i = 0; i < count; i++) {
      this.cruOut((base + i) & 0xFFF, (s >> i) & 1);
      this.tStates += 2;
    }
  }

  private stcr(op: number, count: number): void {
    const byte = count <= 8;
    const da = this.operand(op & 0x3F, byte);
    const word = this.rd(da);
    this.alu(1);
    const base = this.cruBase();
    let v = 0;
    for (let i = 0; i < count; i++) {
      v |= (this.cruIn((base + i) & 0xFFF) & 1) << i;
      this.tStates += 2;
    }
    // Totals of 42, 44, 58 and 60 clocks: 21, 22, 29 and 30 machine cycles, of
    // which six are the accesses, decode and address.
    const total = count < 8 ? 21 : count === 8 ? 22 : count < 16 ? 29 : 30;
    this.alu(total - 6 - count);
    this.compare(byte ? v << 8 : v, 0);
    if (byte) {
      this.parity(v);
      v = (da & 1) ? (word & 0xFF00) | v : (v << 8) | (word & 0xFF);
    }
    this.wr(da, v);
  }

  private jumpOrBit(op: number): void {
    const kind = (op >> 8) & 15;
    const disp = ((op & 0xFF) ^ 0x80) - 0x80;
    if (kind >= 13) {                        // SBO, SBZ, TB
      const bit = (this.cruBase() + disp) & 0xFFF;
      this.alu(1);
      if (kind === 15) this.flag(ST_EQ, (this.cruIn(bit) & 1) !== 0);
      else this.cruOut(bit, kind === 13 ? 1 : 0);
      this.alu(2);
      return;
    }
    if (jumpTaken(kind, this.st)) {
      this.alu(3);
      this.pc = (this.pc + disp * 2) & 0xFFFF;
    } else this.alu(2);
  }

  private shift(op: number): void {
    const kind = (op >> 8) & 3;              // SRA, SRL, SLA, SRC
    const at = this.regAddr(op & 15);
    let count = (op >> 4) & 15;
    let v = this.rd(at);
    if (count === 0) {
      count = (this.rd(this.regAddr(0)) & 15) || 16;
      this.alu(5 + count);
    } else this.alu(2 + count);
    let carry = 0;
    let changed = false;
    for (let i = 0; i < count; i++) {
      if (kind === 2) {
        carry = v >> 15;
        const next = (v << 1) & 0xFFFF;
        if ((next ^ v) & 0x8000) changed = true;
        v = next;
      } else {
        carry = v & 1;
        const top = kind === 0 ? v & 0x8000 : kind === 3 ? carry << 15 : 0;
        v = (v >> 1) | top;
      }
    }
    this.compare(v, 0);
    this.flag(ST_C, carry !== 0);
    if (kind === 2) this.flag(ST_OV, changed);
    this.wr(at, v);
  }

  private singleOperand(op: number, chain: number): void {
    const kind = (op >> 6) & 15;
    if (kind >= 14) { this.alu(1); return; } // undefined
    const ea = this.operand(op & 0x3F, false);
    const v = this.rd(ea);
    let r: number;
    switch (kind) {
      case 0: {                              // BLWP
        this.alu(3);
        const pc = this.rd(ea + 2);
        this.alu(3);
        this.enter(v, pc);
        return;
      }
      case 1:                                // B
        this.alu(1);
        this.pc = ea & 0xFFFE;
        return;
      case 2:                                // X
        this.alu(1);
        if (chain < MAX_X_CHAIN) this.execute(v, chain + 1);
        return;
      case 10:                               // BL
        this.alu(2);
        this.wr(this.regAddr(11), this.pc);
        this.pc = ea & 0xFFFE;
        this.lastLinkage = Linkage.Branch;
        return;
      case 13:                               // ABS
        this.compare(v, 0);
        this.flag(ST_C, false);
        this.flag(ST_OV, v === 0x8000);
        this.alu(3);
        if (v & 0x8000) this.wr(ea, -v);
        return;
      case 3: r = 0; break;                  // CLR
      case 4: r = this.sub(0, v); this.alu(1); break; // NEG
      case 5: r = v ^ 0xFFFF; this.compare(r, 0); break; // INV
      case 6: r = this.add(v, 1); break;     // INC
      case 7: r = this.add(v, 2); break;     // INCT
      case 8: r = this.add(v, 0xFFFF); break; // DEC
      case 9: r = this.add(v, 0xFFFE); break; // DECT
      case 11: r = ((v << 8) | (v >> 8)) & 0xFFFF; break; // SWPB
      default: r = 0xFFFF; break;            // SETO
    }
    this.alu(1);
    this.wr(ea, r);
  }

  private immediate(op: number): void {
    const kind = (op >> 5) & 15;
    const at = this.regAddr(op & 15);
    switch (kind) {
      case 0: {                              // LI
        const v = this.fetch();
        this.compare(v, 0);
        this.alu(2);
        this.wr(at, v);
        return;
      }
      case 1: case 2: case 3: case 4: {      // AI, ANDI, ORI, CI
        const w = this.rd(at);
        this.alu(1);
        const i = this.fetch();
        if (kind === 4) { this.compare(w, i); this.alu(2); return; }
        const r = kind === 1 ? this.add(w, i) : kind === 2 ? w & i : w | i;
        if (kind !== 1) this.compare(r, 0);
        this.alu(1);
        this.wr(at, r);
        return;
      }
      case 5: this.alu(1); this.wr(at, this.wp); return; // STWP
      case 6: this.alu(1); this.wr(at, this.st); return; // STST
      case 7:                                // LWPI
        this.wp = this.fetch() & 0xFFFE;
        this.alu(2);
        return;
      case 8:                                // LIMI
        this.st = (this.st & ~ST_MASK) | (this.fetch() & ST_MASK);
        this.alu(5);
        return;
      case 9: this.alu(1); return;           // undefined
      case 12:                               // RTWP
        this.alu(1);
        this.st = this.rd(this.regAddr(15)) & ST_USED;
        this.pc = this.rd(this.regAddr(14)) & 0xFFFE;
        this.wp = this.rd(this.regAddr(13)) & 0xFFFE;
        this.alu(1);
        this.contextDepth--;
        return;
      default:                               // IDLE, RSET, CKON, CKOF, LREX
        this.alu(4);
        if (kind === 10) this.idle = true;
        else if (kind === 11) this.st &= ~ST_MASK;
        this.onExternal?.(kind & 7);
    }
  }

  // ── Snapshot state ──────────────────────────────────────────────────────
  saveState(w: StateSink): void {
    w.u16(this.pc); w.u16(this.wp); w.u16(this.st);
    w.f64(this.tStates);
    w.u8(this.interruptLevel & 0xFF);
    w.bool(this.loadPending); w.bool(this.idle); w.bool(this.inhibit);
  }

  /** Restore what `saveState` wrote. The bus hooks are the machine's and stay.
   *  The debugger's view of how deep the calls go starts again from here. */
  loadState(r: StateSource): void {
    this.pc = r.u16() & 0xFFFE; this.wp = r.u16() & 0xFFFE; this.st = r.u16() & ST_USED;
    this.tStates = r.f64();
    const level = r.u8();
    this.interruptLevel = level === 0xFF ? -1 : level;
    this.loadPending = r.bool(); this.idle = r.bool(); this.inhibit = r.bool();
    this.contextDepth = 0;
    this.lastLinkage = Linkage.None;
  }
}

/** Whether a jump is taken: `kind` is bits 8-11 of its opcode, 0 (JMP) to 12
 *  (JOP). */
export function jumpTaken(kind: number, st: number): boolean {
  switch (kind) {
    case 0: return true;                          // JMP
    case 1: return (st & (ST_AGT | ST_EQ)) === 0; // JLT
    case 2: return (st & ST_LGT) === 0 || (st & ST_EQ) !== 0; // JLE
    case 3: return (st & ST_EQ) !== 0;            // JEQ
    case 4: return (st & (ST_LGT | ST_EQ)) !== 0; // JHE
    case 5: return (st & ST_AGT) !== 0;           // JGT
    case 6: return (st & ST_EQ) === 0;            // JNE
    case 7: return (st & ST_C) === 0;             // JNC
    case 8: return (st & ST_C) !== 0;             // JOC
    case 9: return (st & ST_OV) === 0;            // JNO
    case 10: return (st & (ST_LGT | ST_EQ)) === 0; // JL
    case 11: return (st & ST_LGT) !== 0 && (st & ST_EQ) === 0; // JH
    default: return (st & ST_OP) !== 0;           // JOP
  }
}
