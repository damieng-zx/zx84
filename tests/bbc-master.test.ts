/**
 * The BBC Master 128: its two paging latches and the RAM they bring in, the
 * layout of its hardware pages, its clock chip on the System VIA, the
 * configuration its battery keeps, the disc latch and the numeric keypad.
 *
 * Expected results come from Acorn's "Master Series Service Manual" (issue 1)
 * and "Master Series Hardware Specification" (February 1986): the memory map and
 * ROMSEL and ACCCON, the device addresses and speeds, and the lines that work
 * the clock. The chip's registers are from Motorola's MC146818 data sheet, and
 * the keypad's cells from the key numbers in the manual's keyboard matrix. The
 * programs are hand-assembled; the last block runs the real MOS 3.20 when it is
 * cached under mcp/.cache/bbc.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import { bbcDescriptor, bbcEntry } from '@/machines/bbc/descriptor.ts';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { blankAdfs, serializeAdfs } from '@/media/floppy/adfs.ts';
import { blankSsd, serializeSsd } from '@/media/floppy/ssd.ts';

const DEFAULTS = { get: (_key: string, fallback: unknown) => fallback } as unknown as SettingsView;

/** A machine whose ROM holds only a reset vector (to &C000), and in each bank
 *  its own number. */
function board(host?: MachineHost): BbcMachine {
  const rom = new Uint8Array(0x20000);
  for (let n = 9; n < 16; n++) rom.fill(n, (n - 8) * 0x4000, (n - 7) * 0x4000);
  rom[0x3FFC] = 0x00;
  rom[0x3FFD] = 0xC0;
  const m = new BbcMachine('bbc-master', null);
  if (host) m.host = host;
  m.prepare(DEFAULTS);
  m.loadROM(rom);
  m.reset();
  return m;
}

const poke = (m: BbcMachine, addr: number, value: number): void => m.memory.writeByte(addr, value);
const peek = (m: BbcMachine, addr: number): number => m.memory.readByte(addr);

/** Run one instruction placed at `pc`, in RAM or in the OS ROM. */
function runAt(m: BbcMachine, pc: number, code: number[]): void {
  code.forEach((b, i) => {
    if (pc >= 0xC000) m.memory.osRom[(pc + i) & 0x3FFF] = b;
    else if (pc >= 0x8000) m.memory.roms[m.memory.romsel][(pc + i) & 0x3FFF] = b;
    else m.memory.ram[pc + i] = b;
  });
  m.cpu.pc = pc;
  m.stepInstruction();
}

/** What `LDA addr` at `pc` reads. */
function loadFrom(m: BbcMachine, pc: number, addr: number): number {
  runAt(m, pc, [0xAD, addr & 0xFF, addr >> 8]);
  return m.cpu.a;
}

const KEY = (code: string, key = code) => ({ code, key, shift: false, ctrl: false, alt: false });

describe('Master 128 registration', () => {
  it('takes one ROM and has only a second processor to fit', () => {
    expect(bbcEntry.models).toContain('bbc-master');
    expect(bbcEntry.romSources('bbc-master')).toEqual(['bbc/mos320.rom']);
    const { ui } = bbcDescriptor('bbc-master');
    expect(ui.peripherals?.map(p => [p.id, p.needs])).toEqual([['tube', undefined]]);
    expect(ui.requires).toBeUndefined();
  });

  it('keeps its own disc interface whatever another BBC was set to', () => {
    const m = new BbcMachine('bbc-master', null);
    const view = { get: (key: string, fallback: unknown) => (key === 'bbc-disk-system' ? 'none' : fallback) } as unknown as SettingsView;
    expect(m.prepare(view)).toEqual([]);
    expect(m.diskSystem).toBe('1770');
    m.destroy();
  });

  it('fills banks 9 to 15 from its ROM, and has RAM in 4 to 7', () => {
    const m = board();
    for (let n = 0; n < 16; n++) {
      poke(m, 0xFE30, n);
      const rom = peek(m, 0x8000);
      expect(rom, `bank ${n}`).toBe(n >= 9 ? n : 0);
      poke(m, 0x8000, 0x55);
      expect(peek(m, 0x8000), `bank ${n} after a write`).toBe(n >= 4 && n <= 7 ? 0x55 : rom);
    }
    m.destroy();
  });
});

describe('ROMSEL and ACCCON', () => {
  it('can both be read back', () => {
    const m = board();
    poke(m, 0xFE30, 0x8C); poke(m, 0xFE34, 0x0D);
    expect([peek(m, 0xFE30), peek(m, 0xFE34)]).toEqual([0x8C, 0x0D]);
    m.destroy();
  });

  it('bit 7 of ROMSEL puts 4K of RAM over the start of the bank', () => {
    const m = board();
    poke(m, 0xFE30, 0x89);
    poke(m, 0x8000, 0x11); poke(m, 0x8FFF, 0x22); poke(m, 0x9000, 0x33);
    expect([peek(m, 0x8000), peek(m, 0x8FFF), peek(m, 0x9000)]).toEqual([0x11, 0x22, 9]);
    poke(m, 0xFE30, 0x09);
    expect([peek(m, 0x8000), peek(m, 0x8FFF)]).toEqual([9, 9]);
    m.destroy();
  });

  it('Y puts 8K of RAM over &C000-&DFFF, apart from ANDY', () => {
    const m = board();
    m.memory.osRom[0x1FFF] = 0x77; m.memory.osRom[0x2000] = 0x88;
    poke(m, 0xFE30, 0x80); poke(m, 0x8FFF, 0x44);
    poke(m, 0xFE34, 0x08);
    poke(m, 0xC000, 0x11); poke(m, 0xDFFF, 0x22); poke(m, 0xE000, 0x33);
    expect([peek(m, 0xC000), peek(m, 0xDFFF), peek(m, 0xE000), peek(m, 0x8FFF)]).toEqual([0x11, 0x22, 0x88, 0x44]);
    poke(m, 0xFE34, 0x00);
    expect(peek(m, 0xDFFF)).toBe(0x77);
    m.destroy();
  });

  it('E gives the shadow RAM to code in &C000-&DFFF and to no other', () => {
    const m = board();
    m.memory.ram[0x3000] = m.memory.ram[0x7FFF] = 0x11;
    m.memory.aux[0x3000] = m.memory.aux[0x7FFF] = 0x22;
    m.memory.ram[0x2FFF] = 0x33;
    poke(m, 0xFE34, 0x02);
    expect([loadFrom(m, 0xC000, 0x3000), loadFrom(m, 0xDFF0, 0x7FFF)]).toEqual([0x22, 0x22]);
    expect(loadFrom(m, 0xC000, 0x2FFF)).toBe(0x33);
    expect([loadFrom(m, 0x2000, 0x3000), loadFrom(m, 0xE000, 0x3000)]).toEqual([0x11, 0x11]);
    // The B+ counts &A000-&AFFF as driver code while its paged RAM is in.
    poke(m, 0xFE30, 0x84);
    expect(loadFrom(m, 0xA000, 0x3000)).toBe(0x11);
    m.destroy();
  });

  it('X gives it to all code', () => {
    const m = board();
    m.memory.ram[0x3000] = 0x11; m.memory.aux[0x3000] = 0x22;
    poke(m, 0xFE34, 0x04);
    expect([loadFrom(m, 0x2000, 0x3000), loadFrom(m, 0xC000, 0x3000)]).toEqual([0x22, 0x22]);
    poke(m, 0x7FFF, 0x5A);
    expect([m.memory.ram[0x7FFF], m.memory.aux[0x7FFF]]).toEqual([0, 0x5A]);
    m.destroy();
  });

  it('D shows it on the screen, whatever the CPU sees', () => {
    const m = board();
    poke(m, 0xFE34, 0x01);
    expect(m.memory.screen).toBe(m.memory.aux);
    expect(loadFrom(m, 0xC000, 0x3000)).toBe(m.memory.ram[0x3000]);
    poke(m, 0xFE34, 0x06);
    expect(m.memory.screen).toBe(m.memory.ram);
    m.destroy();
  });

  it('bit 7 of ACCCON interrupts the CPU', () => {
    const m = board();
    m.memory.osRom[0x3FFF] = 0xE1;                  // IRQ vector: &E100
    m.memory.osRom[0x3FFE] = 0x00;
    runAt(m, 0x2000, [0x58, 0xEA, 0xEA, 0xEA]);     // CLI: NOP...
    for (let i = 0; i < 2; i++) m.stepInstruction();
    expect(m.cpu.pc).toBeLessThan(0x2010);
    poke(m, 0xFE34, 0x80);
    m.cpu.pc = 0x2001;
    for (let i = 0; i < 3 && m.cpu.pc < 0xE000; i++) m.stepInstruction();
    expect(m.cpu.pc & 0xFF00).toBe(0xE100);
    m.destroy();
  });
});

describe('Master hardware pages', () => {
  it('holds the CPU for the same devices, but its ADC is at &FE18 and nothing is at &FEC0', () => {
    // LDA abs is 4 cycles, and a 1 MHz device adds 2 from cycle 0.
    const cycles = (addr: number): number => {
      const m = board();
      loadFrom(m, 0xC000, addr);
      const t = m.cpu.tStates;
      m.destroy();
      return t;
    };
    for (const slow of [0xFC00, 0xFDFF, 0xFE00, 0xFE08, 0xFE10, 0xFE18, 0xFE40, 0xFE7F]) expect(cycles(slow), slow.toString(16)).toBe(6);
    for (const fast of [0xFE20, 0xFE24, 0xFE28, 0xFE30, 0xFE34, 0xFE80, 0xFEA0, 0xFEC0, 0xFEE0]) expect(cycles(fast), fast.toString(16)).toBe(4);
  });

  it('has the ADC at &FE18, where the Model B has its serial processor again', () => {
    const m = board();
    poke(m, 0xFE18, 0x02);                          // convert channel 2, 8 bits
    expect(peek(m, 0xFE18) & 0x83).toBe(0x82);      // not finished, channel 2
    m.destroy();
  });

  it('works the disc through a latch that can be read, at &FE24', () => {
    const m = board();
    poke(m, 0xFE24, 0x25);                          // drive 0, out of reset, FM
    expect([peek(m, 0xFE24) & 0x37, m.fdc1770.control]).toEqual([0x25, 0x25]);
    poke(m, 0xFE29, 0x17);                          // the 1770's track register
    expect(peek(m, 0xFE29)).toBe(0x17);
    m.destroy();
  });

  it('a 65C12 INC reads a device twice and writes it once', () => {
    const count = (model: 'bbc-master' | 'bbc-b'): [reads: number, writes: number] => {
      const m = new BbcMachine(model, null);
      m.reset();
      const { ioRead, ioWrite } = m.memory;
      let reads = 0;
      let writes = 0;
      m.memory.ioRead = (a) => { reads++; return ioRead(a); };
      m.memory.ioWrite = (a, v) => { writes++; ioWrite(a, v); };
      runAt(m, 0x2000, [0xEE, 0x62, 0xFE]);
      m.destroy();
      return [reads, writes];
    };
    expect(count('bbc-master')).toEqual([2, 1]);
    expect(count('bbc-b')).toEqual([1, 2]);
  });
});

// ── The clock ───────────────────────────────────────────────────────────────

/** Put the chip's address on port A and strobe it in: port B bit 6 enables the
 *  chip, and it takes the address as bit 7 falls. */
function address(m: BbcMachine, reg: number): void {
  poke(m, 0xFE42, 0xCF);
  poke(m, 0xFE40, 0x02);                            // data strobe low
  poke(m, 0xFE40, 0x82);
  poke(m, 0xFE43, 0xFF);
  poke(m, 0xFE4F, reg);
  poke(m, 0xFE40, 0xC2);
  poke(m, 0xFE40, 0x42);
}

function readClock(m: BbcMachine, reg: number): number {
  address(m, reg);
  poke(m, 0xFE40, 0x49);                            // read
  poke(m, 0xFE43, 0x00);
  poke(m, 0xFE40, 0x4A);                            // data strobe high
  const value = peek(m, 0xFE4F);
  poke(m, 0xFE40, 0x42);
  poke(m, 0xFE40, 0x02);
  return value;
}

function writeClock(m: BbcMachine, reg: number, value: number): void {
  address(m, reg);
  poke(m, 0xFE40, 0x41);                            // write
  poke(m, 0xFE43, 0xFF);
  poke(m, 0xFE40, 0x4A);
  poke(m, 0xFE4F, value);
  poke(m, 0xFE40, 0x42);
  poke(m, 0xFE40, 0x02);
}

describe('the clock chip on the System VIA', () => {
  it('reads and writes its RAM through the slow data bus', () => {
    const m = board();
    writeClock(m, 0x3F, 0xA5);
    writeClock(m, 0x3E, 0x5A);
    expect([readClock(m, 0x3F), readClock(m, 0x3E)]).toEqual([0xA5, 0x5A]);
    expect([m.clock!.ram[49], m.clock!.ram[48]]).toEqual([0xA5, 0x5A]);
    m.destroy();
  });

  it('leaves the bus to the keyboard when it is not enabled', () => {
    const m = board();
    writeClock(m, 0x3F, 0xA5);
    m.keyboard.setCell(1, 4, true);                 // A is key number &41
    poke(m, 0xFE40, 0x03);                          // keyboard read by software
    poke(m, 0xFE43, 0x7F);
    poke(m, 0xFE4F, 0x41);
    expect(peek(m, 0xFE4F)).toBe(0xC1);
    poke(m, 0xFE4F, 0x42);
    expect(peek(m, 0xFE4F)).toBe(0x42);
    m.destroy();
  });

  it('starts at the host\'s time and keeps up with it, not with the emulated machine', () => {
    let now = Date.UTC(2026, 11, 31, 23, 59, 58);
    const m = board();
    m.hostTime = () => now;
    m.clock!.setTime({ year: 2026, month: 12, day: 31, weekday: 4, hour: 23, min: 59, sec: 58 });
    m.tick();                                       // the clock takes up the new source
    m.clock!.setTime({ year: 2026, month: 12, day: 31, weekday: 4, hour: 23, min: 59, sec: 58 });
    for (let i = 0; i < 100; i++) m.tick();         // two seconds of emulation in none
    expect(readClock(m, 0x00)).toBe(0x58);          // BCD
    now += 3000;
    m.tick();
    expect([0x04, 0x02, 0x00, 0x07, 0x08, 0x09].map(reg => readClock(m, reg))).toEqual([0, 0, 1, 1, 1, 0x27]);
    m.destroy();
  });

  it('keeps its contents through a reset', () => {
    const m = board();
    writeClock(m, 0x20, 0x77);
    m.reset();
    expect(readClock(m, 0x20)).toBe(0x77);
    m.destroy();
  });
});

describe('the configuration', () => {
  function store(): MachineHost & { saved: Map<string, Uint8Array> } {
    const saved = new Map<string, Uint8Array>();
    return {
      saved,
      persistMedia(kind: string, data: Uint8Array | null) { if (data) saved.set(kind, data); else saved.delete(kind); },
      async restoreMedia(kind: string) { const data = saved.get(kind); return data ? { data, name: '' } : null; },
    } as unknown as MachineHost & { saved: Map<string, Uint8Array> };
  }

  it('comes back in the next session, with the clock wound on by the time between', async () => {
    const host = store();
    const start = Date.UTC(2026, 5, 1, 12, 0, 0);
    const a = board(host);
    a.hostTime = () => start;
    await a.restorePersisted();
    a.tick();
    a.clock!.setTime({ year: 1986, month: 2, day: 28, weekday: 5, hour: 23, min: 0, sec: 0 });
    writeClock(a, 0x20, 0x77);
    a.destroy();

    const b = board(host);
    b.hostTime = () => start + 2 * 3600_000;
    await b.restorePersisted();
    expect(readClock(b, 0x20)).toBe(0x77);
    // 1986 was not a leap year: 1 March, 01:00.
    expect([0x09, 0x08, 0x07, 0x04].map(reg => readClock(b, reg))).toEqual([0x86, 0x03, 0x01, 0x01]);
    b.destroy();
  });

  it('is kept as soon as it has changed, not only at the end', async () => {
    const host = store();
    const m = board(host);
    await m.restorePersisted();
    for (let i = 0; i < 100; i++) m.tick();
    expect(host.saved.size).toBe(0);
    writeClock(m, 0x20, 0x77);
    for (let i = 0; i < 100; i++) m.tick();
    expect(host.saved.size).toBe(1);
    m.destroy();
  });

  it('is never saved before the stored one has been read', () => {
    const host = store();
    const m = board(host);
    writeClock(m, 0x20, 0x77);
    m.destroy();
    expect(host.saved.size).toBe(0);
  });

  it('can be put back to how it came', () => {
    const m = board();
    const before = m.clock!.ram.slice();
    m.clock!.ram.fill(0xFF);
    m.restoreConfiguration();
    expect(m.clock!.ram).toEqual(before);
    m.destroy();
  });
});

describe('the keypad', () => {
  it('has cells of its own in columns 10 to 12', () => {
    const m = board();
    // Internal key numbers: row in the high nibble, column in the low.
    for (const [code, number] of [
      ['Numpad0', 0x6A], ['Numpad1', 0x6B], ['Numpad2', 0x7C], ['Numpad3', 0x6C], ['Numpad4', 0x7A],
      ['Numpad5', 0x7B], ['Numpad6', 0x1A], ['Numpad7', 0x1B], ['Numpad8', 0x2A], ['Numpad9', 0x2B],
      ['NumpadAdd', 0x3A], ['NumpadSubtract', 0x3B], ['NumpadDivide', 0x4A], ['NumpadMultiply', 0x5B],
      ['NumpadEnter', 0x3C], ['NumpadDecimal', 0x4C],
    ] as const) {
      m.services.input.keyDown(KEY(code, code.slice(-1)));
      const down: number[] = [];
      m.keyboard.columns.forEach((rows, column) => {
        for (let row = 0; row < 8; row++) if ((rows >> row) & 1) down.push(row << 4 | column);
      });
      expect(down, code).toEqual([number]);
      m.services.input.keyUp(KEY(code, code.slice(-1)));
    }
    expect(m.keyboard.anyPressed()).toBe(false);
    m.destroy();
  });

  it('is not on a Model B, where the host\'s types on the main keys', () => {
    const m = new BbcMachine('bbc-b', null);
    m.services.input.keyDown(KEY('Numpad7', '7'));
    expect(m.keyboard.isPressed(4, 2)).toBe(true);  // the 7 of the number row, &24
    m.destroy();
  });
});

describe('Master snapshots and RAM export', () => {
  it('carry both latches and the RAM they bring in, and leave the clock alone', () => {
    const a = board();
    a.memory.aux[0x0000] = 0x12; a.memory.aux[0x7FFF] = 0x34; a.memory.roms[5][0] = 0x56;
    writeClock(a, 0x20, 0x77);
    poke(a, 0xFE30, 0x85); poke(a, 0xFE34, 0x0D);
    const w = new StateWriter();
    a.saveState(w, false);
    const b = board();
    writeClock(b, 0x20, 0x11);
    b.loadState(new StateReader(w.finish()));
    expect([peek(b, 0xFE30), peek(b, 0xFE34)]).toEqual([0x85, 0x0D]);
    expect([peek(b, 0x8000), peek(b, 0x7FFF)]).toEqual([0x12, 0x34]);
    expect(b.memory.roms[5][0]).toBe(0x56);
    expect(b.memory.screen).toBe(b.memory.aux);
    expect(readClock(b, 0x20)).toBe(0x11);
    a.destroy();
    b.destroy();
  });

  it('export all 128K', () => {
    const m = board();
    const { data, filename } = m.ramExportBytes();
    expect([data.length, filename]).toEqual([0x20000, 'bbc-master-ram-128k.bin']);
    m.destroy();
  });
});

const ROM = resolve(import.meta.dirname, '../mcp/.cache/bbc/mos320.rom');

describe.skipIf(!existsSync(ROM))('through the real MOS 3.20', { timeout: 60_000 }, () => {
  function machine(): BbcMachine {
    const m = new BbcMachine('bbc-master', null);
    m.prepare(DEFAULTS);
    m.loadROM(new Uint8Array(readFileSync(ROM)));
    m.reset();
    return m;
  }
  const frames = (m: BbcMachine, n: number): void => { for (let i = 0; i < n; i++) m.tick(); };
  const screen = (m: BbcMachine): string => m.ocrScreenForMcp();
  function type(m: BbcMachine, text: string): void {
    for (const ch of text) {
      if (ch === '\n') m.services.input.keyDown(KEY('Enter')); else m.services.input.charDown(ch);
      frames(m, 3);
      if (ch === '\n') m.services.input.keyUp(KEY('Enter')); else m.services.input.charUp(ch);
      frames(m, 3);
    }
    frames(m, 30);
  }

  it('starts in BASIC with the DFS, and tells the host\'s time', () => {
    const m = machine();
    m.hostTime = () => 0;                           // the host's clock stands still
    frames(m, 1);
    m.clock!.setTime({ year: 1986, month: 2, day: 14, weekday: 5, hour: 9, min: 30, sec: 0 });
    frames(m, 150);
    expect(screen(m)).toMatch(/Acorn MOS\s+Acorn 1770 DFS\s+BASIC\s+>/);
    type(m, 'PRINT TIME$\n');
    expect(screen(m)).toMatch(/Fri,14 Feb 1986\.09:30:00/);
    m.destroy();
  });

  it('keeps what *CONFIGURE sets over a reset', () => {
    const m = machine();
    frames(m, 150);
    type(m, '*CONFIGURE MODE 128\n');
    m.reset();
    frames(m, 150);
    type(m, 'PRINT~HIMEM\n');
    expect(screen(m)).toMatch(/\b8000\b/);
    expect(m.memory.screen).toBe(m.memory.aux);
    m.destroy();
  });

  it('starts the filing system that the disc in drive 0 needs', async () => {
    const dfs = machine();
    await dfs.services.media.mount(serializeSsd(blankSsd(80, false), false), 'blank.ssd');
    frames(dfs, 200);
    expect(screen(dfs)).toContain('Acorn 1770 DFS');
    dfs.destroy();
    const adfs = machine();
    await adfs.services.media.mount(serializeAdfs(blankAdfs(80, true)), 'blank.adl');
    frames(adfs, 200);
    expect(screen(adfs)).toContain('Acorn ADFS');
    adfs.destroy();
  });

  it('saves to an ADFS disc and loads it back', async () => {
    const m = machine();
    await m.services.media.mount(serializeAdfs(blankAdfs(80, true)), 'blank.adl');
    frames(m, 200);
    type(m, '10PRINT 6*7\nSAVE "ANSWER"\n');
    frames(m, 300);
    type(m, 'NEW\n');
    type(m, 'CHAIN "ANSWER"\n');
    frames(m, 300);
    expect(screen(m)).toMatch(/^\s+42$/m);
    m.destroy();
  });
});
