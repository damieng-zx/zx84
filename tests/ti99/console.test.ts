/**
 * The TI-99/4A console: address decoding, wait states, interrupts, frame rate
 * and sound, driven by small programs put in place of the console ROM; and,
 * where the firmware is at hand (mcp/.cache/ti99 or ZX84_ROM_DIR), a boot.
 *
 * Instruction times are from the TMS 9900 data manual's tables. The wait
 * states on top are the console's own: 4 clocks for each access that is not to
 * the console ROM or the scratch pad.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { ti99Entry } from '@/machines/ti99/descriptor.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';
import type { MachineHost } from '@/machines/machine.ts';

const createTi99 = await ti99Entry.load();

const WP = 0x83E0;
const INT_WP = 0x83C0;
const START = 0x0100;
const HANDLER = 0x0200;

const LI = (r: number, value: number): number[] => [0x0200 | r, value];
const LIMI = (level: number): number[] => [0x0300, level];
const CLR = (r: number): number[] => [0x04C0 | r];
const INC = (r: number): number[] => [0x0580 | r];
const MOVB_TO = (r: number, addr: number): number[] => [0xD800 | r, addr];
const MOVB_FROM = (addr: number, r: number): number[] => [0xD020 | (r << 6), addr];
const SBO = (bit: number): number[] => [0x1D00 | bit];
const HERE = [0x10FF];
const RTWP = [0x0380];

function boot(program: number[], handler: number[] = RTWP, ntsc = false): Ti99Machine {
  const image = new Uint8Array(0x8000);
  const put = (addr: number, words: number[]): void => words.forEach((w, i) => { image[addr + i * 2] = w >> 8; image[addr + i * 2 + 1] = w; });
  put(0, [WP, START, INT_WP, HANDLER]);
  put(START, program);
  put(HANDLER, handler);
  image.set([0x11, 0x22, 0x33], 0x2000);
  const m = createTi99('ti99-4a', null, ntsc ? 'us' : 'uk');
  m.loadROM(image);
  m.reset();
  return m;
}
const reg = (m: Ti99Machine, r: number, wp = WP): number => m.memory.readPadWord(wp + r * 2);
/** Clocks one instruction of `program` takes. */
function clocks(program: number[]): number {
  const m = boot(program);
  const start = m.cpu.tStates;
  m.stepInstruction();
  return m.cpu.tStates - start;
}

describe('the bus', () => {
  // MOVB to or from a symbolic address: 14 clocks and 8 for the address.
  it.each([
    ['the scratch pad has no wait states', MOVB_TO(1, 0x8300), 22],
    ['a write to the video chip reads first, so it waits twice', MOVB_TO(1, 0x8C00), 22 + 8],
    ['the sound chip holds the CPU for 32 of its own clocks', MOVB_TO(1, 0x8400), 22 + 8 + 27],
    ['a read of the video chip waits once', MOVB_FROM(0x8800, 1), 22 + 4],
    ['so does one where nothing is fitted', MOVB_FROM(0xA000, 1), 22 + 4],
  ])('%s', (_what, program, expected) => { expect(clocks(program)).toBe(expected); });

  it('has the 256 bytes of RAM four times over', () => {
    const m = boot([...LI(1, 0xAB00), ...MOVB_TO(1, 0x8012)]);
    m.stepInstruction();
    m.stepInstruction();
    expect([0x8012, 0x8112, 0x8212, 0x8312].map(a => m.memory.peekByte(a))).toEqual([0xAB, 0xAB, 0xAB, 0xAB]);
    expect(m.memory.snapshot()[0x8212]).toBe(0xAB);
  });

  it('reads GROM a byte at a time through one address', () => {
    const m = boot([
      ...CLR(1), ...MOVB_TO(1, 0x9C02), ...MOVB_TO(1, 0x9C02),
      ...MOVB_FROM(0x9800, 2), ...MOVB_FROM(0x9800, 3),
    ]);
    for (let i = 0; i < 5; i++) m.stepInstruction();
    expect([reg(m, 2) >> 8, reg(m, 3) >> 8]).toEqual([0x11, 0x22]);
  });

  it('looks without touching: the debugger moves no address on and clears no flag', () => {
    const m = boot(HERE);
    m.memory.grom.writeAddressByte(0);
    m.memory.grom.writeAddressByte(0);
    m.vdp.writeControl(0xE0);
    m.vdp.writeControl(0x81);
    m.vdp.raiseFrameInterrupt();
    for (const addr of [0x8800, 0x8802, 0x9800, 0x9802]) m.memory.peekByte(addr);
    m.memory.snapshot();
    m.chips().forEach(c => c.dump());
    expect(m.vdp.interruptPending()).toBe(true);
    expect(m.memory.grom.readData()).toBe(0x11);
  });

  it('a watchpoint on an odd address sees the word access that covers it', () => {
    const m = boot([...LI(1, 0x1234), 0xC801, 0x8374, ...HERE]);   // MOV R1,@>8374
    m.memWatchpoints.push({ start: 0x8375, end: 0x8375, mode: 'write' });
    m.runUntil(1);
    expect(m.memWatchHit).toEqual({ addr: 0x8375, value: 0x34, dir: 'write' });
  });
});

describe('interrupts', () => {
  const COUNT = [...INC(0), ...MOVB_FROM(0x8802, 1), ...RTWP];
  /** Let level 1 in, unmask INT2 and wait. */
  const WAIT = [...CLR(12), ...SBO(2), ...LIMI(1), ...HERE];
  const frameInterruptOn = (m: Ti99Machine): void => { m.vdp.writeControl(0xE0); m.vdp.writeControl(0x81); };

  it('come once a frame from the video chip, at level 1, as line 191 ends', () => {
    const m = boot(WAIT, COUNT);
    frameInterruptOn(m);
    const at: number[] = [];
    const { onInterrupt } = m.cpu;
    m.cpu.onInterrupt = (level) => { expect(level).toBe(1); at.push(m.beam().t); onInterrupt?.(level); };
    m.runUntil(10);
    expect(reg(m, 0, INT_WP)).toBe(10);
    // 192 lines of 191.09 clocks, then at most the jump in hand and the 22-clock entry.
    for (const t of at) {
      expect(t).toBeGreaterThanOrEqual(192 * 191.086);
      expect(t).toBeLessThan(192 * 191.086 + 10 + 10 + 22);
    }
  });

  it('do not come through a mask left at 0', () => {
    const m = boot([...LIMI(1), ...HERE], COUNT);
    frameInterruptOn(m);
    m.runUntil(3);
    expect(reg(m, 0, INT_WP)).toBe(0);
  });

  it('come from the TMS9901\'s timer at level 1 too', () => {
    const m = boot([...LIMI(1), ...HERE], [...INC(0), ...SBO(3), ...RTWP]);
    for (const [bit, value] of [[0, 1], [10, 1], [0, 0], [3, 1]]) m.psi.write(bit, value);   // 512 counts
    const start = m.cpu.tStates;
    while (m.cpu.tStates - start < 512 * 64 * 5 + 1000) m.stepInstruction();
    expect(reg(m, 0, INT_WP)).toBe(5);
  });
});

describe('the frame', () => {
  it.each([[true, 59.92], [false, 50.16]])('NTSC %s runs at %f Hz', (ntsc, hz) => {
    const m = boot(HERE, RTWP, ntsc);
    expect(m.refreshHz).toBeCloseTo(hz, 2);
    const start = m.cpu.tStates;
    m.runUntil(100);
    expect(100 / ((m.cpu.tStates - start) / 3e6)).toBeCloseTo(hz, 1);
    expect(m.descriptor.locale).toBe(ntsc ? 'us' : 'uk');
  });

  it('draws the backdrop colour in the border and the picture\'s lines', () => {
    const m = boot(HERE);
    m.vdp.writeControl(0x04);
    m.vdp.writeControl(0x87);
    m.runUntil(2);
    const words = new Uint32Array(m.pixels.buffer);
    expect(new Set(words)).toEqual(new Set([m.vdp.palette[4]]));
  });
});

it('plays a tone of 111,860.8 Hz over its period: 254 is A at 440', () => {
  // The TI-99/4A Editor/Assembler manual's formula, sent as two bytes: >8E >0F.
  const m = boot([
    ...LI(1, 0x8E0F), ...MOVB_TO(1, 0x8400), 0x06C1, ...MOVB_TO(1, 0x8400),   // SWPB R1
    ...LI(1, 0x9000), ...MOVB_TO(1, 0x8400), ...HERE,
  ]);
  const heard: number[] = [];
  // As starting the machine does, once it knows the host's rate.
  m.mixer.init(48_000);
  m.psg.setSampleRate(48_000);
  m.audio.pushSample = (l) => { heard.push(l); };
  m.runUntil(5);
  heard.length = 0;
  const start = m.cpu.tStates;
  m.runUntil(50);
  const seconds = (m.cpu.tStates - start) / 3e6;
  let cycles = 0;
  for (let i = 1; i < heard.length; i++) if (heard[i - 1] < 0 && heard[i] >= 0) cycles++;
  expect(Math.abs(cycles / seconds - 440.4)).toBeLessThan(1.5);
});

describe('the keyboard', () => {
  it('shows a key on its row only in the column picked by CRU bits 18-20', () => {
    const m = boot(HERE);
    m.services.input.charDown('q');   // column 5, row 6
    const rows = (column: number): number[] => {
      for (let i = 0; i < 3; i++) m.cpu.cruOut(18 + i, (column >> i) & 1);
      return [3, 4, 5, 6, 7, 8, 9, 10].map(bit => m.cpu.cruIn(bit));
    };
    expect(rows(5)).toEqual([1, 1, 1, 1, 1, 1, 0, 1]);
    expect(rows(4)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it('shows ALPHA LOCK on CRU bit 7 while bit 21 is 0', () => {
    const m = boot(HERE);
    m.keyboard.alphaLock = true;
    m.cpu.cruOut(21, 1);
    expect(m.cpu.cruIn(7)).toBe(1);
    m.cpu.cruOut(21, 0);
    expect(m.cpu.cruIn(7)).toBe(0);
  });
});

describe('the firmware sockets', () => {
  function fitted() {
    const m = boot(HERE);
    const persistPage = vi.fn(async (_page: number, _data: Uint8Array, _label: string) => {});
    const rebuild = vi.fn(async () => {});
    m.attachHost({ roms: { persistPage, rebuild, cachedPage: () => null } } as unknown as MachineHost);
    return { roms: m.services.roms, persistPage, rebuild, m };
  }

  it('take a file by its size, whichever it is dropped on', async () => {
    const { roms, persistPage, rebuild } = fitted();
    await roms.setSystemRom(new Uint8Array(0x6000), '994agrom.bin', 0);
    await roms.setSystemRom(new Uint8Array(0x2000), '994arom.bin', 1);
    expect(persistPage.mock.calls.map(([page, data]) => [page, data.length])).toEqual([[1, 0x6000], [0, 0x2000]]);
    expect(rebuild).toHaveBeenCalledTimes(2);
  });

  it('are both filled by the two together', async () => {
    const { roms, persistPage } = fitted();
    const both = new Uint8Array(0x8000);
    both[0] = 1; both[0x2000] = 2;
    await roms.setSystemRom(both, 'ti.bin');
    expect(persistPage.mock.calls.map(([page, data]) => [page, data.length, data[0]])).toEqual([[0, 0x2000, 1], [1, 0x6000, 2]]);
  });

  it('refuse any other size, and say so', async () => {
    const { roms, persistPage, rebuild, m } = fitted();
    const said: string[] = [];
    m.onStatus = (msg) => { said.push(msg); };
    await roms.setSystemRom(new Uint8Array(0x4000), 'odd.bin', 0);
    expect(persistPage).not.toHaveBeenCalled();
    expect(rebuild).not.toHaveBeenCalled();
    expect(said).toHaveLength(1);
  });
});

const ROM_DIR = process.env.ZX84_ROM_DIR ?? resolve(__dirname, '../../mcp/.cache');
const files = ['ti99/libre99-console-rom.bin', 'ti99/libre99-console-grom.bin'].map(f => resolve(ROM_DIR, f));

describe.skipIf(!files.every(f => existsSync(f)))('booted with Libre99', () => {
  function console99(): Ti99Machine {
    const image = new Uint8Array(0x8000);
    image.set(readFileSync(files[0]), 0);
    image.set(readFileSync(files[1]), 0x2000);
    expect(ti99Entry.detectModelForRom(image, 'zx48k')).toBe('ti99-4a');
    const m = createTi99('ti99-4a', null, 'us');
    m.loadROM(image);
    m.reset();
    m.runUntil(150);
    return m;
  }
  function type(m: Ti99Machine, text: string): void {
    for (const ch of text) {
      m.services.input.charDown(ch);
      m.runUntil(5);
      m.services.input.charUp(ch);
      m.runUntil(4);
    }
    m.runUntil(60);
  }

  it('shows its title, then its menu, and runs what is typed', () => {
    const m = console99();
    expect(m.ocrScreenForMcp()).toContain('READY-PRESS ANY KEY TO BEGIN');
    type(m, ' ');
    expect(m.ocrScreenForMcp()).toContain('1 FOR TI PYTHON');
    type(m, '1');
    type(m, 'print("a-b?", 6*7)\n');
    expect(m.ocrScreenForMcp()).toContain('A-B? 42');
  });

  it('gives its keyboard scan the code of every character', () => {
    const m = console99();
    type(m, ' ');
    type(m, '1');
    // KSCAN keeps its mode less 3 at >83C6: 2 is mode 5, the full keyboard.
    m.memory.writeByte(0x83C6, 2);
    const wrong: string[] = [];
    for (let code = 0x20; code < 0x7F; code++) {
      const ch = String.fromCharCode(code);
      m.services.input.charDown(ch);
      m.runUntil(5);
      if (m.memory.peekByte(0x8375) !== code) wrong.push(ch);
      m.services.input.charUp(ch);
      m.runUntil(4);
    }
    expect(wrong).toEqual([]);
  });
});
