/**
 * Currah µSpeech — paging latch, memory-mapped SP0256 interface and sample clock.
 *
 * Documented behaviour (Currah µSpeech ROM disassembly + the unit's address decode):
 *   • any access to 0x0038 — fetch, read, write, IN, OUT — toggles the unit's
 *     2 KB ROM in and out of 0x0000-0x3FFF; the flip lands after that access;
 *   • 0x0000-0x07FF is the ROM, mirrored at 0x0800-0x0FFF;
 *   • 0x1000 reads with bit 0 set while the SP0256 is busy (LRQ deasserted) and
 *     takes an allophone number (bits 0-5) on writes;
 *   • writes to 0x3000-0x3FFF select the low (even) or high (odd) pitch;
 *   • the registers answer port cycles as well as memory ones.
 * The access kinds and mirrors are T. Busse's measurements of a real unit.
 */

import { describe, it, expect } from 'vitest';
import { CurrahUSpeech } from '@/machines/spectrum/peripherals/currah-uspeech.ts';
import { SpectrumMemory } from '@/machines/spectrum/memory.ts';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';

/** A 2 KB µSpeech ROM whose byte at offset n is (n & 0xFF) ^ 0x5A, so mirrors are visible. */
function patternRom(): Uint8Array {
  return Uint8Array.from({ length: 2048 }, (_, n) => (n & 0xFF) ^ 0x5A);
}

function setup(): { u: CurrahUSpeech; mem: SpectrumMemory } {
  const mem = new SpectrumMemory('zx48k');
  const sysRom = new Uint8Array(16384).fill(0xC3);
  mem.loadROM(sysRom);
  const u = new CurrahUSpeech();
  u.enabled = true;
  u.loadROM(patternRom());
  return { u, mem };
}

describe('currah µSpeech — paging latch', () => {
  it('does not toggle unless it is fitted and has its ROM', () => {
    const { u, mem } = setup();
    u.enabled = false;
    u.toggle(mem, false);
    expect(u.pagedIn).toBe(false);
    const bare = new CurrahUSpeech();
    bare.enabled = true;                       // no ROM image loaded
    bare.toggle(mem, false);
    expect(bare.pagedIn).toBe(false);
  });

  it('maps its ROM at 0x0000 and mirrors it at 0x0800', () => {
    const { u, mem } = setup();
    u.toggle(mem, false);
    expect(u.pagedIn).toBe(true);
    const rom = patternRom();
    expect(Array.from(mem.flat.subarray(0, 2048))).toEqual(Array.from(rom));
    expect(Array.from(mem.flat.subarray(0x0800, 0x1000))).toEqual(Array.from(rom));
  });

  it('takes the whole of 0x2000-0x3FFF as unmapped (floating high), not the Spectrum ROM', () => {
    const { u, mem } = setup();
    u.toggle(mem, false);
    expect(mem.flat.subarray(0x2000, 0x4000).every((b) => b === 0xFF)).toBe(true);
  });

  it('toggles back out and restores the Spectrum ROM', () => {
    const { u, mem } = setup();
    u.toggle(mem, false);
    u.toggle(mem, true);                       // slot 0 is "owned" by us, so this must still page out
    expect(u.pagedIn).toBe(false);
    expect(mem.flat[0x0000]).toBe(0xC3);
    expect(mem.flat[0x3FFF]).toBe(0xC3);
  });

  it('ignores the toggle while another interface owns slot 0', () => {
    const { u, mem } = setup();
    u.toggle(mem, true);
    expect(u.pagedIn).toBe(false);
    expect(mem.flat[0]).toBe(0xC3);
  });

  it('a hardware reset drops it out', () => {
    const { u, mem } = setup();
    u.toggle(mem, false);
    u.reset(mem);
    expect(u.pagedIn).toBe(false);
    expect(mem.flat[0]).toBe(0xC3);
  });
});

describe('currah µSpeech — SP0256 interface at 0x1000', () => {
  /** Chip program: every command plays one short silent frame, then halts. */
  function withChip(): { u: CurrahUSpeech; mem: SpectrumMemory } {
    const s = setup();
    // 64 JMP vectors to 0x1100, where a PAUSE (repeat 1) and an RTS sit.
    const rom = new Uint8Array(2048);
    for (let cmd = 0; cmd < 64; cmd++) { rom[cmd * 2] = 0xE8; rom[cmd * 2 + 1] = 0x00; } // JMP 0x1100 (op 0xE, page nibble 1 bit-reversed = 8)
    rom[0x100] = 0xF1;  // PAUSE (op 0xF), repeat 1
    rom[0x101] = 0x00;  // RTS
    s.u.chip.loadRaw(rom);
    return s;
  }

  it('reads bit 0 clear while the chip is ready, across the whole 0x1000-0x1FFF page', () => {
    const { u, mem } = withChip();
    u.toggle(mem, false);
    expect(mem.flat[0x1000] & 1).toBe(0);
    expect(mem.flat[0x1FFF] & 1).toBe(0);
  });

  it('sets bit 0 as soon as a command is written, and clears it once the chip has taken it', () => {
    const { u, mem } = withChip();
    u.toggle(mem, false);
    u.write(0x1000, 0x05, mem);
    expect(mem.flat[0x1000] & 1).toBe(1);
    expect(mem.flat[0x1ABC] & 1).toBe(1);
    // One chip sample is 312 chip clocks ~ 350 T-states at 3.5 MHz.
    u.advance(400, mem);
    expect(mem.flat[0x1000] & 1).toBe(0);
  });

  it('keeps only bits 0-5 of the command (bit 6 is the pitch flag, bit 7 unused)', () => {
    const { u, mem } = withChip();
    u.toggle(mem, false);
    u.write(0x1000, 0xC5, mem);
    expect(u.lastCommand).toBe(0x05);
  });

  it('drops a write that arrives while the chip is still busy', () => {
    const { u, mem } = withChip();
    u.toggle(mem, false);
    u.write(0x1000, 0x05, mem);
    u.write(0x1000, 0x09, mem);
    expect(u.lastCommand).toBe(0x05);
    expect(u.accepted).toBe(1);
  });

  it('does not let writes disturb the ROM or the unmapped area', () => {
    const { u, mem } = withChip();
    u.toggle(mem, false);
    const rom = patternRom();
    u.write(0x0100, 0xEE, mem);
    u.write(0x0900, 0xEE, mem);
    u.write(0x2000, 0xEE, mem);
    expect(mem.flat[0x0100]).toBe(rom[0x100]);
    expect(mem.flat[0x0900]).toBe(rom[0x100]);
    expect(mem.flat[0x2000]).toBe(0xFF);
    expect(u.accepted).toBe(0);
  });

  it('latches the pitch from the low bit of the address written at 0x3000', () => {
    const { u, mem } = withChip();
    u.toggle(mem, false);
    expect(u.highPitch).toBe(false);
    u.write(0x3001, 0x40, mem);
    expect(u.highPitch).toBe(true);
    u.write(0x3000, 0x00, mem);
    expect(u.highPitch).toBe(false);
    // Mirrored through the page, on bit 0 alone; 0x2000 and 0x1000 are not in it.
    u.write(0x3ABD, 0x00, mem);
    expect(u.highPitch).toBe(true);
    u.write(0x2000, 0x00, mem);
    u.write(0x1000, 0x00, mem);
    expect(u.highPitch).toBe(true);
    u.write(0x3FFE, 0xFF, mem);
    expect(u.highPitch).toBe(false);
  });
});

describe('currah µSpeech — output', () => {
  it('is silent while idle', () => {
    const { u, mem } = setup();
    u.ensureRates(3_500_000, 44100);
    for (let i = 0; i < 100; i++) { u.advance(80, mem); expect(u.generateSampleMono()).toBe(0); }
  });
});

describe('currah µSpeech — on a running Spectrum\'s bus', () => {
  /** A 48K with the unit fitted and a program at 0x8000. The Spectrum ROM is all
   *  NOPs except for a C9 at 0x0038. */
  function fitted(...program: number[]): Spectrum {
    const s = new Spectrum('zx48k', null);
    const rom = new Uint8Array(16384);
    rom[0x0038] = 0xC9;
    s.loadROM(rom);
    s.currah.enabled = true;
    s.currah.loadROM(patternRom());
    program.forEach((b, i) => s.memory.writeByte(0x8000 + i, b));
    s.cpu.pc = 0x8000;
    s.cpu.sp = 0xFF00;
    return s;
  }
  const UNIT_38 = 0x38 ^ 0x5A;                 // what the unit's own ROM holds at 0x0038

  it('LD A,(0038) toggles after the read, so it reads the ROM that was there', () => {
    const s = fitted(0x3A, 0x38, 0x00, 0x3A, 0x38, 0x00);
    s.cpu.step();
    expect([s.cpu.a, s.currah.pagedIn]).toEqual([0xC9, true]);
    s.cpu.step();
    expect([s.cpu.a, s.currah.pagedIn]).toEqual([UNIT_38, false]);
  });

  it('LD (0038),A, IN and OUT toggle too, whatever the value', () => {
    // LD BC,0038 ; LD (0038),A ; IN A,(C) ; OUT (C),A ; IN A,(C)
    const s = fitted(0x01, 0x38, 0x00, 0x32, 0x38, 0x00, 0xED, 0x78, 0xED, 0x79, 0xED, 0x78);
    const seen = [0, 0, 0, 0, 0].map(() => { s.cpu.step(); return s.currah.pagedIn; });
    expect(seen).toEqual([false, true, false, true, false]);
  });

  it('the opcode fetch at 0x0038 toggles once', () => {
    const s = fitted(0xCD, 0x38, 0x00);        // CALL 0038, a RET
    s.cpu.step();
    expect(s.currah.pagedIn).toBe(false);
    s.cpu.step();
    expect([s.currah.pagedIn, s.cpu.pc]).toEqual([true, 0x8003]);
  });

  it('its neighbours do not toggle: 0037, 0039, port 0138', () => {
    // LD A,(0037) ; LD A,(0039) ; LD BC,0138 ; IN A,(C)
    const s = fitted(0x3A, 0x37, 0x00, 0x3A, 0x39, 0x00, 0x01, 0x38, 0x01, 0xED, 0x78);
    for (let i = 0; i < 4; i++) s.cpu.step();
    expect(s.currah.pagedIn).toBe(false);
  });

  it('OUT to 1xxx speaks, IN from it gives the busy bit, and OUT to 3xxx sets the pitch', () => {
    const s = fitted();
    const { cpu, currah } = s;
    cpu.portOut(0x1001, 0x05);                 // not paged in: nobody listens
    expect(currah.accepted).toBe(0);
    cpu.read8(0x0038);
    expect(cpu.portIn(0x1000) & 1).toBe(0);
    cpu.portOut(0x1ABD, 0x05);
    expect(currah.lastCommand).toBe(0x05);
    expect(cpu.portIn(0x1000) & 1).toBe(1);
    cpu.portOut(0x3FFF, 0);
    expect(currah.highPitch).toBe(true);
    cpu.portIn(0x3000);                        // reads there do nothing
    cpu.read8(0x3000);
    expect(currah.highPitch).toBe(true);
    cpu.portOut(0x3000, 0);
    expect(currah.highPitch).toBe(false);
  });

  it('taking the unit off gives the CPU its own bus back', () => {
    const s = fitted();
    s.currah.enabled = false;
    s.cpu.read8(0x0038);
    s.cpu.portIn(0x0038);
    expect(s.currah.pagedIn).toBe(false);
    s.currah.enabled = true;
    s.cpu.read8(0x0038);
    expect(s.currah.pagedIn).toBe(true);
  });
});

/* Both units want the IM 1 routine: the µSpeech from 0x0038, the +D at 0x003A.
 * The µSpeech ROM hands back with a JP 0038, whose fetch pages it out. */
describe('currah µSpeech — sharing the interrupt routine with a +D', () => {
  it('the +D stays out until the µSpeech has handed back, then pages in', () => {
    const s = new Spectrum('zx48k', null);
    s.loadROM(new Uint8Array(0x4000));          // NOPs
    const speech = new Uint8Array(2048);
    speech.set([0xC3, 0x38, 0x00], 0x3B);       // 003B: JP 0038
    s.currah.loadROM(speech);
    s.currah.enabled = true;
    s.mgtPlusD.loadROM(new Uint8Array(0x2000));
    s.mgtPlusD.enabled = true;
    s.reset();
    s.mgtPlusD.pageOut(s.memory);               // it holds slot 0 from reset
    s.cpu.pc = 0x0038;

    const at3B: string[] = [];
    s.onTrap = (pc) => {
      if (pc === 0x003B) at3B.push(s.currah.pagedIn ? 'uspeech' : s.mgtPlusD.pagedIn ? '+D' : 'spectrum');
      return false;
    };
    s.tick();
    expect(at3B.slice(0, 2)).toEqual(['uspeech', '+D']);
  });
});
