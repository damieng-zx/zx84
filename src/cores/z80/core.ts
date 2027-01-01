/*
  Z80 CPU Core
  Based on the official Z80 documentation and various online resources.
  Includes full instruction set, flags, and interrupt handling plus undocumented behavior.
  Passes full zexdoc and zexall test suites.

  I/O is chip-agnostic — wire portOutHandler / portInHandler after construction:
    const cpu = new Z80();
    cpu.portOutHandler = (port, val) => { ... };
    cpu.portInHandler  = (port) => { return 0xFF; };

  The class is declared here. Instruction implementations (ALU, rotates, the
  opcode dispatcher, and the CB/ED/DD/FD prefix decoders) are attached to
  `Z80.prototype` from sibling modules and type-merged via `declare module`
  blocks. Importing this module alone does NOT populate those methods —
  always import the class via `./index.ts` (which side-effect-imports every
  method module) or via `@/cores/z80.ts` (the re-export shim).
*/

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

const noContention = () => {};

export class Z80 {
  portOutHandler: ((port: number, val: number) => void) | null;
  portInHandler: ((port: number) => number) | null;
  trapHandler: ((pc: number) => void) | null;

  // Main registers
  a = 0; f = 0;
  b = 0; c = 0;
  d = 0; e = 0;
  h = 0; l = 0;

  // MEMPTR (WZ) - internal 16-bit register for undocumented flags
  memptr = 0;

  // Q register — internal latch for SCF/CCF undocumented flag behaviour.
  // Tracks whether the previous instruction modified F (Patrik Rak, 2012).
  // _qReg is set to F after every flag-modifying instruction, 0 otherwise.
  // _prevQ holds the value from the previous instruction for SCF/CCF to read.
  _qReg = 0;
  _prevQ = 0;

  // Shadow registers
  a_ = 0; f_ = 0;
  b_ = 0; c_ = 0;
  d_ = 0; e_ = 0;
  h_ = 0; l_ = 0;

  // Index registers
  ix = 0;
  iy = 0;

  // Other registers
  sp = 0;
  pc = 0;
  i = 0;
  r = 0;

  // Interrupt state
  iff1 = false;
  iff2 = false;
  im = 1;
  halted = false;
  /** INT is suppressed for one instruction after EI, and after a RETN or RETI
   *  that turns IFF1 back on. */
  eiDelay = false;
  /** Set by LD A,I / LD A,R; cleared before every instruction. NMOS quirk:
   *  if a maskable interrupt is accepted straight after either one, the P/V
   *  flag it copied from IFF2 reads 0 — the IFF2 read lands late enough that
   *  the acknowledge's IFF reset beats it. */
  ldAirPv = false;

  /** Called after RETI (ED 4D) executes, for daisy-chained IM 2 peripherals
   *  (Z80 CTC/PIO/SIO) that watch the bus for RETI to clear their
   *  interrupt-under-service latch. Not called for RETN or its ED mirrors.
   *  Wiring configuration: survives reset. */
  onReti: (() => void) | null = null;

  /** Board-inserted waits per opcode M1 fetch, including HALT and prefixes.
   *  Wiring configuration survives reset; ordinary memory cycles are unaffected. */
  m1WaitStates = 0;

  // T-state counter
  tStates = 0;

  /** Opcode fetches since power-on: one per R-register increment from an
   *  instruction or prefix fetch (HALT's repeated fetch included), none for
   *  an interrupt or NMI acknowledge. Never reset and not machine state — a
   *  caller measures spans by difference. An RZX input recording counts
   *  frames in exactly these units. */
  fetches = 0;

  /** When false, memory/IO hooks short-circuit ULA contention work entirely.
   *  The Z80 still advances tStates from base instruction timing, but no
   *  per-access contention checks or contentionDelay() math runs. Used by
   *  the UI turbo button to remove the dominant non-CPU per-instruction cost.
   *  Default true so MCP and tests (which never set turbo) keep cycle-exact
   *  timing without opting in. */
  accurateTiming = true;

  /** True only if the board can rule out waits for the entire group of
   *  internal cycles at this address, regardless of the current T-state. */
  canSkipContention(_addr: number): boolean {
    // A board or test installing a hook must see each cycle by default.
    return this.contend === noContention;
  }

  /** Internal bus contention (no MREQ). Overridden by io-ports for Spectrum models.
   *  Swapped between `_contendAccurate` and a no-op when turbo toggles, so the
   *  hundreds of bare `this.contend(addr); this.tStates += 1` sites in exec-*
   *  collapse to an inlinable empty function in Firefox (which can't inline
   *  through an internal `accurateTiming` branch on an assigned closure). */
  contend: (addr: number) => void = noContention;
  /** Cycle-exact contend installed by io-ports. Held here so turbo can swap
   *  `contend` to a no-op and back without losing the accurate impl. */
  _contendAccurate: (addr: number) => void = noContention;

  /** I/R register pair, as LD A,I and LD A,R would read it. */
  get ir(): number { return (this.i << 8) | this.r; }

  /** The address the last M1 cycle put out for refresh: I:R from before R was
   *  stepped. It stays on the bus through the internal T-states that follow an
   *  M1, so those probe contention here and not at `ir`. */
  get refreshAddress(): number { return (this.i << 8) | (this.r & 0x80) | ((this.r - 1) & 0x7F); }

  /** Data-bus byte for the next interrupt acknowledge: the vector in IM 2, the
   *  instruction in IM 0 (0xFF = idle bus, the standard frame interrupt). */
  _pendingVector = 0xFF;

  // Flag constants
  static readonly FLAG_C = 0x01;
  static readonly FLAG_N = 0x02;
  static readonly FLAG_PV = 0x04;
  static readonly FLAG_H = 0x10;
  static readonly FLAG_Z = 0x40;
  static readonly FLAG_S = 0x80;

  constructor() {
    this.portOutHandler = null;
    this.portInHandler = null;
    this.trapHandler = null;
    this.powerOn();
  }

  /** Power applied: every general register comes up as FFFF, then the reset a
   *  machine's power-on circuit gives. Measured on a real Spectrum by the "Z80
   *  Initial Condition Retriever" ROM (Rodríguez Jódar, 2011). */
  powerOn(): void {
    this.af = this.bc = this.de = this.hl = 0xFFFF;
    this.a_ = this.f_ = this.b_ = this.c_ = 0xFF;
    this.d_ = this.e_ = this.h_ = this.l_ = 0xFF;
    this.ix = this.iy = this.sp = 0xFFFF;
    this.reset();
  }

  /** The RESET pin: PC, I and R go to 0, interrupts are off in IM 0. The other
   *  registers, SP included, keep what they held (same ROM, after a reset). */
  reset(): void {
    this.pc = 0;
    this.i = 0;
    this.r = 0;

    this.iff1 = false;
    this.iff2 = false;
    this.im = 0;
    this.halted = false;
    this.eiDelay = false;
    this.ldAirPv = false;

    this.memptr = 0;
    this._qReg = 0;
    this._prevQ = 0;
    this.tStates = 0;
    this._pendingVector = 0xFF;
  }

  // Helper register pair access
  get bc(): number { return (this.b << 8) | this.c; }
  set bc(v: number) { this.b = (v >> 8) & 0xFF; this.c = v & 0xFF; }
  get de(): number { return (this.d << 8) | this.e; }
  set de(v: number) { this.d = (v >> 8) & 0xFF; this.e = v & 0xFF; }
  get hl(): number { return (this.h << 8) | this.l; }
  set hl(v: number) { this.h = (v >> 8) & 0xFF; this.l = v & 0xFF; }
  get af(): number { return (this.a << 8) | this.f; }
  set af(v: number) { this.a = (v >> 8) & 0xFF; this.f = v & 0xFF; }

  // Memory access — overridden by io-ports.ts hooks before execution.
  read8(_addr: number): number { return 0xFF; }
  write8(_addr: number, _val: number): void {}

  read16(addr: number): number {
    const lo = this.read8(addr);
    this.tStates += 3;  // 3T between consecutive memory reads
    return lo | (this.read8((addr + 1) & 0xFFFF) << 8);
  }

  write16(addr: number, val: number): void {
    this.write8(addr, val & 0xFF);
    this.tStates += 3;  // 3T between consecutive memory writes
    this.write8((addr + 1) & 0xFFFF, (val >> 8) & 0xFF);
  }

  push16(val: number): void {
    // Real Z80 writes high byte first to (--SP), then low byte to (--SP).
    // This order matters for contention timing when SP is in contended memory.
    this.sp = (this.sp - 1) & 0xFFFF;
    this.write8(this.sp, (val >> 8) & 0xFF);
    this.tStates += 3;
    this.sp = (this.sp - 1) & 0xFFFF;
    this.write8(this.sp, val & 0xFF);
  }

  pop16(): number {
    const val = this.read16(this.sp);
    this.sp = (this.sp + 2) & 0xFFFF;
    return val;
  }

  // Flag helpers
  getFlag(flag: number): boolean { return (this.f & flag) !== 0; }
  setFlag(flag: number, val: boolean): void { this.f = val ? (this.f | flag) : (this.f & ~flag); }

  // --- I/O port handling ---
  portOut(port: number, val: number): void {
    if (this.portOutHandler) this.portOutHandler(port, val);
  }

  portIn(port: number): number {
    // The Z80's data bus is 8 bits — mask defensively so a misbehaving
    // handler returning a value >255 can't corrupt whatever consumes it.
    // IN r,(C) in particular indexes the 256-entry SZP flags table with
    // this value directly; an out-of-range index there silently zeroes
    // S/Z/H/PV/F3/F5 instead of computing them from the low 8 bits.
    return (this.portInHandler ? this.portInHandler(port) : 0xFF) & 0xFF;
  }

  // --- Interrupt handling ---
  /** Called when the CPU has just accepted an INT or NMI, with the address of
   *  its handler and `tStates` already past the acknowledge. Null costs
   *  nothing; a debugger uses it to log interrupts. */
  onInterrupt: ((handler: number, nmi: boolean) => void) | null = null;

  interrupt(): number {
    const taken = this.acceptInterrupt();
    if (taken > 0 && this.onInterrupt !== null) this.onInterrupt(this.pc, false);
    return taken;
  }

  private acceptInterrupt(): number {
    if (!this.iff1 || this.eiDelay) {
      this._pendingVector = 0xFF;
      return 0;
    }

    this.halted = false;
    this.iff1 = false;
    this.iff2 = false;
    // NMOS LD A,I / LD A,R quirk: accepted right after one → P/V reads 0.
    if (this.ldAirPv) { this.f &= ~0x04; this.ldAirPv = false; }
    // INT acknowledge is an M1 cycle — R increments like any opcode fetch.
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
    // The ack cycle doesn't touch flags, so it's a "Q=0" step for the Q
    // register's SCF/CCF F3/F5 quirk — same reset step() does before every
    // instruction. Without this, an ISR whose first instruction is SCF/CCF
    // would incorrectly read the flags of whatever ran before the interrupt
    // was taken, rather than seeing a non-flag-touching step in between.
    this._prevQ = this._qReg;
    this._qReg = 0;
    // The bus byte belongs to this acknowledge only, whichever mode uses it.
    const bus = this._pendingVector & 0xFF;
    this._pendingVector = 0xFF;
    // The acknowledge is an M1 cycle (M1 + IORQ) with two automatic waits, 6T,
    // so board WAIT logic keyed on /M1 (e.g. MSX's +1T) stretches it just like
    // an opcode fetch.
    const w = this.m1WaitStates;
    const start = this.tStates;
    this.tStates += 6 + w;

    if (this.im === 0) {
      // IM 0: the acknowledge is the opcode fetch of whatever instruction is on
      // the bus. An idle bus is RST 38h: 13T.
      this.executeIm0(bus);
      return this.tStates - start;
    }

    // IM 1 and IM 2 push PC like RST: 1T internal, pushes at T+7 and T+10.
    this.contend(this.refreshAddress); this.tStates += 1;
    this.push16(this.pc);
    this.tStates += 3;
    if (this.im !== 2) {
      // IM 1: to 0038h, 13T.
      this.memptr = this.pc = 0x0038;
      return 13 + w;
    }
    // IM 2: through the table at I:vector, 19T, reads at T+13 and T+16.
    this.memptr = this.pc = this.read16((this.i << 8) | bus);
    this.tStates += 3;
    return 19 + w;
  }

  /** Non-maskable interrupt: reads the opcode at PC and discards it, pushes
   *  PC, jumps to 0x0066.
   *  IFF1 is cleared (disabling maskable interrupts); IFF2 is left
   *  untouched, so RETN can restore IFF1 from IFF2. Takes 11 T-states. */
  nmi(): void {
    this.halted = false;
    // Documented Zilog NMI sequence: IFF1 ← 0. IFF2 is NOT copied from
    // IFF1 here — it's left holding whatever it already had, so RETN's
    // `IFF1 ← IFF2` restores the pre-NMI state. Copying IFF1 into IFF2 on
    // entry only coincidentally matches hardware for a single, non-nested
    // NMI (where IFF1 and IFF2 already track together); it corrupts IFF2
    // for a nested NMI — one firing again before the first's RETN — since
    // by then IFF1 is 0 (cleared by the first NMI), so the copy would
    // stomp IFF2's true pre-NMI value with 0, leaving maskable interrupts
    // permanently masked after the eventual RETN.
    this.iff1 = false;
    // NMI acknowledge is an M1 cycle — R increments like any opcode fetch.
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
    // The ack cycle doesn't touch flags — reset Q the same way step() does
    // before every instruction, so an ISR whose first instruction is
    // SCF/CCF reads a non-flag-touching step in between, not the flags of
    // whatever ran before the NMI.
    this._prevQ = this._qReg;
    this._qReg = 0;
    // The acknowledge is a normal opcode read (contention, waits and all)
    // whose byte the CPU ignores: 4T + board M1 waits, then 1T internal.
    this.read8(this.pc);
    this.tStates += 4 + this.m1WaitStates;
    this.contend(this.refreshAddress); this.tStates += 1;
    this.push16(this.pc);    // push PC: 2×3T
    this.memptr = this.pc = 0x0066;
    this.tStates += 3;       // total = 5 + 3 + 3 = 11T
    if (this.onInterrupt !== null) this.onInterrupt(this.pc, true);
  }

  /** Interrupt with a specific byte on the data bus (for peripheral devices like Z80 PIO).
   *  In IM 2 the whole byte forms the table index — the Z80 does not force bit 0
   *  low; Zilog peripherals just happen to supply even vectors. In IM 0 it is
   *  the instruction to run; IM 1 ignores it. */
  interruptWithVector(vector: number): number {
    this._pendingVector = vector & 0xFF;
    return this.interrupt();
  }

  // --- Get/set 8-bit register by 3-bit code ---
  getReg8(code: number): number {
    switch (code) {
      case 0: return this.b;
      case 1: return this.c;
      case 2: return this.d;
      case 3: return this.e;
      case 4: return this.h;
      case 5: return this.l;
      case 6: return this.read8(this.hl);
      case 7: return this.a;
    }
    return 0;
  }

  setReg8(code: number, val: number): void {
    val &= 0xFF;
    switch (code) {
      case 0: this.b = val; break;
      case 1: this.c = val; break;
      case 2: this.d = val; break;
      case 3: this.e = val; break;
      case 4: this.h = val; break;
      case 5: this.l = val; break;
      case 6: this.write8(this.hl, val); break;
      case 7: this.a = val; break;
    }
  }

  getReg16(code: number): number {
    switch (code) {
      case 0: return this.bc;
      case 1: return this.de;
      case 2: return this.hl;
      case 3: return this.sp;
    }
    return 0;
  }

  setReg16(code: number, val: number): void {
    val &= 0xFFFF;
    switch (code) {
      case 0: this.bc = val; break;
      case 1: this.de = val; break;
      case 2: this.hl = val; break;
      case 3: this.sp = val; break;
    }
  }

  getReg16AF(code: number): number {
    switch (code) {
      case 0: return this.bc;
      case 1: return this.de;
      case 2: return this.hl;
      case 3: return this.af;
    }
    return 0;
  }

  setReg16AF(code: number, val: number): void {
    val &= 0xFFFF;
    switch (code) {
      case 0: this.bc = val; break;
      case 1: this.de = val; break;
      case 2: this.hl = val; break;
      case 3: this.af = val; break;
    }
  }

  checkCondition(cc: number): boolean {
    switch (cc) {
      case 0: return !(this.f & 0x40);
      case 1: return !!(this.f & 0x40);
      case 2: return !(this.f & 0x01);
      case 3: return !!(this.f & 0x01);
      case 4: return !(this.f & 0x04);
      case 5: return !!(this.f & 0x04);
      case 6: return !(this.f & 0x80);
      case 7: return !!(this.f & 0x80);
    }
    return false;
  }

  // --- Execute one instruction ---
  step(): void {
    // Interrupts are suppressed for exactly the one instruction following an
    // EI (or a RETN/RETI that sets IFF1) — but that suppression is per-EI,
    // not "one instruction after the first EI in a run": EI re-arms it on every execution, so EI;EI;X must
    // keep interrupts blocked through both EIs and only accept one after X.
    // Modelled by resetting the flag before every instruction (including a
    // HALT re-fetch) and letting EI's own opcode handler set it again —
    // nothing reads eiDelay mid-instruction, only between step() calls.
    this.eiDelay = false;
    this.ldAirPv = false;
    if (this.halted) {
      // HALT repeats a NOP-like M1 fetch from PC — apply contention.
      // No contention probe during the T3-T4 refresh: the ULA only stalls
      // the CPU on MREQ cycles, and refresh (with IR on the bus) is not one.
      // azesmbog's ULA128 test runs with I=0xFE and contended bank 7 paged
      // at 0xC000 — probing IR here breaks its hardware-calibrated timing.
      this.read8(this.pc);
      this.tStates += 3 + this.m1WaitStates; // M1 fetch cycle
      this.tStates += 1;              // M1 refresh cycle
      this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
      this.fetches++;
      return;
    }

    this._prevQ = this._qReg;
    this._qReg = 0;
    // Inlined fetch8 (M1 opcode read, +3T)
    const opcode = this.read8(this.pc);
    this.pc = (this.pc + 1) & 0xFFFF;
    this.tStates += 3 + this.m1WaitStates;
    this.tStates += 1;                 // +1T (M1 refresh cycle — never contended)
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7F);
    this.fetches++;

    this.executeMain(opcode);
  }

  // --- Snapshot state ---
  /** Everything the CPU carries from one instruction boundary to the next:
   *  registers, the hidden MEMPTR and Q latches, the interrupt flip-flops and
   *  their one-instruction delays, and the cycle counter. Wiring and timing
   *  configuration (handlers, M1 waits, contention) are not state. */
  saveState(w: StateSink): void {
    w.u8(this.a); w.u8(this.f); w.u8(this.b); w.u8(this.c);
    w.u8(this.d); w.u8(this.e); w.u8(this.h); w.u8(this.l);
    w.u8(this.a_); w.u8(this.f_); w.u8(this.b_); w.u8(this.c_);
    w.u8(this.d_); w.u8(this.e_); w.u8(this.h_); w.u8(this.l_);
    w.u16(this.ix); w.u16(this.iy); w.u16(this.sp); w.u16(this.pc);
    w.u8(this.i); w.u8(this.r);
    w.u16(this.memptr); w.u8(this._qReg); w.u8(this._prevQ);
    w.bool(this.iff1); w.bool(this.iff2); w.u8(this.im);
    w.bool(this.halted); w.bool(this.eiDelay); w.bool(this.ldAirPv);
    w.u8(this._pendingVector);
    w.f64(this.tStates);
  }

  loadState(r: StateSource): void {
    this.a = r.u8(); this.f = r.u8(); this.b = r.u8(); this.c = r.u8();
    this.d = r.u8(); this.e = r.u8(); this.h = r.u8(); this.l = r.u8();
    this.a_ = r.u8(); this.f_ = r.u8(); this.b_ = r.u8(); this.c_ = r.u8();
    this.d_ = r.u8(); this.e_ = r.u8(); this.h_ = r.u8(); this.l_ = r.u8();
    this.ix = r.u16(); this.iy = r.u16(); this.sp = r.u16(); this.pc = r.u16();
    this.i = r.u8(); this.r = r.u8();
    this.memptr = r.u16(); this._qReg = r.u8(); this._prevQ = r.u8();
    this.iff1 = r.bool(); this.iff2 = r.bool(); this.im = r.u8() & 3;
    this.halted = r.bool(); this.eiDelay = r.bool(); this.ldAirPv = r.bool();
    this._pendingVector = r.u8();
    this.tStates = r.f64();
  }
}
