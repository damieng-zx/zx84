/**
 * Intel 8048 (MCS-48) microcontroller core.
 *
 * A commodity chip: the Videopac and Odyssey² consoles run on one, and it sits
 * in keyboards and arcade sound boards. This core is the 8048/8035 with 64
 * bytes of RAM, or an 8049/8039 with 128 (`ramSize`).
 *
 * Source: Intel, MCS-48 Family User's Manual, July 1978 (chapter and page
 * references below are to it).
 *
 * Three address spaces (2.1): 4K of program memory (`readProgram`), the chip's
 * own RAM (`ram`: register bank 0 at 0, the eight-level stack at 8, register
 * bank 1 at 24), and 256 bytes of external data (`readExternal` and
 * `writeExternal`, the MOVX instructions).
 *
 * Timing: every instruction is one or two machine cycles (15 clocks each).
 * `tStates` counts machine cycles as they start, so a bus hook sees the number
 * of the cycle making the access, and a two-cycle instruction makes its port,
 * bus or MOVX transfer in its second.
 *
 * Within a cycle the order is: the interrupt request is sampled, the timer
 * advances, the instruction does its work. That order comes from tests on a
 * real 8048 (reported in the notes of MAME's MCS-48 driver), which the
 * manual's diagrams fit:
 *   - counter at $FF, STRT T, n NOPs, MOV A,T: still $FF for n = 31, 0 for 32;
 *   - the timer interrupt is entered after 34 one-cycle instructions, not 33.
 *
 * Interrupts (2.1.9): INT is a level, sampled in the last cycle of each
 * instruction. There is one level: nothing more is taken until RETR. INT wins
 * over the timer. A timer overflow is stored as a request only while EN TCNTI
 * is in force, and DIS TCNTI drops it; the flag JTF tests is separate.
 *
 * Program counter (3.1.2): counting never carries into bit 11. JMP and CALL
 * load bit 11 from the SEL MB flip-flop, except in an interrupt routine, where
 * it is held at 0.
 *
 * UNVERIFIED: undefined opcodes run as one-cycle NOPs; STRT CNT starts the
 * edge detector from the level T1 has at that moment.
 *
 * `step()` runs one instruction or one interrupt entry. Only `onInterrupt`
 * reports back, for the debugger's interrupt log.
 */

import type { StateSink, StateSource } from '@/utils/state-stream.ts';

export const PSW_CY = 0x80;
export const PSW_AC = 0x40;
export const PSW_F0 = 0x20;
export const PSW_BS = 0x10;
/** PSW bit 3 has no flip-flop and reads as 1. */
const PSW_UNUSED = 0x08;

export const MCS48_VEC_INT = 0x003;
export const MCS48_VEC_TIMER = 0x007;

/** What drives the timer/counter register. */
export const Mcs48Count = { Stopped: 0, Timer: 1, Counter: 2 } as const;
export type Mcs48Count = typeof Mcs48Count[keyof typeof Mcs48Count];

/** The four 8243 expander operations, as they appear on P22-P23. */
export const Mcs48Expander = { Read: 0, Write: 1, Or: 2, And: 3 } as const;
export type Mcs48Expander = typeof Mcs48Expander[keyof typeof Mcs48Expander];

export class Mcs48 {
  /** The chip's own RAM. */
  readonly ram: Uint8Array;
  private readonly ramMask: number;

  a = 0;
  pc = 0;
  /** CY AC F0 BS - SP2 SP1 SP0. Bit 3 is held at 0 here and reads as 1. */
  psw = 0;
  f1 = false;
  /** The SEL MB flip-flop: 0 or $800, loaded into PC bit 11 by JMP and CALL. */
  bank = 0;

  /** The output latches. The pins may be lower: see `readPort`. */
  p1 = 0xFF;
  p2 = 0xFF;
  busLatch = 0xFF;
  /** ENT0 CLK has turned T0 into a clock output. */
  t0Clock = false;

  /** The timer/counter register, and the ÷32 prescaler in front of it. */
  timer = 0;
  prescaler = 0;
  counting: Mcs48Count = Mcs48Count.Stopped;
  /** The overflow flag JTF tests. */
  timerFlag = false;
  /** An overflow waiting to interrupt. */
  timerRequest = false;
  private t1Last = false;

  intEnabled = false;
  timerIntEnabled = false;
  /** In an interrupt routine: set on entry, cleared by RETR. */
  inInterrupt = false;
  private intSampled = false;
  private timerSampled = false;

  /** Machine cycles started since power-on. */
  tStates = 0;

  readProgram: (addr: number) => number = () => 0;
  readExternal: (addr: number) => number = () => 0xFF;
  writeExternal: (addr: number, val: number) => void = () => {};
  /** The levels outside drives onto the pins of port 1 or 2 (1 = not pulled
   *  low). The CPU reads these ANDed with its latch. */
  readPort: (port: 1 | 2) => number = () => 0xFF;
  writePort: (port: 1 | 2, val: number) => void = () => {};
  /** INS A,BUS and OUTL BUS,A. */
  readBus: () => number = () => 0xFF;
  writeBus: (val: number) => void = () => {};
  /** MOVD, ORLD and ANLD through an 8243; `port` is 4-7. Returns the nibble a
   *  read gets. */
  expander: (op: Mcs48Expander, port: number, val: number) => number = () => 0x0F;
  /** The INT pin is low (asserted). Asked once a cycle. */
  intLow: () => boolean = () => false;
  readT0: () => boolean = () => false;
  readT1: () => boolean = () => false;
  /** Entering an interrupt, after the push, with its vector. */
  onInterrupt: ((vector: number) => void) | null = null;

  constructor(ramSize: 64 | 128 = 64) {
    this.ram = new Uint8Array(ramSize);
    this.ramMask = ramSize - 1;
  }

  /** RESET (2.1.12). RAM, the accumulator, the timer register and the carry
   *  flags are left as they were. */
  reset(): void {
    this.pc = 0;
    this.psw &= PSW_CY | PSW_AC;
    this.f1 = false;
    this.bank = 0;
    this.intEnabled = false;
    this.timerIntEnabled = false;
    this.inInterrupt = false;
    this.intSampled = false;
    this.timerSampled = false;
    this.counting = Mcs48Count.Stopped;
    this.timerFlag = false;
    this.timerRequest = false;
    this.t0Clock = false;
    this.busLatch = 0xFF;
    this.p1 = 0xFF;
    this.p2 = 0xFF;
    this.writePort(1, 0xFF);
    this.writePort(2, 0xFF);
  }

  get sp(): number { return this.psw & 7; }
  set sp(v: number) { this.psw = (this.psw & 0xF0) | (v & 7); }

  /** RAM address of R0 in the bank PSW selects. */
  get regBase(): number { return this.psw & PSW_BS ? 24 : 0; }

  /** The next `step()` takes the INT interrupt, or the timer's. */
  intPending(): boolean { return !this.inInterrupt && this.intSampled && this.intEnabled; }
  private timerPending(): boolean { return !this.inInterrupt && this.timerSampled && this.timerRequest; }
  /** The next `step()` enters an interrupt instead of running at `pc`. */
  interruptPending(): boolean { return this.intPending() || this.timerPending(); }

  // ── Snapshots ────────────────────────────────────────────────────────────

  /** The registers, the RAM and the clock; between instructions only. */
  saveState(w: StateSink): void {
    w.u8(this.a); w.u16(this.pc); w.u8(this.psw); w.bool(this.f1); w.u16(this.bank);
    w.u8(this.p1); w.u8(this.p2); w.u8(this.busLatch); w.bool(this.t0Clock);
    w.u8(this.timer); w.u8(this.prescaler); w.u8(this.counting);
    w.bool(this.timerFlag); w.bool(this.timerRequest); w.bool(this.t1Last);
    w.bool(this.intEnabled); w.bool(this.timerIntEnabled); w.bool(this.inInterrupt);
    w.bool(this.intSampled); w.bool(this.timerSampled);
    w.f64(this.tStates);
    for (const byte of this.ram) w.u8(byte);
  }

  /** Restore what `saveState` wrote. The ports are not written again: what
   *  hangs on them has its own state. */
  loadState(r: StateSource): void {
    this.a = r.u8(); this.pc = r.u16(); this.psw = r.u8(); this.f1 = r.bool(); this.bank = r.u16();
    this.p1 = r.u8(); this.p2 = r.u8(); this.busLatch = r.u8(); this.t0Clock = r.bool();
    this.timer = r.u8(); this.prescaler = r.u8(); this.counting = r.u8() as Mcs48Count;
    this.timerFlag = r.bool(); this.timerRequest = r.bool(); this.t1Last = r.bool();
    this.intEnabled = r.bool(); this.timerIntEnabled = r.bool(); this.inInterrupt = r.bool();
    this.intSampled = r.bool(); this.timerSampled = r.bool();
    this.tStates = r.f64();
    for (let i = 0; i < this.ram.length; i++) this.ram[i] = r.u8();
  }

  // ── A machine cycle ──────────────────────────────────────────────────────

  private cycle(): void {
    this.tStates++;
    this.intSampled = this.intLow();
    this.timerSampled = this.timerRequest;
    if (this.counting === Mcs48Count.Timer) {
      if (this.prescaler === 32) {
        this.prescaler = 0;
        this.count();
      }
      this.prescaler++;
    } else if (this.counting === Mcs48Count.Counter) {
      const t1 = this.readT1();
      if (this.t1Last && !t1) this.count();
      this.t1Last = t1;
    }
  }

  private count(): void {
    this.timer = (this.timer + 1) & 0xFF;
    if (this.timer !== 0) return;
    this.timerFlag = true;
    if (this.timerIntEnabled) this.timerRequest = true;
  }

  private fetch(): number {
    this.cycle();
    const pc = this.pc;
    this.pc = (pc & 0x800) | ((pc + 1) & 0x7FF);
    return this.readProgram(pc) & 0xFF;
  }

  // ── Stack ────────────────────────────────────────────────────────────────

  private push(): void {
    const at = 8 + (this.psw & 7) * 2;
    this.ram[at] = this.pc & 0xFF;
    this.ram[at + 1] = (this.psw & 0xF0) | (this.pc >> 8);
    this.psw = (this.psw & 0xF0) | ((this.psw + 1) & 7);
  }

  private pull(restorePsw: boolean): void {
    const sp = (this.psw - 1) & 7;
    const lo = this.ram[8 + sp * 2];
    const hi = this.ram[9 + sp * 2];
    this.pc = ((hi & (this.inInterrupt ? 0x07 : 0x0F)) << 8) | lo;
    this.psw = ((restorePsw ? hi : this.psw) & 0xF0) | sp;
  }

  private enterInterrupt(vector: number): void {
    this.inInterrupt = true;
    this.cycle();
    this.cycle();
    this.push();
    this.pc = vector;
    this.onInterrupt?.(vector);
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private add(val: number, carry: number): void {
    const { a } = this;
    const sum = a + val + carry;
    this.psw &= ~(PSW_CY | PSW_AC);
    if ((a & 0x0F) + (val & 0x0F) + carry > 0x0F) this.psw |= PSW_AC;
    if (sum > 0xFF) this.psw |= PSW_CY;
    this.a = sum & 0xFF;
  }

  private decimalAdjust(): void {
    let { a } = this;
    if ((a & 0x0F) > 9 || (this.psw & PSW_AC) !== 0) a += 0x06;
    if (a > 0xFF) this.psw |= PSW_CY;
    a &= 0xFF;
    if ((a >> 4) > 9 || (this.psw & PSW_CY) !== 0) {
      a += 0x60;
      this.psw |= PSW_CY;
    }
    this.a = a & 0xFF;
  }

  private setCarry(on: boolean): void {
    this.psw = on ? this.psw | PSW_CY : this.psw & ~PSW_CY;
  }

  /** The second cycle of a conditional jump: returns the target, which is in
   *  the page the address byte is in. The condition was sampled in the first
   *  cycle (Intel's timing chart, state 3), so a pin or the timer flag has to
   *  be read before calling this. */
  private target(): number {
    const page = this.pc & 0xF00;
    return page | this.fetch();
  }

  /** Finish a conditional jump whose condition has been sampled. */
  private jumpIf(taken: boolean): void {
    const to = this.target();
    if (taken) this.pc = to;
  }

  private jump(op: number): void {
    const addr = this.fetch();
    this.pc = (this.inInterrupt ? 0 : this.bank) | ((op & 0xE0) << 3) | addr;
  }

  private call(op: number): void {
    const addr = this.fetch();
    this.push();
    this.pc = (this.inInterrupt ? 0 : this.bank) | ((op & 0xE0) << 3) | addr;
  }

  private expand(op: Mcs48Expander, port: number): void {
    this.cycle();
    const got = this.expander(op, port, this.a & 0x0F);
    // The transfer uses P20-P23, whose latched values are lost (3.3).
    if (op === Mcs48Expander.Read) {
      this.a = got & 0x0F;
      this.p2 |= 0x0F;
    } else {
      this.p2 = (this.p2 & 0xF0) | (this.a & 0x0F);
    }
    this.writePort(2, this.p2);
  }

  // ── One instruction ──────────────────────────────────────────────────────

  step(): void {
    if (this.intPending()) {
      this.enterInterrupt(MCS48_VEC_INT);
      return;
    }
    if (this.timerPending()) {
      this.timerRequest = false;
      this.enterInterrupt(MCS48_VEC_TIMER);
      return;
    }

    const op = this.fetch();
    const { ram } = this;
    // The register or, for the @R0/@R1 column pair, the RAM byte it points at.
    const column = op & 0x0F;
    if (column >= 8) {
      const row = op & 0xF0;
      if (row !== 0x00 && row !== 0x30 && row !== 0x80 && row !== 0x90) {
        this.registerOp(row, this.regBase + (op & 7));
        return;
      }
    } else if (column < 2 && this.indirectOp(op, ram[this.regBase + (op & 1)])) {
      return;
    }

    switch (op) {
      case 0x02: this.cycle(); this.busLatch = this.a; this.writeBus(this.a); break; // OUTL BUS,A
      case 0x03: this.add(this.fetch(), 0); break;
      case 0x13: { const c = this.psw >> 7; this.add(this.fetch(), c); break; }
      case 0x23: this.a = this.fetch(); break;
      case 0x43: this.a |= this.fetch(); break;
      case 0x53: this.a &= this.fetch(); break;
      case 0xD3: this.a ^= this.fetch(); break;

      case 0x04: case 0x24: case 0x44: case 0x64:
      case 0x84: case 0xA4: case 0xC4: case 0xE4: this.jump(op); break;
      case 0x14: case 0x34: case 0x54: case 0x74:
      case 0x94: case 0xB4: case 0xD4: case 0xF4: this.call(op); break;
      case 0x83: this.cycle(); this.pull(false); break;                             // RET
      case 0x93: this.inInterrupt = false; this.cycle(); this.pull(true); break;    // RETR
      case 0xB3: {                                                                  // JMPP @A
        this.cycle();
        const page = this.pc & 0xF00;
        this.pc = page | (this.readProgram(page | this.a) & 0xFF);
        break;
      }
      case 0xA3: this.cycle(); this.a = this.readProgram((this.pc & 0xF00) | this.a) & 0xFF; break;
      case 0xE3: this.cycle(); this.a = this.readProgram(0x300 | this.a) & 0xFF; break;

      case 0x12: case 0x32: case 0x52: case 0x72:
      case 0x92: case 0xB2: case 0xD2: case 0xF2:
        this.jumpIf(((this.a >> (op >> 5)) & 1) !== 0); break;                      // JBb
      case 0x16: {                                                                  // JTF
        // Cleared as it is sampled: an overflow in the second cycle is kept.
        const taken = this.timerFlag;
        this.timerFlag = false;
        this.jumpIf(taken);
        break;
      }
      case 0x26: this.jumpIf(!this.readT0()); break;
      case 0x36: this.jumpIf(this.readT0()); break;
      case 0x46: this.jumpIf(!this.readT1()); break;
      case 0x56: this.jumpIf(this.readT1()); break;
      case 0x76: this.jumpIf(this.f1); break;
      case 0x86: this.jumpIf(this.intLow()); break;                                 // JNI
      case 0x96: this.jumpIf(this.a !== 0); break;
      case 0xB6: this.jumpIf((this.psw & PSW_F0) !== 0); break;
      case 0xC6: this.jumpIf(this.a === 0); break;
      case 0xE6: this.jumpIf((this.psw & PSW_CY) === 0); break;
      case 0xF6: this.jumpIf((this.psw & PSW_CY) !== 0); break;

      case 0x05: this.intEnabled = true; break;
      case 0x15: this.intEnabled = false; break;
      case 0x25: this.timerIntEnabled = true; break;
      case 0x35: this.timerIntEnabled = false; this.timerRequest = false; break;
      case 0x42: this.a = this.timer; break;
      case 0x62: this.timer = this.a; break;
      case 0x45: this.counting = Mcs48Count.Counter; this.t1Last = this.readT1(); break;
      case 0x55: this.counting = Mcs48Count.Timer; this.prescaler = 0; break;
      case 0x65: this.counting = Mcs48Count.Stopped; break;
      case 0x75: this.t0Clock = true; break;
      case 0xC5: this.psw &= ~PSW_BS; break;
      case 0xD5: this.psw |= PSW_BS; break;
      case 0xE5: this.bank = 0; break;
      case 0xF5: this.bank = 0x800; break;

      case 0x07: this.a = (this.a - 1) & 0xFF; break;
      case 0x17: this.a = (this.a + 1) & 0xFF; break;
      case 0x27: this.a = 0; break;
      case 0x37: this.a ^= 0xFF; break;
      case 0x47: this.a = ((this.a << 4) | (this.a >> 4)) & 0xFF; break;
      case 0x57: this.decimalAdjust(); break;
      case 0x67: {                                                                  // RRC
        const out = this.a & 1;
        this.a = (this.a >> 1) | (this.psw & PSW_CY);
        this.setCarry(out !== 0);
        break;
      }
      case 0x77: this.a = (this.a >> 1) | ((this.a & 1) << 7); break;
      case 0xE7: this.a = ((this.a << 1) | (this.a >> 7)) & 0xFF; break;
      case 0xF7: {                                                                  // RLC
        const out = this.a & 0x80;
        this.a = ((this.a << 1) & 0xFF) | (this.psw >> 7);
        this.setCarry(out !== 0);
        break;
      }
      case 0x97: this.setCarry(false); break;
      case 0xA7: this.psw ^= PSW_CY; break;
      case 0x85: this.psw &= ~PSW_F0; break;
      case 0x95: this.psw ^= PSW_F0; break;
      case 0xA5: this.f1 = false; break;
      case 0xB5: this.f1 = !this.f1; break;
      case 0xC7: this.a = this.psw | PSW_UNUSED; break;
      case 0xD7: this.psw = this.a & ~PSW_UNUSED; break;

      case 0x08: this.cycle(); this.a = this.readBus() & 0xFF; break;               // INS A,BUS
      case 0x09: this.cycle(); this.a = this.p1 & this.readPort(1); break;
      case 0x0A: this.cycle(); this.a = this.p2 & this.readPort(2); break;
      case 0x39: this.cycle(); this.writePort(1, this.p1 = this.a); break;
      case 0x3A: this.cycle(); this.writePort(2, this.p2 = this.a); break;
      case 0x88: this.busLatch |= this.fetch(); this.writeBus(this.busLatch); break;
      case 0x98: this.busLatch &= this.fetch(); this.writeBus(this.busLatch); break;
      case 0x89: this.p1 |= this.fetch(); this.writePort(1, this.p1); break;
      case 0x99: this.p1 &= this.fetch(); this.writePort(1, this.p1); break;
      case 0x8A: this.p2 |= this.fetch(); this.writePort(2, this.p2); break;
      case 0x9A: this.p2 &= this.fetch(); this.writePort(2, this.p2); break;
      case 0x0C: case 0x0D: case 0x0E: case 0x0F: this.expand(Mcs48Expander.Read, 4 + (op & 3)); break;
      case 0x3C: case 0x3D: case 0x3E: case 0x3F: this.expand(Mcs48Expander.Write, 4 + (op & 3)); break;
      case 0x8C: case 0x8D: case 0x8E: case 0x8F: this.expand(Mcs48Expander.Or, 4 + (op & 3)); break;
      case 0x9C: case 0x9D: case 0x9E: case 0x9F: this.expand(Mcs48Expander.And, 4 + (op & 3)); break;
      default: break; // NOP, and the opcodes the manual leaves out
    }
  }

  /** The instructions on R0-R7: `row` is the opcode's high nibble, `at` the
   *  register's RAM address. */
  private registerOp(row: number, at: number): void {
    const { ram } = this;
    switch (row) {
      case 0x10: ram[at]++; break;
      case 0x20: { const v = ram[at]; ram[at] = this.a; this.a = v; break; }
      case 0x40: this.a |= ram[at]; break;
      case 0x50: this.a &= ram[at]; break;
      case 0x60: this.add(ram[at], 0); break;
      case 0x70: this.add(ram[at], this.psw >> 7); break;
      case 0xA0: ram[at] = this.a; break;
      case 0xB0: ram[at] = this.fetch(); break;
      case 0xC0: ram[at]--; break;
      case 0xD0: this.a ^= ram[at]; break;
      case 0xE0: ram[at]--; { const to = this.target(); if (ram[at] !== 0) this.pc = to; break; }                // DJNZ
      case 0xF0: this.a = ram[at]; break;
    }
  }

  /** The instructions on @R0 and @R1, given the pointer. Returns false for an
   *  opcode in those columns that is something else. */
  private indirectOp(op: number, pointer: number): boolean {
    const { ram } = this;
    const at = pointer & this.ramMask;
    switch (op & 0xF0) {
      case 0x10: ram[at]++; return true;
      case 0x20: { const v = ram[at]; ram[at] = this.a; this.a = v; return true; }
      case 0x30: {                                                                  // XCHD
        const v = ram[at];
        ram[at] = (v & 0xF0) | (this.a & 0x0F);
        this.a = (this.a & 0xF0) | (v & 0x0F);
        return true;
      }
      case 0x40: this.a |= ram[at]; return true;
      case 0x50: this.a &= ram[at]; return true;
      case 0x60: this.add(ram[at], 0); return true;
      case 0x70: this.add(ram[at], this.psw >> 7); return true;
      case 0x80: this.cycle(); this.a = this.readExternal(pointer) & 0xFF; return true;
      case 0x90: this.cycle(); this.writeExternal(pointer, this.a); return true;
      case 0xA0: ram[at] = this.a; return true;
      case 0xB0: ram[at] = this.fetch(); return true;
      case 0xD0: this.a ^= ram[at]; return true;
      case 0xF0: this.a = ram[at]; return true;
      default: return false;
    }
  }
}
