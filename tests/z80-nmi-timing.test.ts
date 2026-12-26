/**
 * What an NMI costs on machines that slow the CPU down. The acknowledge is an
 * opcode read at PC, so it waits for the video chip exactly as a fetch does.
 */
import { describe, expect, it } from 'vitest';
import { CpcMachine } from '@/machines/cpc/cpc-machine.ts';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';

describe('NMI on a 48K Spectrum', () => {
  // The first contended T-state of the frame (14335) holds an access to
  // 4000-7FFF for 6 T-states. The stack and I are kept out of that range.
  const cost = (pc: number): number => {
    const s = new Spectrum('zx48k', null);
    try {
      const { cpu } = s;
      cpu.pc = pc; cpu.sp = 0xC000; cpu.i = 0x3F;
      const start = cpu.tStates = s.contention.frameStartTStates + 14335;
      cpu.nmi();
      return cpu.tStates - start;
    } finally {
      s.destroy();
    }
  };

  it('waits for the ULA when PC is in contended RAM: 11 + 6 T-states', () => {
    expect(cost(0x5000)).toBe(17);
  });

  it('takes the plain 11 T-states when PC is not', () => {
    expect(cost(0x8000)).toBe(11);
  });
});

describe('NMI on a CPC', () => {
  // Each bus cycle starts on a 4 T-state boundary: from T = 1 the read waits
  // until 4 and ends at 9, the pushes start at 12 and 16, and it is over at 19.
  it('lines its opcode read and both pushes up with the 1 us grid', () => {
    const m = new CpcMachine('cpc6128', null);
    try {
      m.cpu.pc = 0x8000; m.cpu.sp = 0xC000;
      m.cpu.tStates = 1;
      m.cpu.nmi();
      expect(m.cpu.tStates).toBe(19);
    } finally {
      m.destroy();
    }
  });
});
