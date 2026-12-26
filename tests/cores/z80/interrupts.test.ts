/**
 * Z80 interrupt tests — IM modes, NMI, interruptWithVector,
 * _pendingVector lifecycle.
 */
import { describe, it, expect } from 'vitest';
import { Z80 } from '@/cores/z80.ts';
import { newCpu, load, step } from './_harness.ts';

describe('Z80 — Interrupt modes', () => {
  it('IM 1 fires RST 38h and clears IFF1/IFF2', () => {
    const h = newCpu();
    h.cpu.iff1 = true; h.cpu.iff2 = true; h.cpu.im = 1;
    h.cpu.sp = 0xC010; h.cpu.pc = 0x1234;
    const t = h.cpu.interrupt();
    expect(t).toBeGreaterThan(0);
    expect(h.cpu.pc).toBe(0x38);
    expect(h.cpu.iff1).toBe(false);
    expect(h.cpu.iff2).toBe(false);
    expect(h.mem[0xC00E]).toBe(0x34);
    expect(h.mem[0xC00F]).toBe(0x12);
  });

  it('interrupt blocked when IFF1=0', () => {
    const h = newCpu();
    h.cpu.iff1 = false; h.cpu.pc = 0x100;
    const t = h.cpu.interrupt();
    expect(t).toBe(0);
    expect(h.cpu.pc).toBe(0x100); // untouched
  });

  it('EI sets eiDelay so an interrupt during the next M1 is blocked', () => {
    // Documented Zilog behaviour: EI enables interrupts but the *next*
    // instruction's M1 cycle still rejects them. step() itself resets
    // eiDelay to false before every instruction and lets EI's own opcode
    // handler set it back to true, so the flag survives exactly one
    // instruction with no run-loop bookkeeping required.
    const h = newCpu();
    load(h.mem, 0, 0xFB, 0x00); // EI ; NOP
    step(h); // EI
    expect(h.cpu.iff1).toBe(true);
    expect(h.cpu.eiDelay).toBe(true);
    expect(h.cpu.interrupt()).toBe(0); // blocked
    step(h); // NOP
    expect(h.cpu.eiDelay).toBe(false); // step() cleared it on its own
    expect(h.cpu.interrupt()).toBeGreaterThan(0);
  });

  it('EI;EI;X keeps interrupts blocked through both EIs, not just the first', () => {
    // Each EI re-arms its own one-instruction suppression window. A run of
    // EI;EI;X must stay blocked through the second EI too, and only accept
    // an interrupt once X has executed — not in the gap right after the
    // second EI (the bug: a run loop that only tracked "was eiDelay already
    // true before this step" wiped out the second EI's fresh re-arm).
    const h = newCpu();
    load(h.mem, 0, 0xFB, 0xFB, 0x00); // EI ; EI ; NOP
    step(h); // 1st EI
    expect(h.cpu.eiDelay).toBe(true);
    expect(h.cpu.interrupt()).toBe(0); // blocked after EI #1
    step(h); // 2nd EI
    expect(h.cpu.eiDelay).toBe(true);  // re-armed, not cleared
    expect(h.cpu.interrupt()).toBe(0); // still blocked after EI #2
    step(h); // NOP (X)
    expect(h.cpu.eiDelay).toBe(false);
    expect(h.cpu.interrupt()).toBeGreaterThan(0); // accepted only now
  });

  it('HALT is itself the one suppressed instruction after EI, so EI;HALT accepts interrupts right away', () => {
    // step()'s reset runs before the halted check too, so it applies whether
    // an instruction transitions into HALT or re-fetches while already
    // halted. HALT's own fetch cycle satisfies "one instruction after EI",
    // so interrupts are already accepted from the very next sampling point —
    // no extra re-fetch needed, matching the common "EI ; HALT" idle-wait idiom.
    // (Inspecting eiDelay directly rather than calling interrupt() along the
    // way — interrupt() mutates halted/iff1 on acceptance.)
    const h = newCpu();
    load(h.mem, 0, 0xFB, 0x76); // EI ; HALT
    step(h); // EI
    expect(h.cpu.eiDelay).toBe(true); // suppressed right after EI
    step(h); // HALT — the suppressed instruction; transitions into halted
    expect(h.cpu.halted).toBe(true);
    expect(h.cpu.eiDelay).toBe(false); // already un-suppressed
    // A subsequent re-fetch on the already-halted fast path must not
    // reintroduce stale suppression either.
    step(h);
    expect(h.cpu.halted).toBe(true);
    expect(h.cpu.eiDelay).toBe(false);
    expect(h.cpu.interrupt()).toBeGreaterThan(0);
  });

  it('IM 2 vectors via I:vector and pushes return address', () => {
    const h = newCpu();
    h.cpu.iff1 = true; h.cpu.im = 2;
    h.cpu.i = 0x40; h.cpu.pc = 0xABCD; h.cpu.sp = 0xC010;
    h.mem[0x40FE] = 0x00; h.mem[0x40FF] = 0x80; // standard frame vector $FF
    h.mem[0x40FF] = 0x34; h.mem[0x4100] = 0x12;
    h.cpu.interrupt();
    expect(h.cpu.pc).toBe(0x1234);
    expect(h.mem[0xC00E]).toBe(0xCD);
    expect(h.mem[0xC00F]).toBe(0xAB);
  });

  it('NMI jumps to $66, clears IFF1, and leaves IFF2 untouched', () => {
    // Real hardware does NOT copy IFF1 into IFF2 on NMI entry — only RETN's
    // IFF1 <- IFF2 touches IFF2. Confirmed here with IFF1/IFF2 starting at
    // different values: a copy-on-entry bug would make them equal.
    const h = newCpu();
    h.cpu.iff1 = true; h.cpu.iff2 = false;
    h.cpu.pc = 0x500; h.cpu.sp = 0xC010;
    h.cpu.nmi();
    expect(h.cpu.pc).toBe(0x66);
    expect(h.cpu.iff1).toBe(false);
    expect(h.cpu.iff2).toBe(false); // untouched, not copied from the pre-NMI IFF1
    expect(h.mem[0xC00E]).toBe(0x00);
    expect(h.mem[0xC00F]).toBe(0x05);
  });

  it('a nested NMI does not corrupt IFF2, so RETN restores the true pre-NMI state', () => {
    // A second NMI firing before the first's RETN must not stomp IFF2 with
    // IFF1's current (already-cleared-by-the-first-NMI) value — that would
    // permanently mask maskable interrupts once RETN eventually runs.
    const h = newCpu();
    h.cpu.iff1 = true; h.cpu.iff2 = true; // pre-NMI: maskable interrupts enabled
    h.cpu.nmi(); // first NMI: iff1 -> false, iff2 untouched (still true)
    expect(h.cpu.iff1).toBe(false);
    expect(h.cpu.iff2).toBe(true);
    h.cpu.nmi(); // nested NMI: iff1 already false, must still leave iff2 alone
    expect(h.cpu.iff1).toBe(false);
    expect(h.cpu.iff2).toBe(true); // still true — RETN can restore it correctly
  });
});

describe('Z80 — R register on interrupt acknowledge', () => {
  // The INT/NMI acknowledge is an M1 cycle, so R increments exactly as it
  // does for an opcode fetch: low 7 bits advance, bit 7 is preserved.
  it('accepted maskable interrupt increments R by 1', () => {
    const h = newCpu();
    h.cpu.iff1 = true; h.cpu.im = 1; h.cpu.r = 0x10;
    expect(h.cpu.interrupt()).toBe(13);
    expect(h.cpu.r).toBe(0x11);
  });

  it('R bit 7 is preserved across the wrap at 0x7F', () => {
    const h = newCpu();
    h.cpu.iff1 = true; h.cpu.im = 1;
    h.cpu.r = 0x7F; // bit 7 clear: wraps to 0x00
    h.cpu.interrupt();
    expect(h.cpu.r).toBe(0x00);
    h.cpu.iff1 = true;
    h.cpu.r = 0xFF; // bit 7 set: wraps to 0x80
    h.cpu.interrupt();
    expect(h.cpu.r).toBe(0x80);
  });

  it('blocked interrupt (IFF1=0) does not touch R', () => {
    const h = newCpu();
    h.cpu.iff1 = false; h.cpu.r = 0x10;
    expect(h.cpu.interrupt()).toBe(0);
    expect(h.cpu.r).toBe(0x10);
  });

  it('NMI increments R by 1', () => {
    const h = newCpu();
    h.cpu.r = 0x10;
    h.cpu.nmi();
    expect(h.cpu.r).toBe(0x11);
  });
});

describe('Z80 — interruptWithVector(vector)', () => {
  it('returns 0 and clears pending vector when blocked by IFF1', () => {
    const h = newCpu();
    h.cpu.im = 2;
    h.cpu.iff1 = false;
    expect(h.cpu.interruptWithVector(0x10)).toBe(0);
    expect(h.cpu._pendingVector).toBe(0xFF);
  });
});

describe('Z80 — interruptWithVector _pendingVector handling', () => {
  it('resets _pendingVector when interrupt is blocked by IFF1=0', () => {
    const cpu = new Z80();
    cpu.im = 2;
    cpu.iff1 = false;

    const result = cpu.interruptWithVector(0x10);

    expect(result).toBe(0);
    expect(cpu._pendingVector).toBe(0xFF);
  });

  it('resets _pendingVector when interrupt is blocked by eiDelay', () => {
    const cpu = new Z80();
    cpu.im = 2;
    cpu.iff1 = true;
    cpu.eiDelay = true;

    const result = cpu.interruptWithVector(0x20);

    expect(result).toBe(0);
    expect(cpu._pendingVector).toBe(0xFF);
  });

  it('does not corrupt a subsequent frame interrupt after a blocked AMX interrupt', () => {
    const cpu = new Z80();
    cpu.im = 2;
    cpu.iff1 = false;
    cpu.i = 0x40;

    cpu.interruptWithVector(0x10);
    expect(cpu._pendingVector).toBe(0xFF);

    cpu.iff1 = true;
    cpu.interrupt();
    expect(cpu.pc).toBe(0xFFFF);
  });

  it('uses the correct vector when interrupt fires immediately', () => {
    const cpu = new Z80();
    cpu.im = 2;
    cpu.iff1 = true;
    cpu.i = 0x40;
    cpu.sp = 0xFFFF;

    const tStates = cpu.interruptWithVector(0x10);

    expect(tStates).toBe(19);
    expect(cpu._pendingVector).toBe(0xFF);
  });
});

describe('Z80 — NMOS LD A,I / LD A,R P/V quirk', () => {
  // Sean Young, "The Undocumented Z80 Documented" §5.3: on NMOS parts, if an
  // interrupt is accepted directly after LD A,I or LD A,R, the P/V flag reads
  // 0 even though IFF2 was 1 when the instruction ran.
  const F_PV = 0x04;

  for (const [name, op] of [['LD A,I', 0x57], ['LD A,R', 0x5F]] as const) {
    it(`${name} followed immediately by an accepted INT leaves P/V = 0`, () => {
      const h = newCpu();
      h.cpu.iff1 = true; h.cpu.iff2 = true; h.cpu.im = 1;
      h.cpu.i = 0x80; h.cpu.sp = 0xC010;
      load(h.mem, 0, 0xED, op);
      step(h);
      expect(h.cpu.f & F_PV).toBe(F_PV); // copied from IFF2 = 1
      expect(h.cpu.interrupt()).toBeGreaterThan(0);
      expect(h.cpu.f & F_PV).toBe(0);
    });
  }

  it('an INT accepted one instruction later leaves the LD A,I P/V intact', () => {
    const h = newCpu();
    h.cpu.iff1 = true; h.cpu.iff2 = true; h.cpu.im = 1;
    h.cpu.sp = 0xC010;
    load(h.mem, 0, 0xED, 0x57, 0x00); // LD A,I ; NOP
    step(h, 2);
    h.cpu.interrupt();
    expect(h.cpu.f & F_PV).toBe(F_PV);
  });

  it('a blocked INT (IFF1 = 0) after LD A,I does not touch P/V', () => {
    const h = newCpu();
    h.cpu.iff1 = false; h.cpu.iff2 = true; h.cpu.im = 1;
    load(h.mem, 0, 0xED, 0x57);
    step(h);
    expect(h.cpu.interrupt()).toBe(0);
    expect(h.cpu.f & F_PV).toBe(F_PV);
  });
});

describe('Z80 — board M1 wait states stretch interrupt acknowledge cycles', () => {
  // INTA (M1 + IORQ) and the NMI response are M1 cycles, so a WAIT generator
  // keyed on /M1 (MSX: +1T per M1) stretches them exactly like an opcode
  // fetch. Base timings (Zilog UM0080): IM 0/1 13T, IM 2 19T, NMI 11T.
  for (const [im, base] of [[0, 13], [1, 13], [2, 19]] as const) {
    it(`IM ${im} acknowledge takes ${base} + 1 T with one M1 wait state`, () => {
      const h = newCpu();
      h.cpu.m1WaitStates = 1;
      h.cpu.iff1 = true; h.cpu.im = im; h.cpu.sp = 0xC010;
      const t0 = h.cpu.tStates;
      expect(h.cpu.interrupt()).toBe(base + 1);
      expect(h.cpu.tStates - t0).toBe(base + 1);
    });
  }

  it('the extra wait lands in the acknowledge, before the PC push', () => {
    const h = newCpu();
    h.cpu.m1WaitStates = 1;
    h.cpu.iff1 = true; h.cpu.im = 1; h.cpu.sp = 0xC010;
    const writes: number[] = [];
    const orig = h.cpu.write8;
    h.cpu.write8 = (a, v) => { writes.push(h.cpu.tStates); orig(a, v); };
    h.cpu.interrupt();
    expect(writes).toEqual([8, 11]); // push at T+7/T+10 shifted by the wait
  });

  it('NMI acknowledge takes 11 + 1 T with one M1 wait state', () => {
    const h = newCpu();
    h.cpu.m1WaitStates = 1;
    h.cpu.sp = 0xC010;
    h.cpu.nmi();
    expect(h.cpu.tStates).toBe(12);
  });
});

describe('Z80 — IM 2 uses the full data-bus vector byte', () => {
  it('an odd vector indexes the table at I:vector without clearing bit 0', () => {
    // The Z80 forms the IM 2 table address from I and the whole byte it reads
    // off the bus (Zilog UM0080 notes only that Zilog peripherals supply even
    // vectors) — the frame-interrupt 0xFF case already relies on bit 0 = 1.
    const h = newCpu();
    h.cpu.im = 2; h.cpu.iff1 = true; h.cpu.i = 0x80; h.cpu.sp = 0xC010;
    load(h.mem, 0x8010, 0x11, 0x22); // I:0x10 → 0x2211
    load(h.mem, 0x8011, 0x33, 0x44); // I:0x11 → 0x4433
    expect(h.cpu.interruptWithVector(0x11)).toBe(19);
    expect(h.cpu.pc).toBe(0x4433);
  });
});

describe('Z80 — RETI bus notification (onReti)', () => {
  // Only ED 4D is RETI; ED 45/55/5D/65/6D/75/7D are all RETN (Zilog Z80 CPU
  // User Manual; Sean Young, "The Undocumented Z80 Documented" §5.3).
  // Daisy-chained peripherals decode ED 4D to clear their under-service latch.
  it('ED 4D calls onReti once and returns to the popped address', () => {
    const h = newCpu();
    let calls = 0;
    h.cpu.onReti = () => { calls++; };
    h.cpu.sp = 0xC000;
    h.mem[0xC000] = 0x34; h.mem[0xC001] = 0x12;
    load(h.mem, 0, 0xED, 0x4D);
    step(h);
    expect(calls).toBe(1);
    expect(h.cpu.pc).toBe(0x1234);
  });

  for (const op of [0x45, 0x55, 0x5D, 0x65, 0x6D, 0x75, 0x7D]) {
    it(`ED ${op.toString(16).toUpperCase()} (RETN) does not call onReti`, () => {
      const h = newCpu();
      let calls = 0;
      h.cpu.onReti = () => { calls++; };
      h.cpu.sp = 0xC000;
      h.mem[0xC000] = 0x34; h.mem[0xC001] = 0x12;
      load(h.mem, 0, 0xED, op);
      step(h);
      expect(calls).toBe(0);
      expect(h.cpu.pc).toBe(0x1234);
    });
  }
});

describe('Z80 — RETN/RETI that turns interrupts back on delays INT', () => {
  // Like EI, a RETN or RETI that changes IFF1 from 0 to 1 lets one more
  // instruction run before a waiting INT is taken. All eight ED x5/xD opcodes
  // do it. Reference: redcode/Z80 wiki, "Interrupts"; also seen in a
  // switch-level simulation of the NMOS chip.
  const returned = (op: number, iff1: boolean, iff2: boolean) => {
    const h = newCpu();
    load(h.mem, 0, 0xED, op);
    load(h.mem, 0xC000, 0x00, 0x90); // return address 0x9000, where memory is NOPs
    h.cpu.sp = 0xC000;
    h.cpu.im = 1;
    h.cpu.iff1 = iff1; h.cpu.iff2 = iff2;
    step(h);
    return h;
  };

  for (const op of [0x45, 0x4D, 0x55, 0x5D, 0x65, 0x6D, 0x75, 0x7D]) {
    it(`ED ${op.toString(16).toUpperCase()} from an NMI handler: INT waits for one instruction`, () => {
      const h = returned(op, false, true);
      expect(h.cpu.interrupt()).toBe(0);
      step(h);
      expect(h.cpu.interrupt()).toBe(13);
      expect([h.mem[0xC001], h.mem[0xC000]]).toEqual([0x90, 0x01]); // after the NOP at 0x9000
    });
  }

  it('INT is taken straight away when interrupts were already on', () => {
    expect(returned(0x4D, true, true).cpu.interrupt()).toBe(13);
  });

  it('interrupts stay off when IFF2 = 0', () => {
    const h = returned(0x45, false, false);
    step(h);
    expect(h.cpu.interrupt()).toBe(0);
  });
});

describe('Z80 — bus activity of the acknowledge cycles', () => {
  // NMI: a normal opcode read at PC whose byte is thrown away, one internal
  // T-state, then the push (Zilog UM0080, "Non-Maskable Interrupt Response").
  it('NMI reads the opcode at PC, discards it and leaves PC on the stack', () => {
    const h = newCpu();
    load(h.mem, 0x8000, 0x3C); // INC A, which must not run
    h.cpu.pc = 0x8000; h.cpu.sp = 0xC010;
    const reads: [number, number][] = [];
    const read = h.cpu.read8;
    h.cpu.read8 = (a) => { reads.push([a, h.cpu.tStates]); return read(a); };
    h.cpu.nmi();
    expect(reads).toEqual([[0x8000, 0]]);
    expect(h.cpu.a).toBe(0);
    expect([h.mem[0xC00F], h.mem[0xC00E]]).toEqual([0x80, 0x00]);
    expect(h.cpu.tStates).toBe(11);
    expect(h.cpu.fetches).toBe(0); // not an instruction fetch
  });

  // The T-state between the acknowledge and the push holds I:R, as refresh did.
  for (const [name, im, at] of [['NMI', 1, 4], ['INT in IM 0', 0, 6], ['INT in IM 1', 1, 6], ['INT in IM 2', 2, 6]] as const) {
    it(`${name} spends T+${at} inside the CPU with I:R on the bus`, () => {
      const h = newCpu();
      h.cpu.im = im; h.cpu.iff1 = true; h.cpu.sp = 0xC010;
      h.cpu.i = 0x40; h.cpu.r = 0x7F;
      const probes: [number, number][] = [];
      h.cpu.contend = (a) => { probes.push([a, h.cpu.tStates]); };
      if (name === 'NMI') h.cpu.nmi(); else h.cpu.interrupt();
      expect(probes).toEqual([[0x407F, at]]);
    });
  }
});

describe('Z80 — IM 0 runs the instruction on the data bus', () => {
  // Zilog UM0080: in mode 0 the interrupting device supplies any instruction,
  // which takes two clocks longer than usual. PC stands still for the whole
  // instruction, and a prefix is followed by another acknowledge (redcode/Z80
  // wiki, "Interrupts", mode 0; a simulation of the NMOS chip does the same).
  const taken = (bus: number, ...atPc: number[]) => {
    const h = newCpu();
    load(h.mem, 0x8000, ...atPc);
    h.cpu.pc = 0x8000; h.cpu.sp = 0xC010;
    h.cpu.im = 0; h.cpu.iff1 = h.cpu.iff2 = true;
    const t = h.cpu.interruptWithVector(bus);
    expect(h.cpu.tStates).toBe(t);
    return { ...h, t };
  };

  it('RST 10h goes to 0010h in 13 T-states', () => {
    const { cpu, mem, t } = taken(0xD7);
    expect(cpu.pc).toBe(0x0010);
    expect([mem[0xC00F], mem[0xC00E]]).toEqual([0x80, 0x00]);
    expect(t).toBe(13);
  });

  it('INC A runs in 6 T-states and pushes nothing', () => {
    const { cpu, t } = taken(0x3C);
    expect([cpu.a, cpu.pc, cpu.sp, t]).toEqual([1, 0x8000, 0xC010, 6]);
    expect(cpu.iff1).toBe(false);
  });

  it('CALL reads both address bytes at PC and returns to it', () => {
    const { cpu, mem, t } = taken(0xCD, 0x34, 0x12);
    expect(cpu.pc).toBe(0x3434);
    expect([mem[0xC00F], mem[0xC00E]]).toEqual([0x80, 0x00]);
    expect(t).toBe(19);
  });

  it('JR counts from PC, not from past its offset', () => {
    const { cpu, t } = taken(0x18, 0x10);
    expect([cpu.pc, t]).toEqual([0x8010, 14]);
  });

  it('LD A,(nn) reads its data normally once the operands are in', () => {
    const { cpu } = taken(0x3A, 0x80, 0x55); // nn = 8080
    expect([cpu.pc, cpu.a]).toEqual([0x8000, 0x00]);
    expect(cpu.memptr).toBe(0x8081);
  });

  it('a prefix is followed by a second acknowledge, which finds the bus idle', () => {
    // DD, then FF: RST 38h. Two 6T acknowledges, 1T internal, two pushes.
    const { cpu, mem, t } = taken(0xDD, 0x23);
    expect([cpu.pc, t]).toEqual([0x0038, 19]);
    expect([mem[0xC00F], mem[0xC00E]]).toEqual([0x80, 0x00]);
    expect(cpu.r).toBe(2);
  });

  it('memory reads go back to normal afterwards', () => {
    const h = taken(0x3E, 0x12); // LD A,n
    expect(h.cpu.a).toBe(0x12);
    load(h.mem, 0x8000, 0x3E, 0x34);
    step(h);
    expect([h.cpu.a, h.cpu.pc]).toEqual([0x34, 0x8002]);
  });

  it('EI on the bus turns interrupts back on after one instruction', () => {
    const h = taken(0xFB);
    expect(h.cpu.interrupt()).toBe(0);
    step(h);
    expect(h.cpu.interrupt()).toBe(13);
  });

  it('a wait state per M1 lengthens the acknowledge once', () => {
    const h = newCpu();
    h.cpu.m1WaitStates = 1;
    h.cpu.im = 0; h.cpu.iff1 = true;
    expect(h.cpu.interruptWithVector(0x00)).toBe(7);
  });

  it('a byte supplied in IM 1 is not left over for a later interrupt', () => {
    const h = newCpu();
    h.cpu.im = 1; h.cpu.iff1 = true;
    h.cpu.interruptWithVector(0xD7);
    h.cpu.im = 0; h.cpu.iff1 = true;
    h.cpu.interrupt(); // idle bus: FF
    expect(h.cpu.pc).toBe(0x0038);
  });
});
