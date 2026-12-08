/**
 * The beam log's register snapshot for a 6809: `packRegs` must keep every
 * register of the 6809's file through the four packed words, including a CC
 * with bit 7 (E) set, which lands in the sign bit of its word.
 */

import { describe, it, expect } from 'vitest';
import { packRegs, formatEntry, FLAG_REGS } from '../../mcp/beam.ts';
import { BEAM_PC, type BeamEntry } from '../../src/debug/beam-log.ts';
import { MC6809 } from '../../src/cores/mc6809.ts';
import { M6809DebugService, type M6809DebugTarget } from '../../src/debug/m6809/service.ts';
import type { Machine } from '../../src/machines/machine.ts';

describe('6809 beam register snapshot', () => {
  it('packs and prints A, B, X, Y, U, S, DP and CC', () => {
    const cpu = new MC6809();
    cpu.a = 0x12; cpu.b = 0x34; cpu.x = 0x5678; cpu.y = 0x9ABC; cpu.u = 0xDEF0;
    cpu.s = 0xCBEA; cpu.dp = 0xC8; cpu.cc = 0xD4;
    const debug = new M6809DebugService({ cpu } as unknown as M6809DebugTarget);
    const spec = { services: { debug }, beamInfo: () => null, kind: 'test' } as unknown as Machine;
    const [regLo, regHi, regX0, regX1] = packRegs(spec);
    const e: BeamEntry = {
      kind: BEAM_PC, frame: 0, t: 5, pc: 0x1000, addr: 0x1000, value: 0,
      flags: FLAG_REGS, regLo, regHi, regX0, regX1,
    };
    expect(formatEntry(spec, e, { offset: 0, limit: 1, showT: false, relDisplay: false }))
      .toBe('0 0 5 1000  [A=12 B=34 X=5678 Y=9ABC U=DEF0 S=CBEA DP=C8 CC=D4]');
  });
});
