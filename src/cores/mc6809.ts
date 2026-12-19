/**
 * Motorola MC6809 CPU core.
 *
 * A commodity chip: the GCE Vectrex, the Dragon 32/64, the Tandy Color
 * Computer and Williams' arcade boards all run one. This core is
 * bus-cycle exact: every cycle of every instruction is a call on the bus,
 * and `tStates` counts them **as they happen**, so a machine's `read`/`write`
 * hook sees `tStates` equal to the number of the cycle making that access.
 * A machine whose chips are timed against the CPU (the Vectrex's 6522 drives
 * the beam) catches them up to `tStates` inside the hook and gets every
 * access on its true cycle — including the read or write in an instruction's
 * last cycle, where the 6809 does its data transfer.
 *
 * Cycle counts and sequences follow the Motorola MC6809 datasheet
 * (instruction tables, indexed-mode post-byte table, cycle-by-cycle
 * performance appendix). Dead cycles ("VMA", address $FFFF, R/W high) are
 * reads of $FFFF, which is what the bus shows; the byte is discarded. The
 * "don't care" cycle after an inherent opcode reads the next byte (PC+1).
 *
 * Behaviour the datasheet calls undefined follows hoglet67's 6809Decoder
 * wiki ("Undocumented 6809 Behaviours", from real-hardware bus traces):
 *   - H is left unchanged by SUB/SBC/CMP/NEG/ASL/ASR; SEX leaves V alone;
 *     DAA sets V = C xor bit 7 of the result.
 *   - Page-1 aliases: $01/$41/$51/$61/$71 NEG, $05… LSR, $02… XNC (NEG if
 *     C=0, COM if C=1), $0B… XDEC (DEC with C = operand≠0), $1B NOP,
 *     $38 4-cycle ANDCC, $4E/$5E CLR keeping C, $18 (flags from the next
 *     byte), $3E XRES, $14/$15/$CD halt-and-catch-fire, and the
 *     store-immediate opcodes $87/$C7/$8F/$CF.
 *   - $10/$11 prefixes: only the first counts, each extra one costs a cycle;
 *     an opcode the page does not define runs as its page-1 self (the prefix
 *     costing its cycle), except $10 $20 (long BRA), $10/$11 $3E (XSWI2,
 *     XFIRQ) and $10/$11 $C3/$D3/$E3/$F3 (flag-only ADDD / ADD to U|$FF00).
 * The store-immediate opcodes take N and Z from the *previous* instruction's
 * ALU group on real silicon; this core gives the default group's flags
 * (N=1, Z=0, V=0) only.
 *
 * UNVERIFIED (no hardware source found yet; no known Vectrex software
 * depends on them): the undefined indexed post-byte modes (low nibble 7, A
 * and E run as ,R; $xF without the indirect bit as a 16-bit address; each one
 * cycle beyond its fetches); ,R+ and ,-R with the indirect bit; SYNC's exit
 * timing; and TFR/EXG between
 * registers of different sizes, where an 8-bit source reads as $FF00|value
 * and an undefined register code reads $FFFF and ignores writes.
 *
 * Interrupts: NMI is edge-triggered and ignored after reset until S is first
 * loaded (LDS, LEAS, or TFR/EXG into S); FIRQ and IRQ are level-sensitive.
 * They are taken between instructions. `step()` runs either one instruction
 * or one interrupt entry (or one wait cycle in SYNC, CWAI, HCF or HALT).
 *
 * HALT (`setHALT`) is level-sensitive. Per the MC6809E datasheet, the CPU
 * stops at the end of the present instruction and stays stopped without loss
 * of state; E and Q keep running. While halted it takes no FIRQ or IRQ, but an
 * NMI edge is latched and taken once HALT is released. The buses float while
 * halted (BA = BS = 1); each halted cycle shows $FFFF here, like a dead cycle,
 * so a machine that times its chips off the bus hooks still sees every cycle.
 * The CoCo's disk controller uses HALT to hold the CPU until the FDC raises
 * DRQ. Leaving HALT, the CPU runs the next instruction before it looks at
 * the interrupt lines, so an NMI that arrived while it was halted is taken one
 * instruction late. Disk BASIC 1.1 needs this: the controller's INTRQ both
 * releases HALT and raises NMI after a sector's last byte, and the instruction
 * that stores that byte ($D884 STB ,X+, after LDB $FF4B) has to run before
 * the NMI handler takes the transfer loop away. UNVERIFIED on silicon, as are
 * HALT taking effect from inside SYNC or CWAI (modelled: yes, it holds the wait
 * state as it is), HALT during HCF (modelled: ignored), and no extra cycle on
 * release.
 *
 * The core never calls back into the machine.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

// ── Condition-code bits ─────────────────────────────────────────────────────
export const CC_C = 0x01; // Carry
export const CC_V = 0x02; // Overflow
export const CC_Z = 0x04; // Zero
export const CC_N = 0x08; // Negative
export const CC_I = 0x10; // IRQ mask
export const CC_H = 0x20; // Half carry
export const CC_F = 0x40; // FIRQ mask
export const CC_E = 0x80; // Entire state stacked

export const VEC_SWI3 = 0xFFF2;
export const VEC_SWI2 = 0xFFF4;
export const VEC_FIRQ = 0xFFF6;
export const VEC_IRQ = 0xFFF8;
export const VEC_SWI = 0xFFFA;
export const VEC_NMI = 0xFFFC;
export const VEC_RESET = 0xFFFE;

/** What the CPU is doing between instructions. */
export const M6809State = {
  Run: 0,
  /** SYNC: waiting for any interrupt line. */
  Sync: 1,
  /** CWAI: state stacked, waiting for an unmasked interrupt. */
  Cwai: 2,
  /** $14/$15/$CD: the address bus counts up until reset. */
  Hcf: 3,
} as const;
export type M6809State = typeof M6809State[keyof typeof M6809State];

/** Extra cycles of each indexed post-byte (bit 7 set) by its low nibble,
 *  non-indirect and indirect, from the datasheet's indexed-mode table.
 *  -1 marks a combination the datasheet leaves undefined. */
const IDX_CYCLES: readonly (readonly [number, number])[] = [
  [2, -1], // 0 ,R+
  [3, 6],  // 1 ,R++
  [2, -1], // 2 ,-R
  [3, 6],  // 3 ,--R
  [0, 3],  // 4 ,R
  [1, 4],  // 5 B,R
  [1, 4],  // 6 A,R
  [-1, -1], // 7 undefined
  [1, 4],  // 8 n8,R
  [4, 7],  // 9 n16,R
  [-1, -1], // A undefined
  [4, 7],  // B D,R
  [1, 4],  // C n8,PCR
  [5, 8],  // D n16,PCR
  [-1, -1], // E undefined
  [-1, 5], // F [n16]
];

export class MC6809 {
  // ── Registers ───────────────────────────────────────────────────────────
  a = 0;
  b = 0;
  x = 0;
  y = 0;
  u = 0;
  s = 0;
  pc = 0;
  dp = 0;
  cc = CC_I | CC_F;

  /** Cumulative bus-cycle count. During a bus hook it is the number of the
   *  cycle making the access. */
  tStates = 0;

  /** Level-sensitive FIRQ and IRQ inputs (true = asserted). */
  irqLine = false;
  firqLine = false;
  /** An NMI edge has been latched and not yet taken. */
  nmiPending = false;
  /** NMI is ignored from reset until S is first loaded. */
  nmiArmed = false;
  /** Level-sensitive HALT input (true = asserted, i.e. the pin is low). */
  haltLine = false;
  /** The CPU was halted at the last step: the next one fetches an instruction
   *  without looking at the interrupt lines (see the header). Not saved: a
   *  restored CPU with HALT asserted is taken to have been halted. */
  private resumeFetch = false;

  state: M6809State = M6809State.Run;
  /** The address the bus shows next while halted-and-catching-fire. */
  hcfAddress = 0;

  /** Called when the CPU has just entered an NMI, FIRQ or IRQ (not SWI), with
   *  the vector it took, after the stack pushes and with `tStates` past the
   *  entry. Null costs nothing. */
  onInterrupt: ((vector: number) => void) | null = null;

  /** Memory bus — wired by the machine before execution. */
  read: (addr: number) => number = () => 0xFF;
  write: (addr: number, val: number) => void = () => {};

  constructor() {
    this.reset();
  }

  /** Accumulator D: A high, B low. */
  get d(): number { return (this.a << 8) | this.b; }
  set d(v: number) { this.a = (v >> 8) & 0xFF; this.b = v & 0xFF; }

  /** The RESET line: masks FIRQ and IRQ, clears DP, disarms NMI, and fetches
   *  the reset vector. Registers other than CC and DP are not cleared on real
   *  silicon; zeroing them keeps runs reproducible. */
  reset(): void {
    this.a = this.b = 0;
    this.x = this.y = this.u = this.s = 0;
    this.dp = 0;
    this.cc = CC_I | CC_F;
    this.irqLine = this.firqLine = false;
    this.nmiPending = false;
    this.nmiArmed = false;
    this.resumeFetch = false;
    // RESET does not release HALT: the line is the board's. Leave it as set.
    this.state = M6809State.Run;
    this.hcfAddress = 0;
    this.tStates = 0;
    this.pc = ((this.read(VEC_RESET) & 0xFF) << 8) | (this.read(VEC_RESET + 1) & 0xFF);
  }

  setIRQ(asserted: boolean): void { this.irqLine = asserted; }
  setFIRQ(asserted: boolean): void { this.firqLine = asserted; }
  /** The HALT line. Takes effect at the next instruction boundary. */
  setHALT(asserted: boolean): void { this.haltLine = asserted; }

  /** True while HALT holds the CPU: the next `step()` is one idle cycle. */
  get halted(): boolean { return this.haltLine && this.state !== M6809State.Hcf; }
  /** An NMI edge. Ignored while NMI is disarmed (from reset until S is loaded). */
  nmi(): void { if (this.nmiArmed) this.nmiPending = true; }

  /** Whether the next `step()` enters an interrupt rather than running the
   *  instruction at pc. */
  interruptPending(): boolean {
    if (this.halted || this.resumeFetch || this.state === M6809State.Hcf || this.state === M6809State.Sync) return false;
    return this.nmiPending
      || (this.firqLine && (this.cc & CC_F) === 0)
      || (this.irqLine && (this.cc & CC_I) === 0);
  }

  // ── Bus cycles ──────────────────────────────────────────────────────────
  protected rd(addr: number): number {
    const v = this.read(addr) & 0xFF;
    this.tStates++;
    return v;
  }
  protected wr(addr: number, val: number): void {
    this.write(addr, val & 0xFF);
    this.tStates++;
  }
  /** A dead cycle: $FFFF on the address bus, R/W high, data ignored. */
  protected dead(): void {
    this.read(0xFFFF);
    this.tStates++;
  }
  /** The "don't care" read of the byte after an inherent opcode. */
  protected dummy(): void {
    this.read(this.pc);
    this.tStates++;
  }
  protected fetch(): number {
    const v = this.rd(this.pc);
    this.pc = (this.pc + 1) & 0xFFFF;
    return v;
  }
  protected fetch16(): number {
    const hi = this.fetch();
    return (hi << 8) | this.fetch();
  }
  protected rd16(addr: number): number {
    const hi = this.rd(addr);
    return (hi << 8) | this.rd((addr + 1) & 0xFFFF);
  }
  protected wr16(addr: number, v: number): void {
    this.wr(addr, (v >> 8) & 0xFF);
    this.wr((addr + 1) & 0xFFFF, v & 0xFF);
  }

  protected pushS(v: number): void { this.s = (this.s - 1) & 0xFFFF; this.wr(this.s, v); }
  protected pullS(): number { const v = this.rd(this.s); this.s = (this.s + 1) & 0xFFFF; return v; }
  protected pushU(v: number): void { this.u = (this.u - 1) & 0xFFFF; this.wr(this.u, v); }
  protected pullU(): number { const v = this.rd(this.u); this.u = (this.u + 1) & 0xFFFF; return v; }
  /** Words go on the stack low byte first, so they sit big-endian in memory. */
  protected pushS16(v: number): void { this.pushS(v & 0xFF); this.pushS((v >> 8) & 0xFF); }
  protected pullS16(): number { const hi = this.pullS(); return (hi << 8) | this.pullS(); }

  // ── Flags ───────────────────────────────────────────────────────────────
  protected nz8(v: number): void {
    this.cc = (this.cc & ~(CC_N | CC_Z)) | (v & 0x80 ? CC_N : 0) | ((v & 0xFF) === 0 ? CC_Z : 0);
  }
  protected nz16(v: number): void {
    this.cc = (this.cc & ~(CC_N | CC_Z)) | (v & 0x8000 ? CC_N : 0) | ((v & 0xFFFF) === 0 ? CC_Z : 0);
  }
  /** N, Z from the value; V cleared (loads, stores, logic). */
  protected nz8v0(v: number): void { this.nz8(v); this.cc &= ~CC_V; }
  protected nz16v0(v: number): void { this.nz16(v); this.cc &= ~CC_V; }

  protected add8(l: number, r: number, carry: number): number {
    const res = l + r + carry;
    let cc = this.cc & ~(CC_H | CC_N | CC_Z | CC_V | CC_C);
    if ((l ^ r ^ res) & 0x10) cc |= CC_H;
    if (res & 0x80) cc |= CC_N;
    if ((res & 0xFF) === 0) cc |= CC_Z;
    if ((l ^ res) & (r ^ res) & 0x80) cc |= CC_V;
    if (res & 0x100) cc |= CC_C;
    this.cc = cc;
    return res & 0xFF;
  }
  /** Subtract; H is left unchanged (hoglet67). */
  protected sub8(l: number, r: number, borrow: number): number {
    const res = l - r - borrow;
    let cc = this.cc & ~(CC_N | CC_Z | CC_V | CC_C);
    if (res & 0x80) cc |= CC_N;
    if ((res & 0xFF) === 0) cc |= CC_Z;
    if ((l ^ r) & (l ^ res) & 0x80) cc |= CC_V;
    if (res & 0x100) cc |= CC_C;
    this.cc = cc;
    return res & 0xFF;
  }
  protected add16(l: number, r: number): number {
    const res = l + r;
    let cc = this.cc & ~(CC_N | CC_Z | CC_V | CC_C);
    if (res & 0x8000) cc |= CC_N;
    if ((res & 0xFFFF) === 0) cc |= CC_Z;
    if ((l ^ res) & (r ^ res) & 0x8000) cc |= CC_V;
    if (res & 0x10000) cc |= CC_C;
    this.cc = cc;
    return res & 0xFFFF;
  }
  protected sub16(l: number, r: number): number {
    const res = l - r;
    let cc = this.cc & ~(CC_N | CC_Z | CC_V | CC_C);
    if (res & 0x8000) cc |= CC_N;
    if ((res & 0xFFFF) === 0) cc |= CC_Z;
    if ((l ^ r) & (l ^ res) & 0x8000) cc |= CC_V;
    if (res & 0x10000) cc |= CC_C;
    this.cc = cc;
    return res & 0xFFFF;
  }

  /**
   * The read-modify-write group (low nibble of $0x/$4x/$5x/$6x/$7x), applied
   * to `v`. Returns the result, or -1 for TST, which writes nothing.
   */
  protected rmw(kind: number, v: number): number {
    let cc = this.cc;
    let r: number;
    switch (kind) {
      case 0x0: case 0x1: // NEG
        return this.sub8(0, v, 0);
      case 0x2: // XNC: NEG if C=0, COM if C=1
        if ((cc & CC_C) === 0) return this.sub8(0, v, 0);
        r = ~v & 0xFF;
        this.cc = (cc & ~CC_V) | CC_C; this.nz8(r);
        return r;
      case 0x3: // COM
        r = ~v & 0xFF;
        this.cc = (cc & ~CC_V) | CC_C; this.nz8(r);
        return r;
      case 0x4: case 0x5: // LSR: N cleared, V unchanged
        r = v >> 1;
        this.cc = (cc & ~(CC_N | CC_Z | CC_C)) | (v & 1 ? CC_C : 0) | (r === 0 ? CC_Z : 0);
        return r;
      case 0x6: // ROR: V unchanged
        r = (v >> 1) | (cc & CC_C ? 0x80 : 0);
        this.cc = (cc & ~CC_C) | (v & 1 ? CC_C : 0); this.nz8(r);
        return r;
      case 0x7: // ASR: V unchanged, H unchanged
        r = (v >> 1) | (v & 0x80);
        this.cc = (cc & ~CC_C) | (v & 1 ? CC_C : 0); this.nz8(r);
        return r;
      case 0x8: // ASL/LSL: V = b7 xor b6
        r = (v << 1) & 0xFF;
        this.cc = (cc & ~(CC_C | CC_V)) | (v & 0x80 ? CC_C : 0) | (((v ^ (v << 1)) & 0x80) ? CC_V : 0);
        this.nz8(r);
        return r;
      case 0x9: // ROL: V = b7 xor b6
        r = ((v << 1) | (cc & CC_C)) & 0xFF;
        this.cc = (cc & ~(CC_C | CC_V)) | (v & 0x80 ? CC_C : 0) | (((v ^ (v << 1)) & 0x80) ? CC_V : 0);
        this.nz8(r);
        return r;
      case 0xA: // DEC: V when the operand was $80; C unchanged
        r = (v - 1) & 0xFF;
        this.cc = (cc & ~CC_V) | (v === 0x80 ? CC_V : 0); this.nz8(r);
        return r;
      case 0xB: // XDEC: DEC, and C = operand non-zero
        r = (v - 1) & 0xFF;
        this.cc = (cc & ~(CC_V | CC_C)) | (v === 0x80 ? CC_V : 0) | (v !== 0 ? CC_C : 0); this.nz8(r);
        return r;
      case 0xC: // INC: V when the operand was $7F; C unchanged
        r = (v + 1) & 0xFF;
        this.cc = (cc & ~CC_V) | (v === 0x7F ? CC_V : 0); this.nz8(r);
        return r;
      case 0xD: // TST
        this.nz8v0(v);
        return -1;
      case 0xE: // XCLR (only reached from $4E/$5E): CLR keeping C
        this.cc = (cc & ~(CC_N | CC_V)) | CC_Z;
        return 0;
      default: // 0xF CLR
        this.cc = (cc & ~(CC_N | CC_V | CC_C)) | CC_Z;
        return 0;
    }
  }

  // ── Addressing ──────────────────────────────────────────────────────────
  /** Direct page: the offset, then a dead cycle. */
  protected eaDirect(): number {
    const ea = (this.dp << 8) | this.fetch();
    this.dead();
    return ea;
  }
  /** Extended: the address, then a dead cycle. */
  protected eaExtended(): number {
    const ea = this.fetch16();
    this.dead();
    return ea;
  }

  protected idxReg(r: number): number {
    switch (r) { case 0: return this.x; case 1: return this.y; case 2: return this.u; default: return this.s; }
  }
  protected setIdxReg(r: number, v: number): void {
    v &= 0xFFFF;
    switch (r) { case 0: this.x = v; break; case 1: this.y = v; break; case 2: this.u = v; break; default: this.s = v; }
  }

  /**
   * Indexed: the post-byte, its offset bytes, the mode's extra cycles and,
   * for an indirect mode, the pointer read — then the dead cycle every
   * indexed instruction has. Returns the effective address.
   *
   * The first of those non-fetch cycles reads the next byte (PC), the rest
   * are $FFFF. Measured through a Vectrex's open bus (Vectrex_EMU's open-bus
   * cart and its owner's photo): LDA ,X of an undriven address returns the
   * following opcode, so ,R's one idle cycle reads PC; LDD 1,X and LDB ,X+
   * return the $FFFF byte, so their last idle cycle is a dead one.
   * UNVERIFIED for the modes that fetch offset bytes and the indirect ones.
   */
  protected eaIndexed(): number {
    const post = this.fetch();
    const r = (post >> 5) & 3;
    if ((post & 0x80) === 0) {
      // 5-bit signed offset: +1 cycle.
      const off = (post & 0x10) ? (post & 0x1F) - 0x20 : post & 0x1F;
      this.dummy();
      this.dead();
      return (this.idxReg(r) + off) & 0xFFFF;
    }
    const mode = post & 0x0F;
    const indirect = (post & 0x10) !== 0;
    let ea: number;
    let fetched = 0;
    const reg = this.idxReg(r);
    switch (mode) {
      case 0x0: ea = reg; this.setIdxReg(r, reg + 1); break;
      case 0x1: ea = reg; this.setIdxReg(r, reg + 2); break;
      case 0x2: ea = (reg - 1) & 0xFFFF; this.setIdxReg(r, ea); break;
      case 0x3: ea = (reg - 2) & 0xFFFF; this.setIdxReg(r, ea); break;
      case 0x4: ea = reg; break;
      case 0x5: ea = (reg + ((this.b ^ 0x80) - 0x80)) & 0xFFFF; break;
      case 0x6: ea = (reg + ((this.a ^ 0x80) - 0x80)) & 0xFFFF; break;
      case 0x8: { const o = this.fetch(); fetched = 1; ea = (reg + ((o ^ 0x80) - 0x80)) & 0xFFFF; break; }
      case 0x9: { const o = this.fetch16(); fetched = 2; ea = (reg + o) & 0xFFFF; break; }
      case 0xB: ea = (reg + this.d) & 0xFFFF; break;
      case 0xC: { const o = this.fetch(); fetched = 1; ea = (this.pc + ((o ^ 0x80) - 0x80)) & 0xFFFF; break; }
      case 0xD: { const o = this.fetch16(); fetched = 2; ea = (this.pc + o) & 0xFFFF; break; }
      case 0xF: { ea = this.fetch16(); fetched = 2; break; }
      default: ea = reg; break; // 7, A, E: UNVERIFIED — treated as ,R
    }
    let extra = IDX_CYCLES[mode][indirect ? 1 : 0];
    if (extra < 0) {
      // UNVERIFIED undefined combinations: ,R+ / ,-R indirect take their
      // non-indirect cost plus the pointer read; the rest cost one cycle
      // beyond what they fetched.
      if (indirect && (mode === 0x0 || mode === 0x2)) extra = IDX_CYCLES[mode][0] + 3;
      else extra = fetched + 1 + (indirect ? 3 : 0);
    }
    let deads = extra - fetched - (indirect ? 2 : 0);
    let first = true;
    while (deads-- > 0) {
      if (first) { this.dummy(); first = false; } else this.dead();
    }
    if (indirect) ea = this.rd16(ea);
    if (first) this.dummy(); else this.dead();
    return ea;
  }

  // ── Register file for TFR/EXG ───────────────────────────────────────────
  /** UNVERIFIED size mixing: an 8-bit register reads as $FF00|value; an
   *  undefined code reads $FFFF. */
  protected tfrGet(code: number): number {
    switch (code) {
      case 0x0: return this.d;
      case 0x1: return this.x;
      case 0x2: return this.y;
      case 0x3: return this.u;
      case 0x4: return this.s;
      case 0x5: return this.pc;
      case 0x8: return 0xFF00 | this.a;
      case 0x9: return 0xFF00 | this.b;
      case 0xA: return 0xFF00 | this.cc;
      case 0xB: return 0xFF00 | this.dp;
      default: return 0xFFFF;
    }
  }
  protected tfrSet(code: number, v: number): void {
    switch (code) {
      case 0x0: this.d = v & 0xFFFF; break;
      case 0x1: this.x = v & 0xFFFF; break;
      case 0x2: this.y = v & 0xFFFF; break;
      case 0x3: this.u = v & 0xFFFF; break;
      case 0x4: this.s = v & 0xFFFF; this.nmiArmed = true; break;
      case 0x5: this.pc = v & 0xFFFF; break;
      case 0x8: this.a = v & 0xFF; break;
      case 0x9: this.b = v & 0xFF; break;
      case 0xA: this.cc = v & 0xFF; break;
      case 0xB: this.dp = v & 0xFF; break;
      default: break;
    }
  }

  // ── Interrupts ──────────────────────────────────────────────────────────
  /** Stack the entire state, E set (CC last, so it holds E). */
  protected stackAll(): void {
    this.cc |= CC_E;
    this.pushS16(this.pc);
    this.pushS16(this.u);
    this.pushS16(this.y);
    this.pushS16(this.x);
    this.pushS(this.dp);
    this.pushS(this.b);
    this.pushS(this.a);
    this.pushS(this.cc);
  }

  /** Hardware interrupt entry: 19 cycles (NMI/IRQ) or 10 (FIRQ). */
  protected takeInterrupt(vector: number, full: boolean, mask: number): void {
    this.dummy();
    this.dummy();
    this.dead();
    if (full) {
      this.stackAll();
    } else {
      this.cc &= ~CC_E;
      this.pushS16(this.pc);
      this.pushS(this.cc);
    }
    this.cc |= mask;
    this.dead();
    this.pc = this.rd16(vector);
    this.dead();
    if (this.onInterrupt !== null) this.onInterrupt(vector);
  }

  /** SWI-type entry after the opcode: 19 cycles for SWI including it. */
  protected softwareInterrupt(vector: number, mask: number, setE: boolean): void {
    this.dummy();
    this.dead();
    if (setE) this.stackAll();
    else {
      // XRES / XSWI2 / XFIRQ: the whole state, but E is not set explicitly.
      this.pushS16(this.pc); this.pushS16(this.u); this.pushS16(this.y); this.pushS16(this.x);
      this.pushS(this.dp); this.pushS(this.b); this.pushS(this.a); this.pushS(this.cc);
    }
    this.cc |= mask;
    this.dead();
    this.pc = this.rd16(vector);
    this.dead();
  }

  // ── Execution ───────────────────────────────────────────────────────────
  /** Run one instruction, one interrupt entry, or one wait cycle. */
  step(): void {
    if (this.halted) {
      this.dead();
      if (this.state === M6809State.Run) this.resumeFetch = true;
      return;
    }
    switch (this.state) {
      case M6809State.Hcf:
        this.read(this.hcfAddress);
        this.tStates++;
        this.hcfAddress = (this.hcfAddress + 1) & 0xFFFF;
        return;
      case M6809State.Sync:
        // Any interrupt line ends SYNC, masked or not. UNVERIFIED: two cycles
        // to leave, which gives the datasheet's minimum of four.
        if (!(this.nmiPending || this.firqLine || this.irqLine)) { this.dead(); return; }
        this.state = M6809State.Run;
        this.dead();
        this.dead();
        break;
      case M6809State.Cwai: {
        let vector = -1, mask = 0;
        if (this.nmiPending) { this.nmiPending = false; vector = VEC_NMI; mask = CC_I | CC_F; }
        else if (this.firqLine && !(this.cc & CC_F)) { vector = VEC_FIRQ; mask = CC_I | CC_F; }
        else if (this.irqLine && !(this.cc & CC_I)) { vector = VEC_IRQ; mask = CC_I; }
        if (vector < 0) { this.dead(); return; }
        // Already stacked with E set: mask, vector, done.
        this.state = M6809State.Run;
        this.cc |= mask;
        this.dead();
        this.pc = this.rd16(vector);
        this.dead();
        if (this.onInterrupt !== null) this.onInterrupt(vector);
        return;
      }
      default:
        break;
    }

    if (this.resumeFetch) {
      this.resumeFetch = false;
    } else if (this.nmiPending) {
      this.nmiPending = false;
      this.takeInterrupt(VEC_NMI, true, CC_I | CC_F);
      return;
    } else if (this.firqLine && !(this.cc & CC_F)) {
      this.takeInterrupt(VEC_FIRQ, false, CC_I | CC_F);
      return;
    } else if (this.irqLine && !(this.cc & CC_I)) {
      this.takeInterrupt(VEC_IRQ, true, CC_I);
      return;
    }

    let op = this.fetch();
    let page = 0;
    while (op === 0x10 || op === 0x11) {
      // Only the first prefix counts; each later one costs its fetch cycle.
      if (page === 0) page = op;
      op = this.fetch();
    }
    if (page === 0x10) this.execPage2(op);
    else if (page === 0x11) this.execPage3(op);
    else this.exec(op, 0);
  }

  /** Page 2 ($10): long branches, SWI2, CMPD/CMPY, LDY/STY, LDS/STS. */
  protected execPage2(op: number): void {
    if (op >= 0x20 && op <= 0x2F) {
      // LBcc (and the undocumented $10 $20, a long BRA): 5 cycles with the
      // prefix, 6 when taken.
      const off = this.fetch16();
      this.dead();
      if (this.cond(op & 0x0F)) { this.dead(); this.pc = (this.pc + off) & 0xFFFF; }
      return;
    }
    if (op === 0x3F) { this.softwareInterrupt(VEC_SWI2, 0, true); return; }
    if (op === 0x3E) { this.softwareInterrupt(VEC_SWI2, 0, false); return; } // XSWI2
    this.exec(op, 0x10);
  }

  /** Page 3 ($11): SWI3, CMPU/CMPS. */
  protected execPage3(op: number): void {
    if (op === 0x3F) { this.softwareInterrupt(VEC_SWI3, 0, true); return; }
    if (op === 0x3E) { this.softwareInterrupt(VEC_FIRQ, 0, false); return; } // XFIRQ
    this.exec(op, 0x11);
  }

  protected cond(c: number): boolean {
    const cc = this.cc;
    switch (c) {
      case 0x0: return true;                                   // BRA
      case 0x1: return false;                                  // BRN
      case 0x2: return (cc & (CC_C | CC_Z)) === 0;             // BHI
      case 0x3: return (cc & (CC_C | CC_Z)) !== 0;             // BLS
      case 0x4: return (cc & CC_C) === 0;                      // BCC
      case 0x5: return (cc & CC_C) !== 0;                      // BCS
      case 0x6: return (cc & CC_Z) === 0;                      // BNE
      case 0x7: return (cc & CC_Z) !== 0;                      // BEQ
      case 0x8: return (cc & CC_V) === 0;                      // BVC
      case 0x9: return (cc & CC_V) !== 0;                      // BVS
      case 0xA: return (cc & CC_N) === 0;                      // BPL
      case 0xB: return (cc & CC_N) !== 0;                      // BMI
      case 0xC: return ((cc & CC_N) !== 0) === ((cc & CC_V) !== 0); // BGE
      case 0xD: return ((cc & CC_N) !== 0) !== ((cc & CC_V) !== 0); // BLT
      case 0xE: return (cc & CC_Z) === 0 && ((cc & CC_N) !== 0) === ((cc & CC_V) !== 0); // BGT
      default: return (cc & CC_Z) !== 0 || ((cc & CC_N) !== 0) !== ((cc & CC_V) !== 0); // BLE
    }
  }

  /** Execute a page-1 opcode (or a page-2/3 opcode that shares its row). */
  protected exec(op: number, page: number): void {
    if (op < 0x10) { this.execRmwMemory(op & 0x0F, this.eaDirect()); return; }
    if (op >= 0x60 && op < 0x80) {
      const ea = op < 0x70 ? this.eaIndexed() : this.eaExtended();
      this.execRmwMemory(op & 0x0F, ea);
      return;
    }
    if (op >= 0x40 && op < 0x60) {
      this.dummy();
      const kind = op & 0x0F;
      if (op < 0x50) { const r = this.rmw(kind, this.a); if (r >= 0) this.a = r; }
      else { const r = this.rmw(kind, this.b); if (r >= 0) this.b = r; }
      return;
    }
    if (op >= 0x80) { this.execAlu(op, page); return; }
    if (op >= 0x20 && op < 0x30) {
      const off = this.fetch();
      this.dead();
      if (this.cond(op & 0x0F)) this.pc = (this.pc + ((off ^ 0x80) - 0x80)) & 0xFFFF;
      return;
    }
    this.execMisc(op);
  }

  /** $0x/$6x/$7x: read, modify, write (TST: no write; JMP: no access). */
  protected execRmwMemory(kind: number, ea: number): void {
    if (kind === 0xE) { this.pc = ea; return; } // JMP
    const v = this.rd(ea);
    const r = this.rmw(kind, v);
    this.dead();
    if (r < 0) { this.dead(); return; } // TST: a second dead cycle instead of the write
    this.wr(ea, r);
  }

  /** $10-$3F. */
  protected execMisc(op: number): void {
    switch (op) {
      case 0x12: case 0x1B: // NOP (and its undocumented twin)
        this.dummy();
        return;
      case 0x13: // SYNC
        this.dummy();
        this.state = M6809State.Sync;
        return;
      case 0x14: case 0x15: // halt-and-catch-fire
        this.state = M6809State.Hcf;
        this.hcfAddress = this.pc;
        return;
      case 0x16: { // LBRA
        const off = this.fetch16();
        this.dead();
        this.dead();
        this.pc = (this.pc + off) & 0xFFFF;
        return;
      }
      case 0x17: { // LBSR
        const off = this.fetch16();
        this.dead();
        this.dead();
        this.rd((this.pc + off) & 0xFFFF);
        this.dead();
        this.pushS16(this.pc);
        this.pc = (this.pc + off) & 0xFFFF;
        return;
      }
      case 0x18: { // X18: flags from the old flags and the next byte (not consumed)
        const b = this.rd(this.pc);
        this.dead();
        const cc = this.cc;
        const bit = (v: number, n: number): number => (v >> n) & 1;
        const e = bit(cc, 6) & bit(b, 6);
        const f = bit(cc, 5) & bit(b, 5);
        const h = bit(cc, 4) & bit(b, 4);
        const i = bit(cc, 3) & bit(b, 3);
        const n = bit(cc, 2) & bit(b, 2);
        const z = bit(cc, 1) & bit(b, 1);
        const v = (bit(cc, 0) & bit(b, 0)) | (bit(cc, 2) & bit(b, 2));
        this.cc = (e << 7) | (f << 6) | (h << 5) | (i << 4) | (n << 3) | (z << 2) | (v << 1);
        return;
      }
      case 0x19: { // DAA
        this.dummy();
        const a = this.a;
        const lsn = a & 0x0F, msn = a >> 4;
        let cf = 0;
        if ((this.cc & CC_H) || lsn > 9) cf |= 0x06;
        if ((this.cc & CC_C) || msn > 9 || (msn > 8 && lsn > 9)) cf |= 0x60;
        const r = a + cf;
        const c = (this.cc & CC_C) || (r & 0x100) ? CC_C : 0;
        this.a = r & 0xFF;
        this.cc = (this.cc & ~(CC_C | CC_V)) | c | (((c ? 1 : 0) ^ (this.a >> 7)) ? CC_V : 0);
        this.nz8(this.a);
        return;
      }
      case 0x1A: // ORCC
        this.cc |= this.fetch();
        this.dead();
        return;
      case 0x1C: // ANDCC
        this.cc &= this.fetch();
        this.dead();
        return;
      case 0x1D: { // SEX: V unchanged (hoglet67)
        this.dummy();
        this.a = this.b & 0x80 ? 0xFF : 0;
        this.nz16(this.d);
        return;
      }
      case 0x1E: { // EXG
        const post = this.fetch();
        for (let k = 0; k < 6; k++) this.dead();
        const r1 = post >> 4, r2 = post & 0x0F;
        const v1 = this.tfrGet(r1), v2 = this.tfrGet(r2);
        this.tfrSet(r1, v2);
        this.tfrSet(r2, v1);
        return;
      }
      case 0x1F: { // TFR
        const post = this.fetch();
        for (let k = 0; k < 4; k++) this.dead();
        this.tfrSet(post & 0x0F, this.tfrGet(post >> 4));
        return;
      }
      case 0x30: case 0x31: { // LEAX, LEAY: Z only
        const ea = this.eaIndexed();
        this.dead();
        if (op === 0x30) this.x = ea; else this.y = ea;
        this.cc = (this.cc & ~CC_Z) | (ea === 0 ? CC_Z : 0);
        return;
      }
      case 0x32: { // LEAS
        const ea = this.eaIndexed();
        this.dead();
        this.s = ea;
        this.nmiArmed = true;
        return;
      }
      case 0x33: { // LEAU
        const ea = this.eaIndexed();
        this.dead();
        this.u = ea;
        return;
      }
      case 0x34: this.pushRegs(this.fetch(), true); return;  // PSHS
      case 0x35: this.pullRegs(this.fetch(), true); return;  // PULS
      case 0x36: this.pushRegs(this.fetch(), false); return; // PSHU
      case 0x37: this.pullRegs(this.fetch(), false); return; // PULU
      case 0x38: // XANDCC: a 4-cycle ANDCC
        this.cc &= this.fetch();
        this.dead();
        this.dead();
        return;
      case 0x39: // RTS
        this.dummy();
        this.pc = this.pullS16();
        this.dead();
        return;
      case 0x3A: // ABX
        this.dummy();
        this.dead();
        this.x = (this.x + this.b) & 0xFFFF;
        return;
      case 0x3B: { // RTI
        this.dummy();
        this.cc = this.pullS();
        if (this.cc & CC_E) {
          this.a = this.pullS();
          this.b = this.pullS();
          this.dp = this.pullS();
          this.x = this.pullS16();
          this.y = this.pullS16();
          this.u = this.pullS16();
        }
        this.pc = this.pullS16();
        this.dead();
        return;
      }
      case 0x3C: // CWAI
        this.cc &= this.fetch();
        this.dead();
        this.stackAll();
        this.dead();
        this.state = M6809State.Cwai;
        return;
      case 0x3D: { // MUL: Z from D, C from bit 7 of the result
        this.dummy();
        for (let k = 0; k < 9; k++) this.dead();
        const r = this.a * this.b;
        this.d = r;
        this.cc = (this.cc & ~(CC_Z | CC_C)) | (r === 0 ? CC_Z : 0) | (r & 0x80 ? CC_C : 0);
        return;
      }
      case 0x3E: // XRES: SWI through the reset vector, no mask change
        this.softwareInterrupt(VEC_RESET, 0, false);
        return;
      case 0x3F: // SWI
        this.softwareInterrupt(VEC_SWI, CC_I | CC_F, true);
        return;
      default:
        // $10/$11 never reach here; every other $1x-$3x opcode is handled.
        this.dummy();
        return;
    }
  }

  /** PSHS/PSHU: 5 cycles + 1 per byte. PC first, CC last. */
  protected pushRegs(post: number, sys: boolean): void {
    this.dead();
    this.dead();
    this.dead();
    const push = sys ? (v: number) => this.pushS(v) : (v: number) => this.pushU(v);
    const push16 = (v: number) => { push(v & 0xFF); push((v >> 8) & 0xFF); };
    if (post & 0x80) push16(this.pc);
    if (post & 0x40) push16(sys ? this.u : this.s);
    if (post & 0x20) push16(this.y);
    if (post & 0x10) push16(this.x);
    if (post & 0x08) push(this.dp);
    if (post & 0x04) push(this.b);
    if (post & 0x02) push(this.a);
    if (post & 0x01) push(this.cc);
  }

  /** PULS/PULU: 5 cycles + 1 per byte. CC first, PC last. */
  protected pullRegs(post: number, sys: boolean): void {
    this.dead();
    this.dead();
    const pull = sys ? () => this.pullS() : () => this.pullU();
    const pull16 = () => { const hi = pull(); return (hi << 8) | pull(); };
    if (post & 0x01) this.cc = pull();
    if (post & 0x02) this.a = pull();
    if (post & 0x04) this.b = pull();
    if (post & 0x08) this.dp = pull();
    if (post & 0x10) this.x = pull16();
    if (post & 0x20) this.y = pull16();
    if (post & 0x40) {
      if (sys) this.u = pull16();
      else { this.s = pull16(); this.nmiArmed = true; }
    }
    if (post & 0x80) this.pc = pull16();
    // The stack pointer is read once more after the last pull.
    this.rd(sys ? this.s : this.u);
  }

  /** $80-$FF: the accumulator/16-bit register rows. */
  protected execAlu(op: number, page: number): void {
    const mode = (op >> 4) & 3; // 0 imm, 1 direct, 2 indexed, 3 extended
    const bSide = (op & 0x40) !== 0;
    const col = op & 0x0F;

    // ── The 16-bit columns ────────────────────────────────────────────────
    if (col === 0x3 || col === 0xC || col === 0xE || col === 0xF || (col === 0xD && bSide)) {
      this.execAlu16(page, mode, bSide, col);
      return;
    }
    if (col === 0xD) { // BSR / JSR (A side)
      if (mode === 0) { // BSR
        const off = this.fetch();
        this.dead();
        const target = (this.pc + ((off ^ 0x80) - 0x80)) & 0xFFFF;
        this.rd(target);
        this.dead();
        this.pushS16(this.pc);
        this.pc = target;
        return;
      }
      const ea = mode === 1 ? this.eaDirect() : mode === 2 ? this.eaIndexed() : this.eaExtended();
      this.rd(ea);
      this.dead();
      this.pushS16(this.pc);
      this.pc = ea;
      return;
    }

    // ── 8-bit accumulator operations ──────────────────────────────────────
    if (col === 0x7) {
      if (mode === 0) {
        // XSTA/XSTB #imm. Unprefixed: the byte is read and dropped, nothing is
        // stored. Prefixed: the register is written over the immediate byte.
        if (page === 0) this.fetch();
        else { this.wr(this.pc, bSide ? this.b : this.a); this.pc = (this.pc + 1) & 0xFFFF; }
        this.cc = (this.cc & ~(CC_Z | CC_V)) | CC_N;
        return;
      }
      const ea = mode === 1 ? this.eaDirect() : mode === 2 ? this.eaIndexed() : this.eaExtended();
      const v = bSide ? this.b : this.a;
      this.wr(ea, v);
      this.nz8v0(v);
      return;
    }
    let m: number;
    if (mode === 0) m = this.fetch();
    else m = this.rd(mode === 1 ? this.eaDirect() : mode === 2 ? this.eaIndexed() : this.eaExtended());
    const acc = bSide ? this.b : this.a;
    let r = -1;
    switch (col) {
      case 0x0: r = this.sub8(acc, m, 0); break;                       // SUB
      case 0x1: this.sub8(acc, m, 0); break;                           // CMP
      case 0x2: r = this.sub8(acc, m, this.cc & CC_C); break;          // SBC
      case 0x4: r = acc & m; this.nz8v0(r); break;                     // AND
      case 0x5: this.nz8v0(acc & m); break;                            // BIT
      case 0x6: r = m; this.nz8v0(r); break;                           // LD
      case 0x8: r = acc ^ m; this.nz8v0(r); break;                     // EOR
      case 0x9: r = this.add8(acc, m, this.cc & CC_C); break;          // ADC
      case 0xA: r = acc | m; this.nz8v0(r); break;                     // OR
      case 0xB: r = this.add8(acc, m, 0); break;                       // ADD
      default: break;
    }
    if (r >= 0) { if (bSide) this.b = r; else this.a = r; }
  }

  /** The 16-bit columns: SUBD/ADDD/CMPD/CMPU/XADD, CMPX/CMPY/CMPS/LDD,
   *  LDX/LDY/LDU/LDS, STX/STY/STU/STS, STD. */
  protected execAlu16(page: number, mode: number, bSide: boolean, col: number): void {
    // Store-immediate quirks ($8F/$CF and their prefixed forms).
    if (mode === 0 && col === 0xF) {
      this.fetch(); // MSB read and dropped
      const v = bSide ? (page === 0x10 ? this.s : this.u) : (page === 0x10 ? this.y : this.x);
      this.wr(this.pc, v & 0xFF);
      this.pc = (this.pc + 1) & 0xFFFF;
      this.cc = (this.cc & ~(CC_Z | CC_V)) | CC_N;
      return;
    }
    if (mode === 0 && col === 0xD) { // $CD: halt-and-catch-fire
      this.state = M6809State.Hcf;
      this.hcfAddress = this.pc;
      return;
    }

    const stores = col === 0xF || col === 0xD;
    let ea = 0;
    if (mode === 1) ea = this.eaDirect();
    else if (mode === 2) ea = this.eaIndexed();
    else if (mode === 3) ea = this.eaExtended();

    if (stores) {
      let v: number;
      if (col === 0xD) v = this.d; // STD
      else if (bSide) v = page === 0x10 ? this.s : this.u; // STU / STS
      else v = page === 0x10 ? this.y : this.x;           // STX / STY
      this.wr16(ea, v);
      this.nz16v0(v);
      return;
    }

    const m = mode === 0 ? this.fetch16() : this.rd16(ea);
    if (col === 0xE) { // loads
      if (bSide) {
        if (page === 0x10) { this.s = m; this.nmiArmed = true; } else this.u = m;
      } else if (page === 0x10) this.y = m;
      else this.x = m;
      this.nz16v0(m);
      return;
    }
    if (col === 0xC && bSide) { this.d = m; this.nz16v0(m); return; } // LDD

    // Arithmetic and compares: one dead cycle after the operand.
    this.dead();
    if (col === 0xC) { // CMPX / CMPY / CMPS
      const l = page === 0x10 ? this.y : page === 0x11 ? this.s : this.x;
      this.sub16(l, m);
      return;
    }
    // col 3
    if (!bSide) {
      if (page === 0x10) this.sub16(this.d, m);        // CMPD
      else if (page === 0x11) this.sub16(this.u, m);   // CMPU
      else this.d = this.sub16(this.d, m);             // SUBD
    } else if (page === 0x10) this.add16(this.d, m);   // XADDD: flags only
    else if (page === 0x11) this.add16(0xFF00 | this.u, m); // XADDU: flags only
    else this.d = this.add16(this.d, m);               // ADDD
  }

  // ── Snapshot state ──────────────────────────────────────────────────────
  saveState(w: StateSink): void {
    w.u8(this.a); w.u8(this.b); w.u16(this.x); w.u16(this.y); w.u16(this.u); w.u16(this.s);
    w.u16(this.pc); w.u8(this.dp); w.u8(this.cc);
    w.f64(this.tStates);
    w.bool(this.irqLine); w.bool(this.firqLine); w.bool(this.nmiPending); w.bool(this.nmiArmed);
    w.u8(this.state); w.u16(this.hcfAddress);
    w.bool(this.haltLine);
  }

  /** Restore what `saveState` wrote. The bus hooks are the machine's and stay. */
  loadState(r: StateSource): void {
    this.a = r.u8(); this.b = r.u8(); this.x = r.u16(); this.y = r.u16(); this.u = r.u16(); this.s = r.u16();
    this.pc = r.u16(); this.dp = r.u8(); this.cc = r.u8();
    this.tStates = r.f64();
    this.irqLine = r.bool(); this.firqLine = r.bool(); this.nmiPending = r.bool(); this.nmiArmed = r.bool();
    this.state = r.u8() as M6809State; this.hcfAddress = r.u16();
    this.haltLine = r.bool();
    this.resumeFetch = this.haltLine && this.state === M6809State.Run;
  }
}
