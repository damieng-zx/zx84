/**
 * The MCP server's `--fast` session: no audio and one draw per frame, with the
 * program unable to tell. The code writes a new border colour and counts in RAM
 * for as long as it runs, so memory records how far the CPU got.
 */

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../mcp/rom-fetch.ts', async (original) => ({
  ...await original<typeof import('../../mcp/rom-fetch.ts')>(),
  fetchROM: async () => {
    // DI / LD HL,$8000 / loop: INC (HL) / LD A,(HL) / OUT ($FE),A / JP NZ,loop
    // / INC HL / JP loop
    const rom = new Uint8Array(0x10000);
    rom.set([0xf3, 0x21, 0x00, 0x80, 0x34, 0x7e, 0xd3, 0xfe, 0xc2, 0x04, 0x00, 0x23, 0xc3, 0x04, 0x00]);
    return rom;
  },
}));

const { initMachine, session, state } = await import('../../mcp/state.ts');
const { activeSpectrum } = await import('../../mcp/concrete.ts');

async function run(fast: boolean) {
  session.fast = fast;
  await initMachine('zx128kplus3');
  const spectrum = activeSpectrum()!;
  const samples = vi.spyOn(spectrum.mixer, 'generateSamples');
  const draws = vi.spyOn(spectrum.ula, 'renderFrame');
  state.spec.runUntil(20);
  return {
    samples: samples.mock.calls.length,
    draws: draws.mock.calls.length,
    tStates: state.spec.services.debug.tStates,
    pc: state.spec.services.debug.pc,
    ram: Array.from(state.spec.memory.snapshot().slice(0x8000, 0x8100)),
  };
}

afterEach(() => { session.fast = false; });

describe('--fast', () => {
  it('leaves the program at the same place, cycle and memory', async () => {
    const normal = await run(false);
    const fast = await run(true);
    // Each cell counts up to its wrap to 0 before the next starts, so exactly
    // one is part-way: the program ran, and stopped inside this window.
    expect(normal.ram.filter((byte) => byte !== 0)).toHaveLength(1);
    expect({ t: fast.tStates, pc: fast.pc, ram: fast.ram })
      .toEqual({ t: normal.tStates, pc: normal.pc, ram: normal.ram });
  });

  it('mixes no audio and draws each frame once', async () => {
    expect((await run(false)).samples).toBeGreaterThan(0);
    const fast = await run(true);
    expect(fast.samples).toBe(0);
    expect(fast.draws).toBe(20);
  });

  it('still holds after the model tool builds another machine', async () => {
    await run(true);
    await initMachine('zx48k');
    expect(state.spec.speedMultiplier).toBeNull();
    expect(activeSpectrum()!.scanlineAccuracy).toBe('low');
  });
});
