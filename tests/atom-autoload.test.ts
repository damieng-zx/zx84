/**
 * Starting an Atom tape for the user: the script that types the commands, the
 * recorder that stops between parts, and turbo while the OS reads. The ROM tests
 * read a tape written here in the OS's own format: `****`, name, flags, block,
 * length, addresses, data and a sum, at 300 baud.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AtomAutoLoad } from '@/machines/atom/auto-load.ts';
import { AtomMachine } from '@/machines/atom/atom-machine.ts';
import { buildUef, type UefChunk } from '@/media/tape/uef.ts';

function rig(commands: string) {
  const os = { screen: '', typed: [] as string[], queue: 0, reading: false };
  const script = new AtomAutoLoad({
    type: text => { os.typed.push(text); os.queue = 3; },
    typing: () => os.queue > 0,
    screen: () => os.screen,
    reading: () => os.reading,
  });
  script.start(commands);
  const run = (frames: number): void => {
    for (let f = 0; f < frames; f++) { if (os.queue > 0) os.queue--; script.tick(); }
  };
  return { os, script, run };
}

describe('atom tape start', () => {
  it('types each command at a prompt of its own, and a key for PLAY TAPE', () => {
    const { os, script, run } = rig('?18=#82\nLOAD"X"\nRUN\n');
    run(50);
    expect(os.typed).toEqual([]);                     // no prompt yet
    os.screen = 'ACORN ATOM\n>';
    run(6);
    expect(os.typed).toEqual(['?18=#82\n']);
    os.screen = 'ACORN ATOM\n>?18=#82';               // no prompt while it works
    run(20);
    expect(os.typed).toHaveLength(1);
    os.screen = 'ACORN ATOM\n>?18=#82\n>';
    run(5);
    expect(os.typed).toEqual(['?18=#82\n', 'LOAD"X"\n']);
    os.screen = '>LOAD"X"\nPLAY TAPE';
    run(10);
    expect(os.typed.at(-1)).toBe(' ');
    os.reading = true;
    run(5000);                                        // a long tape
    expect(script.active).toBe(true);
    os.reading = false;
    os.screen = '>LOAD"X"\nPLAY TAPE\n>';
    run(10);
    expect(os.typed.at(-1)).toBe('RUN\n');
  });

  it('gives a program in parts its key again, but not one that asks much later', () => {
    const { os, script, run } = rig('*RUN"X"\n');
    os.screen = '>';
    run(10);
    for (let part = 0; part < 2; part++) {
      os.screen = 'PLAY TAPE';
      run(10);
      os.reading = true; run(100); os.reading = false; os.screen = 'PART LOADED';
      run(5);
    }
    expect(os.typed).toEqual(['*RUN"X"\n', ' ', ' ']);
    run(200);
    expect(script.active).toBe(false);
    os.screen = 'SAVE THE GAME\nPLAY TAPE';
    run(50);
    expect(os.typed).toHaveLength(3);
  });

  it('gives up where no prompt comes', () => {
    const { script, run } = rig('LOAD"X"\n');
    run(299);
    expect(script.active).toBe(true);
    run(10);
    expect(script.active).toBe(false);
  });
});

describe('atom memory at power-on', () => {
  it('has a random number register that is never all zeros', () => {
    const seeds = Array.from({ length: 200 }, () => new AtomMachine('atom', null).memory.snapshot().slice(0x08, 0x0D));
    expect(seeds.every(seed => seed.some(byte => byte !== 0))).toBe(true);
    expect(new Set(seeds.map(seed => seed.join())).size).toBeGreaterThan(190);
  });

  it('has RAM without a gap below the ROM space on a 40 KB machine, and not on a 12 KB one', () => {
    const { memory } = new AtomMachine('atom', null);
    memory.setRamKb(40);
    expect(memory.ramKb).toBe(40);
    // The gaps of a 12 KB Atom, and the last byte before the utility ROM socket.
    for (const addr of [0x0400, 0x27FF, 0x3C00, 0x7FFF, 0x9800, 0x9FFF]) {
      memory.writeByte(addr, 0x5A);
      expect(memory.readByte(addr), addr.toString(16)).toBe(0x5A);
    }
    memory.writeByte(0xA000, 0x5A);
    expect(memory.readByte(0xA000)).toBe(0xFF);
    memory.writeByte(0x2900, 0x11);
    memory.setRamKb(12);
    expect(memory.readByte(0x3C00)).toBe(0xFF);
    expect(memory.readByte(0x2900)).toBe(0x11);       // fitted in both
  });
});

const CACHE = join(process.cwd(), 'mcp', '.cache');
const ROMS = ['atom-basic.rom', 'atom-float.rom', 'atom-kernel.rom'];
const haveRoms = ROMS.every(f => existsSync(join(CACHE, f)));

const chunk = (id: number, ...data: number[]): UefChunk => ({ id, data: Uint8Array.from(data) });
const carrier = (cycles: number): UefChunk => chunk(0x0110, cycles & 0xFF, cycles >> 8);

/** A BASIC program of one block: a 0D, then line number, text and 0D for each
 *  line, and FF. */
function program(name: string, lines: readonly (readonly [number, string])[]): UefChunk[] {
  const bytes = [...lines.flatMap(([n, text]) => [0x0D, n >> 8, n & 0xFF, ...Buffer.from(text, 'latin1')]), 0x0D, 0xFF];
  const head = [
    ...Buffer.from(`****${name}\r`, 'latin1'), 0x40, 0, 0, bytes.length - 1, 0xC2, 0xB2, 0x29, 0x00,
  ];
  const sum = [...head, ...bytes].reduce((a, b) => a + b, 0) & 0xFF;
  return [carrier(4800), chunk(0x0100, ...head), carrier(1200), chunk(0x0100, ...bytes, sum), carrier(4800)];
}

describe.skipIf(!haveRoms)('atom tape start (Acorn ROMs)', { timeout: 60_000 }, () => {
  function boot(): AtomMachine {
    const m = new AtomMachine('atom', null);
    m.start = async () => {};                        // the test turns the frames
    const rom = new Uint8Array(0x3000);
    ROMS.forEach((f, i) => rom.set(readFileSync(join(CACHE, f)), i * 0x1000));
    m.loadROM(rom);
    m.reset();
    m.setSpeedMultiplier(null);                      // no sound to make
    return m;
  }
  const until = (m: AtomMachine, text: RegExp, limit = 6000): void => {
    for (let f = 0; f < limit && !text.test(m.ocrScreenForMcp()); f++) m.tick();
    expect(m.ocrScreenForMcp()).toMatch(text);
  };

  it('loads and runs a program, hurrying the tape and stopping it after', async () => {
    const m = boot();
    const tape = buildUef([...program('FIRST', [[10, 'P.$12"HELLO"\'']]), ...program('SECOND', [[10, 'P.$12"AGAIN"\'']])]);
    expect((await m.services.media.mount(tape, 'two.uef')).ok).toBe(true);
    m.armBootTrap('menu', 'LOAD"FIRST"\nRUN\n');
    expect(m.tapeTurboActive).toBe(true);
    until(m, /HELLO/);
    for (let f = 0; f < 400; f++) m.tick();
    expect(m.tapeTurboActive).toBe(false);
    // The second program has not gone by: it loads when asked for.
    m.typeText('LOAD"SECOND"\n');
    until(m, /PLAY TAPE\s*$/);
    m.typeText(' ');
    until(m, /PLAY TAPE\s*\n>\s*$/);
    m.typeText('RUN\n');
    until(m, /AGAIN/);
  });

  it('gives a program different random numbers', async () => {
    const m = boot();
    const tape = buildUef(program('DICE', [[10, 'P.$12;F.I=1TO9;P.A.R.%100;N.;P."END"']]));
    expect((await m.services.media.mount(tape, 'dice.uef')).ok).toBe(true);
    m.armBootTrap('menu', 'LOAD"DICE"\nRUN\n');
    until(m, /END/);
    const numbers = m.ocrScreenForMcp().split('END')[0].match(/\d+/g) ?? [];
    expect(numbers).toHaveLength(9);
    expect(new Set(numbers).size).toBeGreaterThan(3);
  });
});
