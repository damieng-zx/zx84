/**
 * The BBC Micro Model B+: its paged RAM, shadow screen, ROM numbering and disc
 * window, and which of the BBC's devices are on the 1 MHz bus.
 *
 * Expected results come from Acorn's "BBC Microcomputer Service Manual"
 * (October 1985), section 2 (the B+): 5.2 CPU timing, 5.4 address decoding and
 * memory, 5.5 disc interface, and the notes on IC36 (the memory PAL), IC39,
 * IC45 and IC46. The programs are hand-assembled; the last block runs the real
 * OS 2.00, BASIC II and DFS 2.26 when they are cached under mcp/.cache/bbc.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import { bbcDescriptor, bbcEntry } from '@/machines/bbc/descriptor.ts';
import type { SettingsView } from '@/machines/machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** Which board: a B+ with 64K or 128K, or the Model B. */
type Board = '64' | '128' | 'bbc-b';

/** A machine with its settings read, as the shell builds one. */
function build(which: Board): BbcMachine {
  const m = new BbcMachine(which === 'bbc-b' ? 'bbc-b' : 'bbc-b-plus', null);
  m.prepare(viewOf({ 'bbc-plus-ram': which }));
  return m;
}

/** A machine whose OS ROM holds only a reset vector (to $C000). */
function board(which: Board = '64'): BbcMachine {
  const rom = new Uint8Array(0x4000);
  rom[0x3FFD] = 0xC0;
  const m = build(which);
  m.loadROM(rom);
  m.reset();
  return m;
}

/** Settings as given, and every other at the machine's own default. */
function viewOf(values: Record<string, string>): SettingsView {
  return { get: (key: string, fallback: unknown) => values[key] ?? fallback } as unknown as SettingsView;
}

const poke = (m: BbcMachine, addr: number, value: number): void => m.memory.writeByte(addr, value);
const peek = (m: BbcMachine, addr: number): number => m.memory.readByte(addr);

/** Put `code` where the CPU will fetch it at `pc` (RAM, paged RAM, the current
 *  ROM number or the OS) and run `n` instructions of it. */
function runAt(m: BbcMachine, pc: number, code: number[], n = 1): void {
  code.forEach((b, i) => {
    const a = pc + i;
    if (a >= 0xC000) m.memory.osRom[a & 0x3FFF] = b;
    else if (a >= 0x8000 && !m.memory.pagedRamOn) m.memory.roms[m.memory.romsel][a & 0x3FFF] = b;
    else poke(m, a, b);
  });
  m.cpu.pc = pc;
  for (let i = 0; i < n; i++) m.stepInstruction();
}

/** STA addr with A = value. */
function storeFrom(m: BbcMachine, pc: number, addr: number, value: number): void {
  m.cpu.a = value;
  runAt(m, pc, [0x8D, addr & 0xFF, addr >> 8]);
}

/** LDA addr: what code at `pc` reads there. */
function loadFrom(m: BbcMachine, pc: number, addr: number): number {
  runAt(m, pc, [0xAD, addr & 0xFF, addr >> 8]);
  return m.cpu.a;
}

describe('B+ registration', () => {
  it('is one model, on OS 2.00 and the Model B\'s BASIC', () => {
    expect(bbcEntry.models.filter(m => m.startsWith('bbc-b-plus'))).toEqual(['bbc-b-plus']);
    expect(bbcEntry.romSources('bbc-b-plus')).toEqual(['bbc/os20.rom', 'bbc/basic2.rom']);
    expect(bbcEntry.romSources('bbc-b')).toEqual(['bbc/os12.rom', 'bbc/basic2.rom']);
  });

  it('offers a disc interface and a second processor but no sideways RAM boards', () => {
    expect(bbcDescriptor('bbc-b-plus').ui.peripherals?.map(p => p.id)).toEqual(['disk', 'tube']);
  });

  it('is a 128K unless set otherwise, whatever RAM boards the Model B has', () => {
    const m = new BbcMachine('bbc-b-plus', null);
    m.prepare(viewOf({ 'bbc-swr': String(0x00F0) }));
    expect(m.memory.ramBanks).toBe(0x3003);
    m.prepare(viewOf({ 'bbc-swr': String(0x00F0), 'bbc-plus-ram': '64' }));
    expect(m.memory.ramBanks).toBe(0);
    m.destroy();
  });
});

describe('B+ paged RAM (ROMSEL bit 7)', () => {
  it('replaces the ROM at &8000-&AFFF and leaves its top 4K at &B000', () => {
    const m = board();
    m.memory.loadSidewaysRom(4, new Uint8Array(0x4000).fill(0x44));
    poke(m, 0xFE30, 0x84);
    for (const [addr, value] of [[0x8000, 1], [0xAFFF, 2], [0xB000, 3], [0xBFFF, 4]] as const) poke(m, addr, value);
    expect([0x8000, 0xAFFF, 0xB000, 0xBFFF].map(a => peek(m, a))).toEqual([1, 2, 0x44, 0x44]);
    expect([0x8000, 0xAFFF, 0xB000].map(a => m.memory.snapshot()[a])).toEqual([1, 2, 0x44]);
    poke(m, 0xFE30, 0x04);
    expect([0x8000, 0xAFFF].map(a => peek(m, a))).toEqual([0x44, 0x44]);
    poke(m, 0xFE30, 0x89);                          // the same RAM whichever ROM is selected
    expect([0x8000, 0xAFFF].map(a => peek(m, a))).toEqual([1, 2]);
    m.destroy();
  });

  it('is not the shadow RAM: neither shows through the other', () => {
    const m = board();
    poke(m, 0xFE30, 0x80);
    for (let a = 0x8000; a < 0xB000; a += 0x100) poke(m, a, 0x55);
    expect(m.memory.aux.subarray(0x3000).every(b => b === 0)).toBe(true);
    expect(m.memory.ram.every(b => b === 0)).toBe(true);
    m.destroy();
  });

  it('does nothing on the Model B, which latches only the ROM number', () => {
    const m = board('bbc-b');
    m.memory.loadSidewaysRom(14, new Uint8Array(0x4000).fill(0x44));
    poke(m, 0xFE30, 0x8E);
    poke(m, 0x8000, 1);
    expect(peek(m, 0x8000)).toBe(0x44);
    m.destroy();
  });
});

describe('B+ latch decoding (A2 of &FE30-&FE3F)', () => {
  it('reaches the ROM select latch with A2 low and the shadow latch with A2 high', () => {
    const m = board();
    for (const addr of [0xFE30, 0xFE33, 0xFE38, 0xFE3B]) {
      poke(m, addr, 0x86);
      expect([m.memory.romsel, m.memory.pagedRamOn, m.memory.shadowOn], addr.toString(16)).toEqual([6, true, false]);
      poke(m, addr, 0x0F);
    }
    for (const addr of [0xFE34, 0xFE37, 0xFE3C, 0xFE3F]) {
      poke(m, addr, 0x86);
      expect([m.memory.romsel, m.memory.pagedRamOn, m.memory.shadowOn], addr.toString(16)).toEqual([15, false, true]);
      poke(m, addr, 0x7F);
      expect(m.memory.shadowOn).toBe(false);
    }
    m.destroy();
  });

  it('cannot read either latch back', () => {
    const m = board();
    poke(m, 0xFE30, 0x04);
    expect([peek(m, 0xFE30), peek(m, 0xFE34)]).toEqual([0xFF, 0xFF]);
    m.destroy();
  });

  it('sets the shadow latch from carry with ROR &FE34, as OS 2.00 does', () => {
    const m = board();
    m.cpu.p |= 0x01;
    runAt(m, 0xE000, [0x6E, 0x34, 0xFE]);
    expect(m.memory.shadowOn).toBe(true);
    m.cpu.p &= ~0x01;
    runAt(m, 0xE000, [0x6E, 0x34, 0xFE]);
    expect(m.memory.shadowOn).toBe(false);
    m.destroy();
  });
});

describe('B+ shadow RAM', () => {
  const MAIN = 0x11;
  const SHADOW = 0x22;
  /** Shadow mode, with a different byte in each RAM at every address in use. */
  function shadowed(which: Board = '64'): BbcMachine {
    const m = board(which);
    for (const a of [0x2FFF, 0x3000, 0x7FFF]) { m.memory.ram[a] = MAIN; m.memory.aux[a] = SHADOW; }
    poke(m, 0xFE34, 0x80);
    return m;
  }

  it('is seen at &3000-&7FFF by code in &C000-&DFFF', () => {
    const m = shadowed();
    for (const pc of [0xC000, 0xDFFD]) {
      expect([0x2FFF, 0x3000, 0x7FFF].map(a => loadFrom(m, pc, a)), pc.toString(16)).toEqual([MAIN, SHADOW, SHADOW]);
    }
    storeFrom(m, 0xC000, 0x3000, 0x99);
    expect([m.memory.ram[0x3000], m.memory.aux[0x3000]]).toEqual([MAIN, 0x99]);
    storeFrom(m, 0xC000, 0x2FFF, 0x99);
    expect(m.memory.ram[0x2FFF]).toBe(0x99);
    m.destroy();
  });

  it('is not seen by any other code, in the OS, in RAM or in a ROM', () => {
    const m = shadowed();
    for (const pc of [0x0900, 0x8000, 0xA000, 0xBF00, 0xE000, 0xFF00]) {
      expect(loadFrom(m, pc, 0x3000), pc.toString(16)).toBe(MAIN);
    }
    storeFrom(m, 0xE000, 0x7FFF, 0x99);
    expect([m.memory.ram[0x7FFF], m.memory.aux[0x7FFF]]).toEqual([0x99, SHADOW]);
    m.destroy();
  });

  it('is seen by code in the top 4K of the paged RAM only', () => {
    const m = shadowed();
    poke(m, 0xFE30, 0x84);
    expect(loadFrom(m, 0x9FFD, 0x3000)).toBe(MAIN);
    expect(loadFrom(m, 0xA000, 0x3000)).toBe(SHADOW);
    expect(loadFrom(m, 0xAFFD, 0x3000)).toBe(SHADOW);
    m.destroy();
  });

  it('is not seen from the same addresses of the 128K\'s sideways RAM', () => {
    const m = shadowed('128');
    poke(m, 0xFE30, 0x0C);
    expect(loadFrom(m, 0xA000, 0x3000)).toBe(MAIN);
    m.destroy();
  });

  it('is out of reach of all code in normal mode', () => {
    const m = shadowed();
    poke(m, 0xFE34, 0x00);
    expect(loadFrom(m, 0xC000, 0x3000)).toBe(MAIN);
    poke(m, 0xFE30, 0x80);
    expect(loadFrom(m, 0xA000, 0x3000)).toBe(MAIN);
    m.destroy();
  });

  it('is what the screen shows in shadow mode, and the main RAM otherwise', () => {
    // Mode 7 text: teletext bytes from &7C00 (CRTC start &2800, the MOS's).
    const m = board();
    m.memory.ram.set([...'MAIN'].map(c => c.charCodeAt(0)), 0x7C00);
    m.memory.aux.set([...'SHADOW'].map(c => c.charCodeAt(0)), 0x7C00);
    poke(m, 0xFE20, 0x4B);
    [[1, 40], [6, 25], [9, 18], [12, 0x28], [13, 0]].forEach(([r, v]) => { poke(m, 0xFE00, r); poke(m, 0xFE01, v); });
    const picture = (): string => { m.video.render(m); return Array.from(m.video.pixels).join(); };
    expect(m.ocrScreenForMcp()).toContain('MAIN');
    const main = picture();
    poke(m, 0xFE34, 0x80);
    expect(m.ocrScreenForMcp()).toContain('SHADOW');
    expect(picture()).not.toBe(main);
    m.destroy();
  });
});

describe('B+ ROM numbers', () => {
  const rom = (fill: number): Uint8Array => new Uint8Array(0x4000).fill(fill);
  const seen = (m: BbcMachine): number[] => Array.from({ length: 16 }, (_, n) => { poke(m, 0xFE30, n); return peek(m, 0x8000); });

  it('answers to BASIC at 14 and 15, and to a 16K ROM at both numbers of its socket', () => {
    const m = build('64');
    const system = new Uint8Array(0x8000);
    system.fill(0xBA, 0x4000);
    m.loadROM(system);
    m.loadSidewaysRom(m.discSocket, rom(0xDF));
    m.loadSidewaysRom(4, rom(0x44));
    expect(seen(m)).toEqual([0, 0, 0, 0, 0x44, 0x44, 0, 0, 0, 0, 0xDF, 0xDF, 0, 0, 0xBA, 0xBA]);
    m.destroy();
  });

  it('keeps the two halves of a 32K chip apart, in whichever order they are loaded', () => {
    const m = board();
    m.loadSidewaysRom(6, rom(0x66));
    m.loadSidewaysRom(7, rom(0x77));
    m.loadSidewaysRom(9, rom(0x99));
    m.loadSidewaysRom(8, rom(0x88));
    expect(seen(m).slice(6, 10)).toEqual([0x66, 0x77, 0x88, 0x99]);
    m.destroy();
  });

  it('does not repeat a ROM at the other number of the pair on the Model B', () => {
    const m = board('bbc-b');
    m.loadSidewaysRom(14, rom(0x44));
    expect(seen(m).slice(14)).toEqual([0x44, 0]);
    m.destroy();
  });

  it('has writeable RAM at 0, 1, 12 and 13 on the 128K, each its own, and none on the 64K', () => {
    for (const [size, banks] of [['64', []], ['128', [0, 1, 12, 13]]] as const) {
      const m = board(size);
      for (let n = 0; n < 16; n++) { poke(m, 0xFE30, n); poke(m, 0x8000, 0x80 | n); poke(m, 0xBFFF, 0x40 | n); }
      const written = seen(m).flatMap((v, n) => (v === (0x80 | n) ? [n] : []));
      expect(written, size).toEqual([...banks]);
      m.destroy();
    }
  });

  it('lists only the ROM numbers there are in the ROM pane', () => {
    const listed = (which: Board): number[] => {
      const m = board(which);
      const slots = m.services.roms.sidewaysSlots.map(s => s.index).sort((a, b) => a - b);
      m.destroy();
      return slots;
    };
    expect(listed('64')).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 15]);
    expect(listed('128')).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15]);
    expect(listed('bbc-b')).toEqual([12, 13, 14, 15]);
  });
});

describe('B+ disc window', () => {
  it('decodes A0-A2 over all of &FE80-&FE9F, with the control latch in the low half of each eight', () => {
    const m = board();
    for (const addr of [0xFE80, 0xFE83, 0xFE88, 0xFE9B]) {
      poke(m, addr, 0x29);
      expect(m.fdc1770.control, addr.toString(16)).toBe(0x29);
      poke(m, 0xFE80, 0x20);
    }
    poke(m, 0xFE9D, 0x17);                          // the track register, &FE85
    expect(peek(m, 0xFE85)).toBe(0x17);
    m.destroy();
  });
});

describe('the 1 MHz devices', () => {
  // LDA abs is 4 cycles; from cycle 0 its read begins on an odd cycle, so a
  // 1 MHz device holds it for 2 more (see bbc-accuracy.test.ts).
  it.each([['Model B', 'bbc-b'], ['B+', '64']] as const)('on the %s are the 1 MHz bus, CRTC, ACIA, serial processor, VIAs and ADC', (_name, which) => {
    const cycles = (addr: number): number => {
      const m = board(which);
      loadFrom(m, 0xC000, addr);
      const t = m.cpu.tStates;
      m.destroy();
      return t;
    };
    for (const slow of [0xFC00, 0xFDFF, 0xFE00, 0xFE08, 0xFE10, 0xFE40, 0xFE7F, 0xFEC0, 0xFEDF]) {
      expect(cycles(slow), slow.toString(16)).toBe(6);
    }
    for (const fast of [0xFE20, 0xFE30, 0xFE3F, 0xFE80, 0xFEBF, 0xFEE0, 0xFEFF]) {
      expect(cycles(fast), fast.toString(16)).toBe(4);
    }
  });
});

describe('B+ snapshots and RAM export', () => {
  it('carry the second 32K and both latches', () => {
    const a = board();
    a.memory.aux[0x0000] = 0x12; a.memory.aux[0x7FFF] = 0x34;
    poke(a, 0xFE30, 0x86); poke(a, 0xFE34, 0x80);
    const w = new StateWriter();
    a.saveState(w, false);
    const b = board();
    b.loadState(new StateReader(w.finish()));
    expect([b.memory.romsel, b.memory.pagedRamOn, b.memory.shadowOn]).toEqual([6, true, true]);
    expect([peek(b, 0x8000), loadFrom(b, 0xC000, 0x7FFF)]).toEqual([0x12, 0x34]);
    expect(b.memory.screen).toBe(b.memory.aux);
    a.destroy();
    b.destroy();
  });

  it('are refused by a B+ with the other amount of RAM, with nothing changed', () => {
    const a = board('128');
    a.memory.ram[0x2000] = 0x12;
    const w = new StateWriter();
    a.saveState(w, false);
    const b = board('64');
    expect(() => b.loadState(new StateReader(w.finish()))).toThrow(/saved on a B\+ with 128K and this one has 64K/);
    expect(b.memory.ram[0x2000]).toBe(0);
    a.destroy();
    b.destroy();
  });

  it('exports all the RAM of each machine', () => {
    for (const [which, kb, name] of [
      ['bbc-b', 32, 'bbc-b-ram-32k.bin'], ['64', 64, 'bbc-b-plus-ram-64k.bin'],
      ['128', 128, 'bbc-b-plus-ram-128k.bin'],
    ] as const) {
      const m = board(which);
      const out = m.ramExportBytes();
      expect([out.data.length, out.filename]).toEqual([kb * 1024, name]);
      m.destroy();
    }
  });
});

const CACHE = resolve(import.meta.dirname, '../mcp/.cache/bbc');
const ROMS = ['os20.rom', 'basic2.rom', 'dfs-2.26.rom'];

describe.skipIf(!ROMS.every(f => existsSync(resolve(CACHE, f))))('through the real OS 2.00', { timeout: 30_000 }, () => {
  const file = (name: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, name)));
  function boot(which: Board): BbcMachine {
    const m = build(which);
    const system = new Uint8Array(0x8000);
    system.set(file('os20.rom'));
    system.set(file('basic2.rom'), 0x4000);
    m.loadROM(system);
    m.loadSidewaysRom(m.discSocket, file('dfs-2.26.rom'));
    m.reset();
    for (let i = 0; i < 150; i++) m.tick();
    return m;
  }
  function type(m: BbcMachine, text: string): void {
    for (const ch of text) {
      const enter = { code: 'Enter', key: 'Enter', shift: false, ctrl: false, alt: false };
      if (ch === '\n') m.services.input.keyDown(enter); else m.services.input.charDown(ch);
      for (let i = 0; i < 3; i++) m.tick();
      if (ch === '\n') m.services.input.keyUp(enter); else m.services.input.charUp(ch);
      for (let i = 0; i < 3; i++) m.tick();
    }
    for (let i = 0; i < 30; i++) m.tick();
  }

  it('names its memory: 64K, or 128K when the DFS finds the sideways RAM', () => {
    for (const [size, banner] of [['64', 'Acorn OS 64K'], ['128', 'Acorn OS 128K']] as const) {
      const m = boot(size);
      expect(m.ocrScreenForMcp()).toContain(banner);
      expect(m.ocrScreenForMcp()).toContain('Acorn 1770 DFS');
      m.destroy();
    }
  });

  it('frees &3000-&7FFF for BASIC in MODE 128: a program there and the screen do not touch', () => {
    const m = boot('64');
    type(m, 'MODE128\n');
    type(m, 'FORI%=&3000TO&7FFCSTEP4:!I%=&5A5A5A5A:NEXT\n');
    for (let i = 0; i < 400; i++) m.tick();
    type(m, 'PRINT~HIMEM,~?&3000,~?&7FFF\n');
    expect(m.memory.shadowOn).toBe(true);
    expect(m.ocrScreenForMcp()).toMatch(/8000 +5A +5A/);
    expect(m.memory.ram.subarray(0x3000).every(b => b === 0x5A)).toBe(true);
    m.destroy();
  });
});
