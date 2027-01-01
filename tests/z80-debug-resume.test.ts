import { describe, expect, it } from 'vitest';
import { entryForModel } from '@/machines/registry.ts';
import { Z80MachineBase } from '@/machines/shared/z80-machine-base.ts';
import { bareBoot } from './bare-boot.ts';

describe.each([
  { model: 'cpc6128', pc: 0x8000 },
  { model: 'hx-10', pc: 0x8000 },
  { model: 'colecovision', pc: 0x6000 },
  { model: 'sg1000', pc: 0xc000 },
] as const)('Z80 debugger on $model', ({ model, pc }) => {
  it('consumes the resume skip even if the last breakpoint was removed', () => {
    const m = bareBoot(entryForModel(model), model);
    try {
      if (!(m instanceof Z80MachineBase)) throw Error('Expected a Z80 machine');
      const cpu = m.cpu;
      if (model === 'hx-10') cpu.portOut(0xa8, 0x20); // Page 2 in the RAM slot.
      // JP to itself. Every instruction boundary has the same PC, so even
      // one unwanted skip will advance the fetch counter before the stop.
      cpu.write8(pc, 0xc3);
      cpu.write8(pc + 1, pc & 0xff);
      cpu.write8(pc + 2, pc >> 8);
      cpu.pc = pc;
      cpu.iff1 = cpu.iff2 = false;

      m.breakpoints.add(pc);
      m.tick();
      expect(m.stopReason?.kind).toBe('breakpoint');
      m.breakpoints.delete(pc);
      m.tick();
      expect(m.frameNumber).toBe(1);

      const fetches = cpu.fetches;
      m.breakpoints.add(pc);
      m.tick();
      expect(m.stopReason?.kind).toBe('breakpoint');
      expect(cpu.fetches).toBe(fetches);
    } finally { m.destroy(); }
  });
});
