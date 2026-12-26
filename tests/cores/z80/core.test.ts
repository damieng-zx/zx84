/**
 * Z80 core state tests — reset, register packing, EX/EXX, HALT,
 * R-register, DAA, CPL, SCF/CCF + Q register.
 */
import { describe, it, expect } from 'vitest';
import { Z80 } from '@/cores/z80.ts';
import { newCpu, load, step, F_S, F_Z, F_F5, F_H, F_F3, F_PV, F_N, F_C } from './_harness.ts';

describe('Z80 — reset state', () => {
  // Measured on a real Spectrum with the "Z80 Initial Condition Retriever" ROM
  // (Rodríguez Jódar, 2011), once after switching on and once after a reset
  // with known values in the registers.
  const all = (cpu: Z80) => [cpu.af, cpu.bc, cpu.de, cpu.hl, cpu.ix, cpu.iy, cpu.sp,
    cpu.a_ << 8 | cpu.f_, cpu.b_ << 8 | cpu.c_, cpu.d_ << 8 | cpu.e_, cpu.h_ << 8 | cpu.l_];

  it('powers on with every general register at FFFF, and I and R at 0', () => {
    const cpu = new Z80();
    expect(all(cpu)).toEqual(new Array(11).fill(0xFFFF));
    expect([cpu.pc, cpu.i, cpu.r, cpu.im]).toEqual([0, 0, 0, 0]);
    cpu.bc = 0x1234; cpu.h_ = 0; cpu.pc = 0x8000;
    cpu.powerOn();
    expect(all(cpu)).toEqual(new Array(11).fill(0xFFFF));
    expect(cpu.pc).toBe(0);
  });

  it('a reset clears PC, I, R and the interrupt state and keeps the rest', () => {
    const { cpu } = newCpu();
    cpu.af = 0x1111; cpu.bc = 0x3333; cpu.de = 0x4444; cpu.hl = 0x5555;
    cpu.ix = 0x9999; cpu.iy = 0xAAAA; cpu.sp = 0xBBBB;
    cpu.a_ = cpu.f_ = 0x22; cpu.b_ = cpu.c_ = 0x66; cpu.d_ = cpu.e_ = 0x77; cpu.h_ = cpu.l_ = 0x88;
    cpu.pc = 0x1234; cpu.i = 0x3F; cpu.r = 0x55;
    cpu.iff1 = cpu.iff2 = true; cpu.halted = true; cpu.im = 2;
    cpu.reset();
    expect(all(cpu)).toEqual([0x1111, 0x3333, 0x4444, 0x5555, 0x9999, 0xAAAA, 0xBBBB,
      0x2222, 0x6666, 0x7777, 0x8888]);
    expect([cpu.pc, cpu.i, cpu.r]).toEqual([0, 0, 0]);
    // IM 0, not IM 1 (Zilog UM0080): the Spectrum ROM selects IM 1 itself.
    expect(cpu.im).toBe(0);
    expect([cpu.iff1, cpu.iff2, cpu.halted]).toEqual([false, false, false]);
  });
});

describe('Z80 — register pair packing', () => {
  it('hl/bc/de/af getter/setter pack big-endian', () => {
    const { cpu } = newCpu();
    cpu.hl = 0x1234;
    expect(cpu.h).toBe(0x12);
    expect(cpu.l).toBe(0x34);
    cpu.b = 0xAB; cpu.c = 0xCD;
    expect(cpu.bc).toBe(0xABCD);
  });
});

describe('Z80 — EX / EXX', () => {
  it("EX AF,AF' swaps A and F with the shadow set", () => {
    const h = newCpu();
    h.cpu.a = 0x11; h.cpu.f = 0x22;
    h.cpu.a_ = 0x33; h.cpu.f_ = 0x44;
    load(h.mem, 0, 0x08);
    step(h);
    expect(h.cpu.a).toBe(0x33); expect(h.cpu.f).toBe(0x44);
    expect(h.cpu.a_).toBe(0x11); expect(h.cpu.f_).toBe(0x22);
  });

  it('EXX swaps BC/DE/HL with shadows, leaves AF alone', () => {
    const h = newCpu();
    h.cpu.bc = 0x1111; h.cpu.de = 0x2222; h.cpu.hl = 0x3333;
    h.cpu.b_ = 0xAA; h.cpu.c_ = 0xBB;
    h.cpu.d_ = 0xCC; h.cpu.e_ = 0xDD;
    h.cpu.h_ = 0xEE; h.cpu.l_ = 0xFF;
    h.cpu.a = 0x99; h.cpu.f = 0x88;
    load(h.mem, 0, 0xD9);
    step(h);
    expect(h.cpu.bc).toBe(0xAABB);
    expect(h.cpu.de).toBe(0xCCDD);
    expect(h.cpu.hl).toBe(0xEEFF);
    expect(h.cpu.a).toBe(0x99); expect(h.cpu.f).toBe(0x88);
  });

  it('EX DE,HL swaps DE and HL', () => {
    const h = newCpu();
    h.cpu.de = 0x1234; h.cpu.hl = 0x5678;
    load(h.mem, 0, 0xEB);
    step(h);
    expect(h.cpu.de).toBe(0x5678);
    expect(h.cpu.hl).toBe(0x1234);
  });

  it('EX (SP),HL swaps top of stack with HL', () => {
    const h = newCpu();
    h.cpu.sp = 0xC000;
    h.mem[0xC000] = 0x34; h.mem[0xC001] = 0x12;
    h.cpu.hl = 0xABCD;
    load(h.mem, 0, 0xE3);
    step(h);
    expect(h.cpu.hl).toBe(0x1234);
    expect(h.mem[0xC000]).toBe(0xCD);
    expect(h.mem[0xC001]).toBe(0xAB);
  });
});

describe('Z80 — HALT', () => {
  it('HALT sets halted flag and stalls PC', () => {
    const h = newCpu();
    load(h.mem, 0, 0x76); // HALT
    step(h);
    expect(h.cpu.halted).toBe(true);
    const pcBefore = h.cpu.pc;
    step(h); // another step while halted — PC stays put
    expect(h.cpu.pc).toBe(pcBefore);
  });

  it('interrupt wakes HALT and advances PC past the HALT', () => {
    const h = newCpu();
    h.cpu.iff1 = true;
    h.cpu.sp = 0xC010;
    load(h.mem, 0, 0x76); // HALT
    step(h);
    expect(h.cpu.halted).toBe(true);
    h.cpu.interrupt();
    expect(h.cpu.halted).toBe(false);
    // The pushed return address must be the instruction *after* the HALT, so
    // RETI/RET returns to the next instruction — not to the HALT itself.
    expect(h.mem[0xC00E]).toBe(0x01);
    expect(h.mem[0xC00F]).toBe(0x00);
  });
});

describe('Z80 — DAA', () => {
  it('adjusts BCD addition: 0x09 + 0x01 → 0x10 after DAA', () => {
    const h = newCpu();
    load(h.mem, 0,
      0x3E, 0x09,        // LD A,$09
      0xC6, 0x01,        // ADD A,$01 → $0A, H=1
      0x27,              // DAA → $10
    );
    step(h, 3);
    expect(h.cpu.a).toBe(0x10);
  });

  it('adjusts BCD subtraction: 0x10 - 0x01 → 0x09 after DAA', () => {
    const h = newCpu();
    load(h.mem, 0,
      0x3E, 0x10,        // LD A,$10
      0xD6, 0x01,        // SUB $01 → $0F, H=1, N=1
      0x27,              // DAA → $09
    );
    step(h, 3);
    expect(h.cpu.a).toBe(0x09);
  });
});

describe('Z80 — CPL', () => {
  it('inverts all bits of A', () => {
    const h = newCpu();
    h.cpu.a = 0xA5;
    load(h.mem, 0, 0x2F); // CPL
    step(h);
    expect(h.cpu.a).toBe(0x5A);
  });

  it('always sets H=1 and N=1', () => {
    const h = newCpu();
    h.cpu.a = 0x00;
    h.cpu.f = 0x00;
    load(h.mem, 0, 0x2F);
    step(h);
    expect(h.cpu.f & F_H).toBe(F_H);
    expect(h.cpu.f & F_N).toBe(F_N);
  });

  it('preserves S, Z, PV, C', () => {
    const h = newCpu();
    h.cpu.a = 0x00;
    h.cpu.f = F_S | F_Z | F_PV | F_C;
    load(h.mem, 0, 0x2F);
    step(h);
    expect(h.cpu.f & F_S).toBe(F_S);
    expect(h.cpu.f & F_Z).toBe(F_Z);
    expect(h.cpu.f & F_PV).toBe(F_PV);
    expect(h.cpu.f & F_C).toBe(F_C);
  });

  it('F3/F5 come from result bits 3 and 5', () => {
    const h = newCpu();
    h.cpu.a = 0xD7; // 11010111 → CPL → 00101000 = 0x28
    load(h.mem, 0, 0x2F);
    step(h);
    expect(h.cpu.a).toBe(0x28);
    expect(h.cpu.f & F_F3).toBe(F_F3);
    expect(h.cpu.f & F_F5).toBe(F_F5);
  });
});

describe('Z80 — SCF/CCF and the Q register', () => {
  it('SCF sets C, clears H and N', () => {
    const h = newCpu();
    h.cpu.f = F_H | F_N;
    load(h.mem, 0, 0x37);
    step(h);
    expect(h.cpu.f & F_C).toBe(F_C);
    expect(h.cpu.f & F_H).toBe(0);
    expect(h.cpu.f & F_N).toBe(0);
  });

  it('CCF inverts C; H gets the old C', () => {
    const h = newCpu();
    h.cpu.f = F_C;
    load(h.mem, 0, 0x3F);
    step(h);
    expect(h.cpu.f & F_C).toBe(0);
    expect(h.cpu.f & F_H).toBe(F_H);
  });

  it('SCF after a non-flag instruction: F3/F5 = A bits 3/5 (Q=0 case)', () => {
    // Sequence: LD A,$FF (does NOT modify F) ; SCF
    // After SCF, F3/F5 should come from A (0xFF → both set).
    const h = newCpu();
    load(h.mem, 0, 0x3E, 0xFF, 0x37); // LD A,$FF ; SCF
    step(h, 2);
    expect(h.cpu.f & F_F3).toBe(F_F3);
    expect(h.cpu.f & F_F5).toBe(F_F5);
  });

  it('an accepted interrupt resets Q, so the ISR\'s first SCF does not see pre-interrupt flags', () => {
    // Real hardware's INT-ack cycle doesn't modify flags — it's a "Q=0" step
    // for the SCF/CCF quirk, same as any other non-flag instruction. Without
    // resetting Q in interrupt(), the ISR's first SCF/CCF would incorrectly
    // read the Q value left by whatever ran right before the interrupt was
    // taken, instead of Q=0 for the (flag-inert) ack cycle in between.
    //
    // A must have bits 3/5 clear (so SCF's `| A` term can't mask the effect)
    // and the flag-setting instruction must not touch A at all — any extra
    // step() in between (even a non-flag one) would already reset Q via its
    // own top-of-step bookkeeping and hide the bug, so the interrupt has to
    // follow the flag-setting instruction directly.
    const h = newCpu();
    h.cpu.a = 0x00;
    h.cpu.b = 0x27;
    load(h.mem, 0, 0x04); // INC B
    step(h); // B -> 0x28 (bits 3,5 set) — Q now holds that resulting F
    expect(h.cpu.b).toBe(0x28);
    expect(h.cpu.f & 0x28).toBe(0x28);

    h.cpu.iff1 = true; h.cpu.im = 1;
    const t = h.cpu.interrupt();
    expect(t).toBeGreaterThan(0);
    expect(h.cpu.pc).toBe(0x38);

    h.mem[0x38] = 0x37; // SCF — the ISR's first instruction
    step(h);
    // Correct (Q reset by the ack cycle): bits35 = (0 ^ F | A) & 0x28 — F
    // still has bits 3/5 set (nothing changed it since INC B), so they
    // survive via F. The bug (Q carried the pre-interrupt value through
    // unreset): prevQ === F here (both INC B's result), so prevQ ^ F
    // cancels to 0, and A (0x00) no longer supplies those bits either.
    expect(h.cpu.f & F_F3).toBe(F_F3);
    expect(h.cpu.f & F_F5).toBe(F_F5);
  });

  it('an accepted NMI resets Q too, so the handler\'s first SCF does not see pre-NMI flags', () => {
    // Same reasoning as the interrupt() case above, for nmi()'s ack cycle.
    const h = newCpu();
    h.cpu.a = 0x00;
    h.cpu.b = 0x27;
    load(h.mem, 0, 0x04); // INC B
    step(h); // B -> 0x28 (bits 3,5 set) — Q now holds that resulting F
    expect(h.cpu.f & 0x28).toBe(0x28);

    h.cpu.nmi();
    expect(h.cpu.pc).toBe(0x66);

    h.mem[0x66] = 0x37; // SCF — the NMI handler's first instruction
    step(h);
    expect(h.cpu.f & F_F3).toBe(F_F3);
    expect(h.cpu.f & F_F5).toBe(F_F5);
  });
});

describe('Z80 — R register increment', () => {
  it('only the low 7 bits increment; bit 7 is preserved', () => {
    const h = newCpu();
    h.cpu.r = 0xFF; // 0x7F + bit 7
    load(h.mem, 0, 0x00, 0x00); // NOP NOP
    step(h);
    // 0x7F + 1 wraps to 0x00 in low 7 bits, bit 7 preserved
    expect(h.cpu.r).toBe(0x80);
    step(h);
    expect(h.cpu.r).toBe(0x81);
  });

  it('LD A,R reads the live R, LD R,A writes all 8 bits', () => {
    const h = newCpu();
    h.cpu.a = 0x42;
    load(h.mem, 0,
      0xED, 0x4F,   // LD R,A
      0xED, 0x5F,   // LD A,R
    );
    step(h); // LD R,A — both M1s increment R first, *then* A is written to R
    expect(h.cpu.r & 0x7F).toBe(0x42 & 0x7F);
    step(h); // LD A,R — its own two M1 cycles increment R twice before A := R
    // Documented: A receives R *after* both M1 increments of this very op.
    expect(h.cpu.a & 0x7F).toBe((0x42 + 2) & 0x7F);
  });
});
