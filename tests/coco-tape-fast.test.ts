/**
 * CoCo fast cassette loading: Color BASIC's block reader (BLKIN, the routine
 * its entry table at $A006 names) done at once from the `.cas` bytes, and the
 * tape turbo. The expectations come from the ROM itself: each tape is loaded
 * once with the trap and once with the ROM reading the signal, and the two
 * must agree in memory and on screen.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import { cocoBlkinAddress } from '@/machines/coco/fast-load.ts';
import type { SettingsView } from '@/machines/machine.ts';
import { COCO_PULSES_PER_BYTE, cocoCasRun, parseCocoCas } from '@/media/tape/coco-cas.ts';
import { TapeDeck } from '@/media/tape/tap.ts';

const CACHE = join(process.cwd(), 'mcp', '.cache', 'coco');
const romPath = (f: string): string => join(CACHE, f);
const romsAvailable = ['extbas11.rom', 'bas12.rom', 'bas13.rom'].every((f) => existsSync(romPath(f)));

function casBlock(type: number, data: number[]): number[] {
  const sum = data.reduce((s, b) => (s + b) & 0xFF, (type + data.length) & 0xFF);
  return [0x3C, type, data.length, ...data, sum, 0x55];
}

const leader = (n = 128): number[] => new Array(n).fill(0x55);
const nameBytes = (name: string): number[] => [...name.padEnd(8, ' ')].map((c) => c.charCodeAt(0));

/** A machine-code file: `body` loaded at `load`, in blocks of up to 255. */
function machineCodeFile(name: string, load: number, body: number[], corrupt = -1): number[] {
  const out = [...leader(), ...casBlock(0, [...nameBytes(name), 2, 0, 0, load >> 8, load & 0xFF, load >> 8, load & 0xFF])];
  for (let at = 0, n = 0; at < body.length; at += 255, n++) {
    const block = casBlock(1, body.slice(at, at + 255));
    if (n === corrupt) block[block.length - 2] ^= 0xFF;
    out.push(...leader(), ...block);
  }
  out.push(...leader(), ...casBlock(0xFF, []));
  return out;
}

function viewOf(values: Record<string, unknown>): SettingsView {
  return { get: <T>(key: string, def: T): T => (key in values ? values[key] as T : def) } as SettingsView;
}

function boot(basic = 'bas12.rom', fast = true): CocoMachine {
  const m = new CocoMachine(basic === 'bas13.rom' ? 'coco2b' : 'coco2', null);
  m.applySettings(viewOf({ 'tape-instant-rom': fast }));
  const sys = new Uint8Array(0x4000);
  sys.set(readFileSync(romPath('extbas11.rom')), 0);
  sys.set(readFileSync(romPath(basic)), 0x2000);
  m.loadROM(sys);
  m.reset();
  for (let i = 0; i < 120; i++) m.tick();
  return m;
}

const lastLine = (m: CocoMachine): string => m.ocrScreenForMcp().split('\n').pop() ?? '';

/** Type a command, then run until OK; the frames it took, or -1. */
function command(m: CocoMachine, text: string, maxFrames = 6000): number {
  m.typeText(`${text}\n`);
  let i = 0;
  for (; i < 4000 && m.pasteRemaining > 0; i++) m.tick();
  const typed = i;
  for (let f = 0; f < maxFrames; f++) {
    if (lastLine(m) === 'OK') return f + typed;
    m.tick();
  }
  return -1;
}

const pattern = (n: number, seed: number): number[] => Array.from({ length: n }, (_, i) => (i * seed + 11) & 0xFF);

describe('coco BLKIN address', () => {
  it.skipIf(!romsAvailable)('is $A70B in Color BASIC 1.2 and 1.3, read from the ROM\'s entry table', () => {
    expect(cocoBlkinAddress(new Uint8Array(readFileSync(romPath('bas12.rom'))))).toBe(0xA70B);
    expect(cocoBlkinAddress(new Uint8Array(readFileSync(romPath('bas13.rom'))))).toBe(0xA70B);
  });

  it('is refused for a ROM whose entry does not point at the reader we know', () => {
    const rom = new Uint8Array(0x2000).fill(0x12);
    rom[6] = 0xA7; rom[7] = 0x0B;
    expect(cocoBlkinAddress(rom)).toBe(-1);
  });
});

describe('coco tape deck seek', () => {
  it('a .cas plays each run 16 pulses a byte, and a seek lands on a byte at its level', () => {
    const image = new Uint8Array(machineCodeFile('SEEK', 0x3000, pattern(10, 3)));
    const deck = new TapeDeck(1_789_773);
    deck.blocks = parseCocoCas(image);
    const runs = deck.blocks.map(cocoCasRun);
    const nameRun = runs.findIndex((r) => r !== undefined);
    const run = runs[nameRun]!;
    expect(deck.blocks[nameRun].kind === 'csw' && deck.blocks[nameRun].pulses.length).toBe((run.to - run.from) * COCO_PULSES_PER_BYTE);
    deck.startPlayback();
    deck.seekCsw(nameRun, 5 * COCO_PULSES_PER_BYTE + 1);
    expect(deck.cswPosition()).toEqual({ block: nameRun, pulse: 5 * COCO_PULSES_PER_BYTE + 1 });
    // A byte's first pulse is high (each cycle starts rising); the next is low.
    expect(deck.earBit).toBe(0);
    deck.seekCsw(nameRun, (run.to - run.from) * COCO_PULSES_PER_BYTE);
    // Past the end: on to CSAVE's pause after the name, which plays no bytes.
    expect(deck.cswPosition()).toEqual({ block: nameRun + 1, pulse: 0 });
    expect(cocoCasRun(deck.blocks[nameRun + 1])).toBeUndefined();
  });
});

describe.skipIf(!romsAvailable)('coco fast cassette loading', () => {
  for (const basic of ['bas12.rom', 'bas13.rom']) {
    it(`CLOADM loads the same bytes with the trap as the ROM does from the signal (${basic})`, () => {
      const body = pattern(1000, 7);
      const tape = new Uint8Array(machineCodeFile('BLOCKS', 0x3000, body));
      const results = [true, false].map((fast) => {
        const m = boot(basic, fast);
        m.services.tape.mountBlocks(parseCocoCas(tape), 'blocks.cas');
        const frames = command(m, 'CLOADM');
        const out = { frames, mem: Array.from(m.memory.ram.subarray(0x3000, 0x3000 + body.length)), screen: m.ocrScreenForMcp(), motor: m.cassette.motor };
        m.destroy();
        return out;
      });
      const [fast, slow] = results;
      expect(slow.frames).toBeGreaterThan(0);
      expect(slow.mem).toEqual(body);
      expect(fast.mem).toEqual(body);
      expect(fast.screen).toBe(slow.screen);
      expect(fast.motor).toBe(false);
      // Six blocks at 1500 baud take the ROM some 10 s; the trap is left
      // with CSRDON's leader sync and the pause after the name.
      expect(fast.frames).toBeLessThan(slow.frames / 3);
    });
  }

  it('a bad checksum is an I/O error either way', () => {
    const tape = new Uint8Array(machineCodeFile('BAD', 0x3000, pattern(600, 5), 1));
    const screens = [true, false].map((fast) => {
      const m = boot('bas12.rom', fast);
      m.services.tape.mountBlocks(parseCocoCas(tape), 'bad.cas');
      command(m, 'CLOADM');
      const s = m.ocrScreenForMcp();
      m.destroy();
      return s;
    });
    expect(screens[0]).toMatch(/\?IO ERROR/);
    expect(screens[0]).toBe(screens[1]);
  });

  it('leaves the tape just past the block it read, so the ROM reads the next file from the signal', () => {
    const one = pattern(300, 3);
    const two = pattern(300, 9);
    const tape = new Uint8Array([...machineCodeFile('ONE', 0x3000, one), ...machineCodeFile('TWO', 0x4000, two)]);
    const m = boot('bas12.rom', true);
    m.services.tape.mountBlocks(parseCocoCas(tape), 'two.cas');
    expect(command(m, 'CLOADM"ONE"')).toBeGreaterThan(0);
    expect(Array.from(m.memory.ram.subarray(0x3000, 0x3000 + one.length))).toEqual(one);
    // The rest at signal level, from wherever the trap left the tape.
    m.applySettings(viewOf({ 'tape-instant-rom': false }));
    expect(command(m, 'CLOADM"TWO"')).toBeGreaterThan(0);
    expect(Array.from(m.memory.ram.subarray(0x4000, 0x4000 + two.length))).toEqual(two);
    expect(m.ocrScreenForMcp()).not.toMatch(/ERROR/);
    m.destroy();
  });

  it('the ROM reads a second file from the signal, after the relay\'s wait before it', () => {
    // CLOAD closes the relay and waits ~0.59 s before it listens, with the
    // tape moving; a .cas has no blank there, so the player must supply it.
    const one = pattern(300, 3);
    const two = pattern(300, 9);
    const tape = new Uint8Array([...machineCodeFile('ONE', 0x3000, one), ...machineCodeFile('TWO', 0x4000, two)]);
    const m = boot('bas12.rom', false);
    m.services.tape.mountBlocks(parseCocoCas(tape), 'two.cas');
    expect(command(m, 'CLOADM"ONE"')).toBeGreaterThan(0);
    expect(command(m, 'CLOADM"TWO"')).toBeGreaterThan(0);
    expect(m.ocrScreenForMcp()).not.toMatch(/ERROR/);
    expect(Array.from(m.memory.ram.subarray(0x3000, 0x3000 + one.length))).toEqual(one);
    expect(Array.from(m.memory.ram.subarray(0x4000, 0x4000 + two.length))).toEqual(two);
    m.destroy();
  });

  it('stands aside when the tape is a recording it cannot read bytes from', () => {
    const m = boot('bas12.rom', true);
    const image = new Uint8Array(machineCodeFile('WAV', 0x3000, pattern(100, 1)));
    // The same signal as plain CSW blocks, as a .wav would arrive: no bytes.
    const blocks = parseCocoCas(image).map((b) => (b.kind === 'csw' ? { ...b } : b));
    expect(blocks.every((b) => cocoCasRun(b) === undefined)).toBe(true);
    m.services.tape.mountBlocks(blocks, 'wav.cas');
    expect(command(m, 'CLOADM')).toBeGreaterThan(0);
    expect(Array.from(m.memory.ram.subarray(0x3000, 0x3064))).toEqual(pattern(100, 1));
    m.destroy();
  });

  it('turbo engages while the motor runs and lets go after it stops', () => {
    const tape = new Uint8Array(machineCodeFile('TURBO', 0x3000, pattern(300, 2)));
    const m = boot('bas12.rom', true);
    m.services.tape.mountBlocks(parseCocoCas(tape), 'turbo.cas');
    expect(m.cassette.turboActive).toBe(false);
    m.typeText('CLOADM\n');
    let seen = false;
    for (let i = 0; i < 3000 && (m.pasteRemaining > 0 || lastLine(m) !== 'OK'); i++) { m.tick(); seen ||= m.cassette.turboActive; }
    expect(seen).toBe(true);
    for (let i = 0; i < 40; i++) m.tick();
    expect(m.cassette.turboActive).toBe(false);
    m.applySettings(viewOf({ 'tape-turbo-load': false }));
    m.cassette.deck.rewind();
    m.typeText('CLOADM\n');
    seen = false;
    for (let i = 0; i < 3000 && (m.pasteRemaining > 0 || lastLine(m) !== 'OK'); i++) { m.tick(); seen ||= m.cassette.turboActive; }
    expect(seen).toBe(false);
    m.destroy();
  });
});
