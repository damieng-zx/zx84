import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dragonEntry } from '@/machines/dragon/descriptor.ts';
import type { DragonMachine } from '@/machines/dragon/dragon-machine.ts';

const createDragon = await dragonEntry.load();

// MC6847 native field with VCLK from the SAM, without PAL clock pauses.
// https://www.6809.org.uk/dragon/hardware.shtml
describe.each(['dragon32', 'dragon64'] as const)('%s TV standard', model => {
  let m: DragonMachine;
  beforeEach(() => {
    m = createDragon(model, null, 'us');
    // BRA * in RAM. No ROM needed to observe the PIA pins.
    m.memory.ram.set([0x20, 0xFE], 0x2000);
    m.cpu.pc = 0x2000;
  });
  afterEach(() => m.destroy());

  it('uses the NTSC field length without speeding up the CPU or cassette clock', () => {
    expect(m.descriptor.locale).toBe('us');
    expect(m.cpuClockHz).toBe(894886.25);
    // 262 lines of 228 colour clocks, four colour clocks per slow cycle.
    expect(m.tStatesPerFrame).toBe(14934);
    expect(m.beamInfo().linesPerFrame).toBe(262);
    const start = m.clock;
    m.tick();
    // BRA takes three slow cycles and divides the field exactly.
    expect(m.clock - start).toBe(29868);
  });

  it('sends all 262 HS pulses and releases FS on line 224, including on the 64', () => {
    let line = -1;
    const edges: [number, boolean][] = [];
    const hs = m.pia0.setCA1.bind(m.pia0);
    const fs = m.pia0.setCB1.bind(m.pia0);
    m.pia0.setCA1 = level => { if (!level) line++; hs(level); };
    m.pia0.setCB1 = level => { edges.push([line, level]); fs(level); };
    m.tick();
    expect(line + 1).toBe(262);
    expect(edges).toEqual([[192, false], [224, true]]);
  });

  it('offers two NTSC phases and raw pixels only on the NTSC display', () => {
    expect(dragonEntry.descriptor(model, 'uk').ui.colorMapChoice).toBeUndefined();
    expect(m.descriptor.ui.colorMapChoice?.setting).toBe('dragon-artifact');
    const { vdg } = m;
    vdg.ag = vdg.gm0 = vdg.gm1 = vdg.gm2 = vdg.css = true;
    m.memory.ram.set([0xAA, 0x55, 0xFF, 0x00], m.sam.displayBase);
    const pixel = (x: number) => m.video.pixels32[24 * 320 + 32 + x];
    const setPhase = (phase: string) => {
      m.applySettings({ get: <T>(key: string, fallback: T) => key === 'dragon-artifact' ? phase as T : fallback });
      m.tick();
    };
    m.tick();
    const red = pixel(0), blue = pixel(8);
    expect(red).not.toBe(blue);
    expect(pixel(1)).toBe(red);
    setPhase('blue-red');
    expect([pixel(0), pixel(8)]).toEqual([blue, red]);
    setPhase('off');
    expect(pixel(16)).not.toBe(pixel(24));
    expect([pixel(0), pixel(1)]).toEqual([pixel(16), pixel(24)]);
  });

  it('preserves NTSC snapshots and refuses a different TV standard before restoring RAM', async () => {
    const pal = createDragon(model, null);
    try {
      expect(pal.tStatesPerFrame).toBe(17784);
      const file = m.services.snapshots.saveSync();
      m.memory.ram[0x2000] = 0;
      expect(await m.services.snapshots.restoreSync(file)).toBe(true);
      expect(m.memory.ram[0x2000]).toBe(0x20);
      pal.memory.ram[0x2000] = 42;
      expect(await pal.services.snapshots.apply(file, 'us.dragonstate')).toMatchObject({
        ok: false, message: expect.stringContaining('NTSC'),
      });
      expect(pal.memory.ram[0x2000]).toBe(42);
      expect(await m.services.snapshots.restoreSync(pal.services.snapshots.saveSync())).toBe(false);
    } finally {
      pal.destroy();
    }
  });
});
