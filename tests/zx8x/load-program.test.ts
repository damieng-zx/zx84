/**
 * Mounting a program image starts it as the ROM's own LOAD would have
 * (Zx8xMachine.loadProgram), with the real ROMs.
 *
 * The images are made by the ROM: a program typed in and SAVEd. What to expect
 * comes from the ROM too: a second machine LOADs the same image from tape
 * pulses, in real time with the traps off, and is stopped where LOAD ends. After
 * that the tests go by the manuals' report codes: 0 finished, 2 no such
 * variable, 7 RETURN without GOSUB, 9 STOP, as report/line.
 *
 * Needs zx81-v2.rom, zx81-v1.rom and zx80.rom in ZX8X_ROM_DIR or mcp/.cache;
 * each part is skipped when its ROM is absent.
 */

import { describe, expect, it } from 'vitest';
import type { Zx8xMachine } from '@/machines/zx8x/zx8x-machine.ts';
import type { Zx8xModel } from '@/machines/zx8x/models.ts';
import {
  boot, enterPrint42, haveRom, powerOn, press, QUOTE, ram, readRom, runUntil, screen, settle, word, type Key,
} from './rom-harness.ts';

const FAST: Key = ['ShiftLeft', 'KeyF'];
const STOP: Key = ['ShiftLeft', 'KeyA'];
const SLOW_TEST = 60_000;

interface Config { name: string; model: Zx8xModel; rom: string; pack: boolean; ramTop: number }
/** Every model with each ROM and RAM size it takes. RAMTOP is $4000 plus the RAM. */
const CONFIGS: Config[] = [
  { name: 'ZX81 1K', model: 'zx81', rom: 'zx81-v2.rom', pack: false, ramTop: 0x4400 },
  { name: 'ZX81 16K', model: 'zx81', rom: 'zx81-v2.rom', pack: true, ramTop: 0x8000 },
  { name: 'ZX81 1K, first edition ROM', model: 'zx81', rom: 'zx81-v1.rom', pack: false, ramTop: 0x4400 },
  { name: 'ZX81 16K, first edition ROM', model: 'zx81', rom: 'zx81-v1.rom', pack: true, ramTop: 0x8000 },
  { name: 'TS1000 2K', model: 'ts1000', rom: 'zx81-v2.rom', pack: false, ramTop: 0x4800 },
  { name: 'TS1000 16K', model: 'ts1000', rom: 'zx81-v2.rom', pack: true, ramTop: 0x8000 },
  { name: 'TS1500', model: 'ts1500', rom: 'zx81-v2.rom', pack: false, ramTop: 0x8000 },
  { name: 'ZX80 1K', model: 'zx80', rom: 'zx80.rom', pack: false, ramTop: 0x4400 },
  { name: 'ZX80 16K', model: 'zx80', rom: 'zx80.rom', pack: true, ramTop: 0x8000 },
];

const base = (model: Zx8xModel): number => (model === 'zx80' ? 0x4000 : 0x4009);
const digits = (n: number): Key[] => [...String(n)].map(d => `Digit${d}`);

/** Type keys, waiting for the ROM to be back at its prompt after each. */
function enter(m: Zx8xMachine, keys: Key[]): void {
  for (const k of keys) { press(m, k); settle(m); }
}

/** The bottom line of the screen: the report. */
const report = (m: Zx8xMachine): string => screen(m).trimEnd().split('\n').pop()!.trim();

/** What SAVE wrote of a program typed into a 1K machine. */
function saved(model: 'zx81' | 'zx80', program: (m: Zx8xMachine) => void): Uint8Array {
  const m = boot({}, model);
  program(m);
  if (!m.lastSave) enter(m, model === 'zx80' ? ['KeyE', 'Enter'] : ['KeyS', QUOTE, 'KeyA', QUOTE, 'Enter']);
  return m.lastSave!.data;
}

/** A program of one SAVE line, which LOAD carries on after, and the lines given. */
function selfStarting(lines: Key[][], fast = false): Uint8Array {
  return saved('zx81', m => {
    if (fast) enter(m, [FAST, 'Enter']);
    enter(m, [...digits(10), 'KeyS', QUOTE, 'KeyA', QUOTE, 'Enter']);
    lines.forEach((keys, i) => enter(m, [...digits(20 + i * 10), ...keys, 'Enter']));
    enter(m, ['KeyR', 'Enter']);
  });
}

function mounted(c: Config, data: Uint8Array, rom?: Uint8Array): Zx8xMachine {
  const m = powerOn({ 'zx8x-16k-ram': c.pack }, c.model, rom ?? readRom(c.rom));
  m.loadProgram(data, base(c.model));
  return m;
}

/** The ROM's LOAD, typed and read from pulses, stopped at `stopPc`. */
async function loadedFromTape(c: Config, data: Uint8Array, stopPc: number): Promise<Zx8xMachine> {
  const m = boot({ 'zx8x-16k-ram': c.pack, 'tape-instant-rom': false }, c.model, readRom(c.rom));
  enter(m, c.model === 'zx80' ? ['KeyW'] : ['KeyJ', QUOTE, QUOTE]);
  press(m, 'Enter');
  runUntil(m, () => m.awaitingTapeLoad, 300);
  m.breakpoints.add(stopPc);
  await m.services.media.mount(data, c.model === 'zx80' ? 'a.o' : 'a.p');
  runUntil(m, () => m.breakpointHit === stopPc, 6000);
  expect(m.breakpointHit).toBe(stopPc);
  return m;
}

const registers = (m: Zx8xMachine) => {
  const { pc, sp, i, im, iy, iff1, iff2, halted } = m.cpu;
  return { pc, sp, i, im, iy, iff1, iff2, halted, nmi: m.videoState.nmiOn };
};

for (const c of CONFIGS) {
  const zx80 = c.model === 'zx80';
  describe.skipIf(!haveRom(c.rom))(`${c.name}: a mounted program (real ROM; skipped without ${c.rom})`, () => {
    it('stands where LOAD leaves it', async () => {
      const data = saved(zx80 ? 'zx80' : 'zx81', m => (zx80 ? enter(m, [...digits(10), 'KeyO', ...digits(42), 'Enter']) : enterPrint42(m)));
      const real = await loadedFromTape(c, data, zx80 ? 0x0283 : 0x0207);
      const m = mounted(c, data);
      expect(registers(m)).toEqual(registers(real));
      // The system variables below a ZX81 image, and the image itself.
      const end = base(c.model) + data.length;
      expect(ram(m, 0x4000, end)).toEqual(ram(real, 0x4000, end));
      // The stack. The ZX80 pushes AF as its end marker and only A is read, so
      // the flags beside it are left out.
      const from = zx80 ? c.ramTop - 1 : real.cpu.sp;
      expect(ram(m, from, c.ramTop)).toEqual(ram(real, from, c.ramTop));
    }, SLOW_TEST);

    it('RUNs, takes a new line, reports an empty GOSUB stack, and NEW clears it', () => {
      const data = saved(zx80 ? 'zx80' : 'zx81', m => (zx80 ? enter(m, [...digits(10), 'KeyO', ...digits(42), 'Enter']) : enterPrint42(m)));
      const m = mounted(c, data);
      settle(m);
      // The ZX80 leaves a report up until a key is pressed, and swallows the key.
      const dismiss = (): void => { if (zx80) enter(m, ['Enter']); };
      enter(m, ['KeyR', 'Enter']);
      expect(screen(m)).toMatch(/^42\n/);
      expect(report(m)).toBe('0/10');
      // RUN clears the screen: with RAMTOP at 3.25K or more ($0A37-$0A3C) to 24
      // full lines of 32 and a NEWLINE, after one NEWLINE.
      if (!zx80 && c.ramTop === 0x8000) expect(word(m, 0x4010) - word(m, 0x400c)).toBe(1 + 24 * 33);
      dismiss();
      enter(m, [...digits(20), zx80 ? 'KeyO' : 'KeyP', ...digits(7), 'Enter']);
      enter(m, ['KeyR', 'Enter']);
      expect(screen(m)).toMatch(/^42\n7\n/);
      expect(report(m)).toBe('0/20');
      // RETURN finds the end of its stack by the marker at the top of RAM.
      dismiss();
      enter(m, [zx80 ? 'KeyB' : 'KeyY', 'Enter']);
      expect(report(m)).toMatch(/^7\//);
      dismiss();
      press(m, zx80 ? 'KeyQ' : 'KeyA');
      press(m, 'Enter');
      for (let f = 0; f < 600; f++) m.tick();
      // An empty program: VARS ($4008) or D_FILE ($400C) back at its start.
      expect(zx80 ? word(m, 0x4008) : word(m, 0x400c)).toBe(zx80 ? 0x4028 : 0x407d);
      expect(report(m)).toBe('K');
      if (!zx80) expect(word(m, 0x4004)).toBe(c.ramTop);
    }, SLOW_TEST);
  });
}

describe.skipIf(!haveRom('zx81-v2.rom'))('ZX81: a mounted program that starts itself (real ROM; skipped without zx81-v2.rom)', () => {
  const c = CONFIGS[0];
  const PRINT7: Key[] = ['KeyP', 'Digit7'];

  it('carries on after its SAVE line in SLOW', () => {
    const m = mounted(c, selfStarting([PRINT7]));
    settle(m);
    expect(screen(m)).toMatch(/^7\n/);
    expect(report(m)).toBe('0/20');
    // CDFLAG: SLOW asked for (bit 6, in the image) and running (bit 7, which the
    // ROM sets once it has counted an NMI: $0211-$021E).
    expect(m.memory.readByte(0x403b) & 0xc0).toBe(0xc0);
  }, SLOW_TEST);

  it('stays in FAST when it was SAVEd in FAST', () => {
    const m = mounted(c, selfStarting([PRINT7], true));
    settle(m);
    expect(screen(m)).toMatch(/^7\n/);
    expect(report(m)).toBe('0/20');
    expect(m.memory.readByte(0x403b) & 0xc0).toBe(0);
  }, SLOW_TEST);

  it('GOSUBs, RETURNs and STOPs, then comes back to a prompt that works', () => {
    // 20 GOSUB 40 / 30 STOP / 40 PRINT 7 / 50 RETURN
    const m = mounted(c, selfStarting([['KeyH', ...digits(40)], [STOP], PRINT7, ['KeyY']]));
    settle(m);
    expect(screen(m)).toMatch(/^7\n/);
    expect(report(m)).toBe('9/30');
    enter(m, [...PRINT7, 'Enter']);
    expect(report(m)).toBe('0/0');
  }, SLOW_TEST);

  it('stops with the error report from inside a subroutine', () => {
    // 20 GOSUB 30 / 30 PRINT X
    const m = mounted(c, selfStarting([['KeyH', ...digits(30)], ['KeyP', 'KeyX']]));
    settle(m);
    expect(report(m)).toBe('2/30');
    enter(m, [...PRINT7, 'Enter']);
    expect(screen(m)).toMatch(/^7\n/);
    expect(report(m)).toBe('0/0');
  }, SLOW_TEST);

  it('starts on a replaced ROM that the tape traps leave alone', () => {
    const rom = readRom(c.rom);
    rom[0x0365] = 0x7d; rom[0x0364] = 0x7a;   // LOAD's IN-NAME no longer reads as stock
    const m = mounted(c, selfStarting([PRINT7]), rom);
    settle(m);
    expect(screen(m)).toMatch(/^7\n/);
    expect(report(m)).toBe('0/20');
  }, SLOW_TEST);

  it('lets an image that fills 1K replace the stack, as the tape does', async () => {
    const data = new Uint8Array(0x3f7);                    // $4009-$43FF
    const poke = (a: number, ...bytes: number[]): void => data.set(bytes, a - 0x4009);
    poke(0x4014, 0x00, 0x44);                              // E_LINE: the end of the image
    poke(0x4300, 0x18, 0xfe);                              // JR $
    poke(0x43fc, 0x00, 0x43);                              // over LOAD's return address
    const real = await loadedFromTape(c, data, 0x4300);
    const m = mounted(c, data);
    for (let f = 0; f < 3; f++) m.tick();
    expect(m.cpu.pc).toBe(0x4300);
    expect(m.cpu.sp).toBe(real.cpu.sp);
  }, SLOW_TEST);
});
