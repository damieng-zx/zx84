/** `.sgstate`: a machine carried on in another must run on exactly as it would have. */

import { describe, expect, it } from 'vitest';
import { Sg1000Machine } from '@/machines/sg1000/sg1000-machine.ts';
import type { Sg1000Model } from '@/machines/sg1000/models.ts';
import { machineWith, rom } from './helpers.ts';

/** Fills RAM and VRAM with a pattern that never repeats, from interrupts on. */
const BUSY = rom(0x2000, {
  0x0000: [0x31, 0x00, 0xC4, 0xED, 0x56, 0xFB, 0x23, 0x7D, 0xD3, 0xBE, 0xAC, 0xD3, 0x7F, 0x32, 0x40, 0xC0, 0x18, 0xF4],
  0x0038: [0xF5, 0xDB, 0xBF, 0x3A, 0x00, 0xC0, 0x3C, 0x32, 0x00, 0xC0, 0x32, 0x01, 0x80, 0xF1, 0xFB, 0xC9],
});

const quiet = (model: Sg1000Model): Sg1000Machine => {
  const m = new Sg1000Machine(model);
  m.start = async () => {};
  return m;
};

describe('SG-1000 snapshots', () => {
  it.each(['sg1000', 'sc3000', 'sc3000-pal'] as const)('carries on exactly on the %s', async model => {
    const a = machineWith(BUSY, model);
    a.start = async () => {};
    a.setCartridgeBoard('castle');
    a.vdp.writeControl(0xE0); a.vdp.writeControl(0x81);
    for (let i = 0; i < 7; i++) a.tick();
    const saved = await a.services.snapshots.save('.sgstate');

    const b = quiet(model);
    expect(await b.services.snapshots.apply(saved, 'x.sgstate')).toMatchObject({ ok: true });
    expect(b.memory.cartridgeBoard).toBe('castle');
    for (let i = 0; i < 3; i++) { a.tick(); b.tick(); }
    expect(b.cpu.tStates).toBe(a.cpu.tStates);
    expect(b.cpu.pc).toBe(a.cpu.pc);
    expect(b.memory.snapshot()).toEqual(a.memory.snapshot());
    expect(b.vdp.vram).toEqual(a.vdp.vram);
    expect(b.pixels).toEqual(a.pixels);
    expect(b.memory.readByte(0xC000)).toBeGreaterThan(5);   // the interrupts were running
  });

  it('keeps a PAUSE the CPU has not taken', async () => {
    const a = machineWith(rom(0x2000, { 0: [0xF3, 0x18, 0xFE], 0x66: [0x3E, 0x99, 0x18, 0xFE] }));
    a.pressPause();
    const saved = a.services.snapshots.saveSync();
    const b = quiet('sg1000');
    expect(await b.services.snapshots.restoreSync(saved)).toBe(true);
    b.tick();
    expect(b.cpu.a).toBe(0x99);
  });

  it('refuses another model\'s and a damaged one, and changes nothing', async () => {
    const saved = await machineWith(BUSY, 'sc3000').services.snapshots.save('.sgstate');
    const b = machineWith(BUSY);
    b.start = async () => {};
    b.memory.writeByte(0xC123, 0x42);
    expect((await b.services.snapshots.apply(saved, 'x.sgstate')).ok).toBe(false);
    saved[saved.length - 9] ^= 0xFF;
    expect((await b.services.snapshots.apply(saved, 'x.sgstate')).ok).toBe(false);
    expect(b.memory.readByte(0xC123)).toBe(0x42);
  });
});
