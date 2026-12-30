/**
 * The beam log's register snapshot for a TMS9900: WP, ST, R0-R4 and R11 must
 * come through the four packed words, including values with the top bit set.
 */

import { describe, it, expect } from 'vitest';
import { packRegs, formatEntry, FLAG_REGS } from '../../mcp/beam.ts';
import { BEAM_PC, type BeamEntry } from '../../src/debug/beam-log.ts';
import { TMS9900 } from '../../src/cores/tms9900.ts';
import { Tms9900DebugService, type Tms9900DebugTarget } from '../../src/debug/tms9900/service.ts';
import type { Machine } from '../../src/machines/machine.ts';

describe('TMS9900 beam register snapshot', () => {
  it('packs and prints WP, ST, R0-R4 and R11', () => {
    const cpu = new TMS9900();
    cpu.wp = 0x83E0;
    cpu.st = 0xD002;
    // R0-R15 as big-endian words: Rn = >8n0n, R11 = >8B0B.
    const readByte = (a: number): number => {
      const n = (a - 0x83E0) >> 1;
      return a & 1 ? n : 0x80 | n;
    };
    const debug = new Tms9900DebugService({ cpu, memory: { readByte } } as unknown as Tms9900DebugTarget);
    const spec = { services: { debug }, beamInfo: () => null, kind: 'test' } as unknown as Machine;
    const [regLo, regHi, regX0, regX1] = packRegs(spec);
    const e: BeamEntry = {
      kind: BEAM_PC, frame: 0, t: 5, pc: 0x1000, addr: 0x1000, value: 0,
      flags: FLAG_REGS, regLo, regHi, regX0, regX1,
    };
    expect(formatEntry(spec, e, { offset: 0, limit: 1, showT: false, relDisplay: false }))
      .toBe('0 0 5 1000  [WP=83E0 ST=D002 R0=8000 R1=8101 R2=8202 R3=8303 R4=8404 R11=8B0B]');
  });
});
