/**
 * ColecovisionMachine — the VDP INT → Z80 NMI wiring and the NTSC/PAL models
 * (field timing, VDP colour table, BIOS image).
 */
import { describe, it, expect } from 'vitest';
import { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';
import { colecovisionEntry } from '@/machines/colecovision/descriptor.ts';
import { MSX_PALETTES } from '@/cores/tms9918a.ts';

/**
 * A minimal BIOS: enable the VDP frame interrupt, then spin with maskable
 * interrupts disabled. The NMI handler at 0x0066 counts into RAM at 0x7000,
 * optionally acknowledges the VDP by reading its status, and returns.
 */
function nmiBios(acknowledge: boolean): Uint8Array {
  const rom = new Uint8Array(0x2000);
  rom.set([
    0xF3,             // 0000 DI
    0x31, 0x00, 0x74, // 0001 LD SP,0x7400 (top of the 1KB RAM)
    0x3E, 0x60,       // 0004 LD A,0x60    (display enable + IE)
    0xD3, 0xBF,       // 0006 OUT (0xBF),A
    0x3E, 0x81,       // 0008 LD A,0x81    (write register 1)
    0xD3, 0xBF,       // 000A OUT (0xBF),A
    0x18, 0xFE,       // 000C JR 0x000C
  ], 0x0000);
  rom.set([
    0xF5,             // 0066 PUSH AF
    0x3A, 0x00, 0x70, // 0067 LD A,(0x7000)
    0x3C,             // 006A INC A
    0x32, 0x00, 0x70, // 006B LD (0x7000),A
    ...(acknowledge
      ? [0xDB, 0xBF]  // 006E IN A,(0xBF)
      : [0x00, 0x00]),
    0xF1,             // 0070 POP AF
    0xED, 0x45,       // 0071 RETN
  ], 0x0066);
  return rom;
}

function boot(model: 'colecovision' | 'colecovision-pal', acknowledge: boolean): ColecovisionMachine {
  const m = new ColecovisionMachine(model);
  m.loadROM(nmiBios(acknowledge));
  m.reset();
  return m;
}

describe('ColecovisionMachine', () => {
  it('takes one NMI per frame through 0x0066, even with interrupts disabled', () => {
    const m = boot('colecovision', true);
    m.runUntil(10);
    // IE is set within the first few instructions, so all ten fields deliver.
    expect(m.memory.readByte(0x7000)).toBe(10);
    expect(m.cpu.iff1).toBe(false);
  });

  // TMS9918A data manual: the frame flag is set at the end of the raster scan
  // of the last line of the active display, with 192 lines of it done.
  it('takes the NMI as the last active line ends', () => {
    const m = boot('colecovision', true);
    m.runUntil(2);
    const at: number[] = [];
    m.cpu.onInterrupt = () => { at.push(Math.floor(m.beam().t / 228)); };
    m.runUntil(1);
    expect(at).toEqual([192]);     // lines count from 0, so 0-191 are done
  });

  it('tells the regions\' BIOSes apart by the field rate at 0x0069', () => {
    const bios = (rate: number): Uint8Array => {
      const rom = new Uint8Array(0x2000);
      rom[0] = 0x31; rom[0x66] = 0xC3; rom[0x69] = rate;
      return rom;
    };
    expect(colecovisionEntry.detectModelForRom(bios(60))).toBe('colecovision');
    expect(colecovisionEntry.detectModelForRom(bios(50))).toBe('colecovision-pal');
    expect(colecovisionEntry.detectModelForRom(bios(0))).toBeNull();
    expect(colecovisionEntry.detectModelForRom(new Uint8Array(0x4000))).toBeNull();
  });

  it('never re-enters the NMI while the VDP flag stays unacknowledged', () => {
    const m = boot('colecovision', false);
    m.runUntil(10);
    expect(m.memory.readByte(0x7000)).toBe(1);
  });

  it('NTSC runs 262-line fields at ≈60 Hz with the TMS9928A colours', () => {
    const m = new ColecovisionMachine('colecovision');
    expect(m.timing.lines).toBe(262);
    expect(m.tStatesPerFrame).toBe(262 * 228);
    expect(m.timing.frameHz).toBeCloseTo(59.92, 2);
    expect(m.vdp.palette).toBe(MSX_PALETTES.ntsc);
  });

  it('PAL runs 313-line fields at ≈50 Hz with the TMS9929A colours', () => {
    const m = new ColecovisionMachine('colecovision-pal');
    expect(m.timing.lines).toBe(313);
    expect(m.tStatesPerFrame).toBe(313 * 228);
    expect(m.timing.frameHz).toBeCloseTo(50.16, 2);
    expect(m.vdp.palette).toBe(MSX_PALETTES.pal);
  });

  it('a field advances the CPU by the region\'s T-states', () => {
    for (const model of ['colecovision', 'colecovision-pal'] as const) {
      const m = boot(model, true);
      const t0 = m.cpu.tStates;
      m.tick();
      const elapsed = m.cpu.tStates - t0;
      expect(elapsed).toBeGreaterThanOrEqual(m.tStatesPerFrame);
      expect(elapsed).toBeLessThan(m.tStatesPerFrame + 32);
    }
  });

  it('offers both regions with their own BIOS images', () => {
    expect([...colecovisionEntry.models]).toEqual(['colecovision', 'colecovision-pal']);
    expect(colecovisionEntry.romSources('colecovision')).toEqual(['colecovision/ntsc-bios.rom']);
    expect(colecovisionEntry.romSources('colecovision-pal')).toEqual(['colecovision/pal-bios.rom']);
  });
});
