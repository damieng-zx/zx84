/**
 * The TRS-80 cassette: the 500-baud `.cas` codec, and loading and saving
 * through the real Level II ROM.
 *
 * The codec expectations come from the Model I Technical Reference Handbook's
 * cassette description (a 2 ms cell per bit, each opening with a clock pulse,
 * a 1 adding a second pulse 1 ms in; a pulse's positive swing is 128 µs) and
 * the trs-80.com tape layouts (leader of 0x00s, sync 0xA5, then 0x55 and a
 * 6-character name for SYSTEM, or 0xD3 0xD3 0xD3 and a 1-character name for
 * BASIC). The ROM tests need the Level II ROM at mcp/.cache/trs80/level2.rom
 * (or TRS80_ROM) and are skipped without it: there, what the ROM prints and
 * what it writes to the cassette port are the truth.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CswBlock } from '@/media/tape/tap.ts';
import { decodeTrs80Recording, parseTrs80Cas, splitCasFiles } from '@/media/tape/trs80-cas.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { relinkBasic, parseCmd } from '@/machines/trs80/programs.ts';
import { TRS80_M1_CPU_CLOCK } from '@/machines/trs80/constants.ts';
import { trs80ScreenText } from '@/ocr/trs80.ts';

const ROM_PATH = process.env.TRS80_ROM ?? join(import.meta.dirname, '../../mcp/.cache/trs80/level2.rom');

const ascii = (s: string) => Array.from(s, c => c.charCodeAt(0));
const leader = (n = 256) => new Array<number>(n).fill(0);

/** A SYSTEM tape as the trs-80.com layout gives it: one load block, then the
 *  entry address. The block checksum is the 8-bit sum of the load address
 *  bytes and the data. */
function systemTape(name: string, addr: number, data: number[], entry: number): Uint8Array {
  const lo = addr & 0xFF, hi = addr >> 8;
  const sum = (lo + hi + data.reduce((a, b) => a + b, 0)) & 0xFF;
  return Uint8Array.from([
    ...leader(), 0xA5, 0x55, ...ascii(name.padEnd(6, ' ')),
    0x3C, data.length & 0xFF, lo, hi, ...data, sum,
    0x78, entry & 0xFF, entry >> 8,
  ]);
}

/** LD HL,3C00h; LD (HL),'*'; JR $ — puts a star top left and spins. */
const STAR = [0x21, 0x00, 0x3C, 0x36, 0x2A, 0x18, 0xFE];

describe('500-baud .cas codec', () => {
  it('splits a tape at each leader and names its files', () => {
    const basic = [...leader(32), 0xA5, 0xD3, 0xD3, 0xD3, 0x41, 0x00, 0x00];
    const sys = Array.from(systemTape('GAME', 0x6000, [1, 2, 3], 0x6000));
    const files = splitCasFiles(Uint8Array.from([...basic, ...sys]));
    expect(files.map(f => [f.kind, f.name])).toEqual([['basic', 'A'], ['system', 'GAME']]);
    // The BASIC file's last two bytes (its 0000 end link) are zeros, which no
    // reader can tell from the next file's leader: the split falls where the
    // zero run starts. Playback is one continuous signal, so nothing is lost.
    expect(files[1].start).toBe(basic.length - 2);
  });

  it('writes cells, byte gaps and the post-sync pause as CSAVE does', () => {
    // Measured off Level II's CSAVE output at 1.7745 MHz: a 227 T (128 µs)
    // positive swing per pulse, clocks 3570 T (2012 µs) apart, a 1's data
    // pulse 1780 T (1003 µs) after its clock, ~130 T (73 µs) more between
    // bytes and ~2020 T (1141 µs) more after the sync byte. In 3.5 MHz
    // reference T-states: 448, 7042, 3511, 256, 3994.
    const blocks = parseTrs80Cas(Uint8Array.from([...leader(16), 0xA5, 0x80]));
    const body = blocks[1] as CswBlock;
    expect(body.startLevel).toBe(1);
    const p = Array.from(body.pulses);
    // A 0: the clock pulse, then low for the rest of the cell.
    expect(p.slice(0, 2)).toEqual([448, 7042 - 448]);
    // The leader byte's last cell carries the gap to the next byte.
    expect(p.slice(14, 16)).toEqual([448, 7042 + 256 - 448]);
    // 0xA5 = 1010 0101: a 1 is a clock and a data pulse in one cell.
    const sync = p.slice(16 * 8 * 2);
    expect(sync.slice(0, 6)).toEqual([448, 3511 - 448, 448, 7042 - 3511 - 448, 448, 7042 - 448]);
    // Its last bit (a 1) runs on into the pause CSAVE takes after the sync.
    // The byte after it, 0x80, is a 1 and seven 0s: 4 + 7 * 2 = 18 lengths.
    expect(p.slice(p.length - 18 - 4, p.length - 18)).toEqual(
      [448, 3511 - 448, 448, 7042 + 3994 - 3511 - 448]);
    const cells = 16 * 8 + 16;
    expect(p.reduce((a, b) => a + b, 0)).toBe(cells * 7042 + 16 * 256 + 3994 + 256);
  });

  it('refuses a 1500-baud tape on the Model I', () => {
    expect(() => parseTrs80Cas(Uint8Array.from([0x55, 0x55, 0x7F]))).toThrow(/1500-baud/);
  });

  it('reads back recorded pulse times as bytes framed from the sync byte', () => {
    const tPerMs = TRS80_M1_CPU_CLOCK / 1000;
    const bytes = [0, 0, 0, 0xA5, 0xD3, 0xD3, 0xD3, 0x41, 0x80, 0x01];
    const times: number[] = [];
    let t = 1000;
    for (const b of bytes) {
      for (let bit = 7; bit >= 0; bit--) {
        times.push(Math.round(t));
        if ((b >> bit) & 1) times.push(Math.round(t + tPerMs));
        t += 2 * tPerMs;
      }
    }
    const out = decodeTrs80Recording(times, tPerMs);
    expect(out).not.toBeNull();
    expect(Array.from(out!.subarray(0, 256))).toEqual(leader());
    expect(Array.from(out!.subarray(256))).toEqual(bytes.slice(3));
  });

  it('splits two recordings at the silence between them', () => {
    const tPerMs = TRS80_M1_CPU_CLOCK / 1000;
    const times: number[] = [];
    let t = 0;
    for (const file of [[0, 0xA5, 0x11], [0, 0xA5, 0x22]]) {
      for (const b of file) {
        for (let bit = 7; bit >= 0; bit--) {
          times.push(Math.round(t));
          if ((b >> bit) & 1) times.push(Math.round(t + tPerMs));
          t += 2 * tPerMs;
        }
      }
      t += 500 * tPerMs;
    }
    const out = decodeTrs80Recording(times, tPerMs)!;
    expect(Array.from(out)).toEqual([...leader(), 0xA5, 0x11, ...leader(), 0xA5, 0x22]);
  });

  it('returns null for a recording that never gets past its sync byte', () => {
    expect(decodeTrs80Recording([], 1774)).toBeNull();
    expect(decodeTrs80Recording([0, 3548, 7096], 1774)).toBeNull();
  });
});

describe('/CMD and tokenised BASIC files', () => {
  it('reads load blocks, the 0-length-means-256 rule and the entry address', () => {
    const big = new Array<number>(256).fill(0xEA);
    const file = Uint8Array.from([
      0x05, 0x04, ...ascii('TEST'),           // module name
      0x01, 0x05, 0x00, 0x70, 1, 2, 3,         // 3 bytes at 7000h
      0x01, 0x02, 0x00, 0x71, ...big,          // length 2: 256 bytes at 7100h
      0x02, 0x02, 0x00, 0x70,                  // entry 7000h
    ]);
    const mod = parseCmd(file);
    expect(mod.name).toBe('TEST');
    expect(mod.blocks.map(b => [b.addr, b.data.length])).toEqual([[0x7000, 3], [0x7100, 256]]);
    expect(mod.entry).toBe(0x7000);
  });

  it('rejects a file whose first record is no /CMD record', () => {
    expect(() => parseCmd(Uint8Array.from([0x41, 0x42, 0x43]))).toThrow(/Not a TRS-80/);
  });

  it('relinks each line to where the next one lands', () => {
    // 10 PRINT 1 / 20 END with links from some other machine.
    const file = Uint8Array.from([0xFF, 0x34, 0x12, 0x0A, 0x00, 0xB2, 0x20, 0x31, 0x00,
      0x78, 0x56, 0x14, 0x00, 0x80, 0x00, 0x00, 0x00]);
    expect(Array.from(relinkBasic(file, 0x42E9))).toEqual([
      0xF1, 0x42, 0x0A, 0x00, 0xB2, 0x20, 0x31, 0x00,
      0xF7, 0x42, 0x14, 0x00, 0x80, 0x00, 0x00, 0x00,
    ]);
  });
});

// ── Through the real ROM ─────────────────────────────────────────────────

function boot(): Trs80Machine {
  const m = new Trs80Machine('trs80m1', null);
  m.loadROM(new Uint8Array(readFileSync(ROM_PATH)));
  m.reset();
  return m;
}

const screen = (m: Trs80Machine) => trs80ScreenText(m.memory.getVram(), m.wideMode);

function typeChar(m: Trs80Machine, ch: string): void {
  expect(m.keyboard.charDown(ch), `no key types ${JSON.stringify(ch)}`).toBe(true);
  m.runUntil(3);
  m.keyboard.charUp(ch);
  m.runUntil(3);
}

function typeText(m: Trs80Machine, text: string): void {
  for (const ch of text) typeChar(m, ch);
}

function toReady(m: Trs80Machine): void {
  m.runUntil(60);
  typeChar(m, '\n');
  m.runUntil(60);
  expect(screen(m)).toContain('READY');
}

/** Run until the last non-blank screen line matches, a frame at a time. */
function runUntilLine(m: Trs80Machine, re: RegExp, maxFrames: number): void {
  for (let i = 0; i < maxFrames; i++) {
    m.runUntil(1);
    const lines = screen(m).split('\n').filter(l => l.trim() !== '');
    if (re.test(lines[lines.length - 1] ?? '')) return;
  }
  throw new Error(`never saw ${re} on screen:\n${screen(m)}`);
}

/** A 16-bit mono WAVE of the cassette output: for each recorded pulse, the
 *  128 µs positive swing then the 128 µs negative one, silence between. */
function pulsesToWav(starts: readonly number[], cpuClock: number, rate = 44100): Uint8Array {
  const toSample = (t: number) => Math.round(((t - starts[0]) / cpuClock) * rate) + rate / 10;
  const swing = Math.max(1, Math.round(128e-6 * rate));
  const n = toSample(starts[starts.length - 1]) + rate / 10;
  const pcm = new Int16Array(n);
  for (const t of starts) {
    const s0 = toSample(t);
    pcm.fill(20000, s0, s0 + swing);
    pcm.fill(-20000, s0 + swing, s0 + 2 * swing);
  }
  const out = new Uint8Array(44 + pcm.byteLength);
  const v = new DataView(out.buffer);
  const tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) out[o + i] = s.charCodeAt(i); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + pcm.byteLength, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, pcm.byteLength, true);
  out.set(new Uint8Array(pcm.buffer), 44);
  return out;
}

/** Boot, type a one-line program and CSAVE it; returns the machine. */
function csaveHi(): Trs80Machine {
  const m = boot();
  toReady(m);
  typeText(m, '10 PRINT "HI"\n');
  typeText(m, 'CSAVE "A"\n');
  runUntilLine(m, /^>_?\s*$/, 60 * 30);
  return m;
}

/** CLOAD whatever is on the deck into a fresh machine and check the program. */
async function cloadHi(tape: Uint8Array, filename: string): Promise<void> {
  const fresh = boot();
  toReady(fresh);
  const r = await fresh.services.media.mount(tape, filename);
  expect(r.ok, r.message).toBe(true);
  typeText(fresh, 'CLOAD\n');
  runUntilLine(fresh, /^>_?\s*$/, 60 * 30);
  typeText(fresh, 'LIST\n');
  fresh.runUntil(10);
  expect(screen(fresh)).toMatch(/^10 PRINT "HI"\s*$/m);
  typeText(fresh, 'RUN\n');
  fresh.runUntil(10);
  expect(screen(fresh)).toMatch(/^HI\s*$/m);
}

describe.skipIf(!existsSync(ROM_PATH))('TRS-80 cassette through the Level II ROM', () => {
  it('CSAVEs a program to a .cas that CLOAD reads back', async () => {
    const saved = csaveHi().services.tape.recordedBytes();
    expect(saved).not.toBeNull();
    expect(saved!.filename).toBe('A.cas');
    const files = splitCasFiles(saved!.data);
    expect(files.map(f => [f.kind, f.name])).toEqual([['basic', 'A']]);
    await cloadHi(saved!.data, 'A.cas');
  });

  it('CLOADs a WAVE recording of what CSAVE wrote', async () => {
    const m = csaveHi();
    await cloadHi(pulsesToWav(m.cassette.recorded, TRS80_M1_CPU_CLOCK), 'a.wav');
  });

  it('loads and starts a SYSTEM tape with the SYSTEM command', async () => {
    const m = boot();
    toReady(m);
    const r = await m.services.media.mount(systemTape('STAR', 0x6000, STAR, 0x6000), 'star.cas');
    expect(r.ok, r.message).toBe(true);
    expect(r.message).toContain('SYSTEM');
    typeText(m, 'SYSTEM\n');
    runUntilLine(m, /^\*\? _?\s*$/, 120);
    typeText(m, 'STAR\n');
    runUntilLine(m, /^\*\? _?\s*$/, 60 * 30);
    expect(Array.from(m.memory.getRam().subarray(0x2000, 0x2000 + STAR.length))).toEqual(STAR);
    typeText(m, '/\n');
    m.runUntil(5);
    expect(m.memory.getVram()[0]).toBe(0x2A);
    expect(m.cpu.pc).toBe(0x6005);
  });

  it('stops the tape when the ROM opens the motor relay', async () => {
    const m = boot();
    toReady(m);
    await m.services.media.mount(systemTape('STAR', 0x6000, STAR, 0x6000), 'star.cas');
    expect(m.cassette.running).toBe(false);   // mounted with the pause held
    typeText(m, 'SYSTEM\n');
    runUntilLine(m, /^\*\? _?\s*$/, 120);
    typeText(m, 'STAR\n');
    m.runUntil(30);
    expect(m.cassette.motor).toBe(true);
    expect(m.cassette.running).toBe(true);
    runUntilLine(m, /^\*\? _?\s*$/, 60 * 30);
    expect(m.cassette.motor).toBe(false);
    expect(m.cassette.running).toBe(false);
  });

  it('loads a /CMD file and jumps to its entry once BASIC is ready', async () => {
    const m = boot();
    const cmd = Uint8Array.from([0x01, STAR.length + 2, 0x00, 0x60, ...STAR, 0x02, 0x02, 0x00, 0x60]);
    const r = await m.services.media.mount(cmd, 'star.cmd');
    expect(r.ok, r.message).toBe(true);
    m.runUntil(240);
    expect(m.memory.getVram()[0]).toBe(0x2A);
    expect(m.cpu.pc).toBe(0x6005);
  });

  it('refuses a /CMD that loads where a Model I has no memory (3000-37FF), even with the Expansion Interface', async () => {
    const m = boot();
    const cmd = Uint8Array.from([0x01, 0x05, 0x00, 0x30, 1, 2, 3, 0x02, 0x02, 0x00, 0x30]);
    const r = await m.services.media.mount(cmd, 'dos.cmd');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('3000H');
  });

  it('loads tokenised BASIC that RUN then runs', async () => {
    const m = boot();
    const bas = Uint8Array.from([0xFF, 0x34, 0x12, 0x0A, 0x00, 0xB2, 0x20, 0x31, 0x00,
      0x78, 0x56, 0x14, 0x00, 0x80, 0x00, 0x00, 0x00]);
    const r = await m.services.media.mount(bas, 'one.bas');
    expect(r.ok, r.message).toBe(true);
    m.runUntil(240);
    typeText(m, 'LIST\n');
    m.runUntil(10);
    expect(screen(m)).toMatch(/^10 PRINT 1\s*$/m);
    expect(screen(m)).toMatch(/^20 END\s*$/m);
    typeText(m, 'RUN\n');
    m.runUntil(10);
    expect(screen(m)).toMatch(/^ 1\s*$/m);
  });

  it('round-trips a .trs80state snapshot', async () => {
    const m = boot();
    toReady(m);
    typeText(m, 'A=41\n');
    m.runUntil(10);
    const state = await m.services.snapshots.save('.trs80state');

    const fresh = boot();
    fresh.runUntil(30);
    const r = await fresh.services.media.mount(state, 'saved.trs80state');
    expect(r.ok, r.message).toBe(true);
    expect(Array.from(fresh.memory.getVram())).toEqual(Array.from(m.memory.getVram()));
    typeText(fresh, 'PRINT A+1\n');
    fresh.runUntil(10);
    expect(screen(fresh)).toMatch(/^ 42\s*$/m);
  });
});
