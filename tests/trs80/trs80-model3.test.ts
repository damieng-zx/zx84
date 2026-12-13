/**
 * The TRS-80 Model III: its port-mapped interrupts, NMI and FD1793, its video,
 * the 1500-baud cassette, and the real ROM and LDOS running on all of it.
 *
 * Expectations come from the Model III Technical Reference Manual's port
 * table (E0 INT mask/status active low, E4 NMI mask/status, EC, F0-F4) and
 * from the Model III ROM's own code where the manual is vague: its IM 1
 * handler at 35C2 dispatches on each 0 bit of E0, its clock handler reads EC
 * to acknowledge, its boot goes to BASIC when F0 reads 0xFF (3492), and its
 * 1500-baud writer (3335) sends a positive half then a negative half per bit,
 * about 376 µs for a 1 and 752 µs for a 0, each byte a 0 start bit then eight
 * bits MSB first after the 0x55 leader and 0x7F sync. The ROM tests need
 * mcp/.cache/trs80/model3.rom (and the 8044316a character generator, and
 * LDOS's ld3-531.dsk for the disk tests) and are skipped without them.
 */

import { beforeAll, describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CswBlock } from '@/media/tape/tap.ts';
import type { DskImage, DskSector, DskTrack } from '@/media/floppy/disk-image.ts';
import {
  decodeTrs80HighRecording, isHighSpeedRecording, parseTrs80Cas, splitCasFiles,
} from '@/media/tape/trs80-cas.ts';
import { Trs80M3Board } from '@/machines/trs80/model3-board.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { parseTrs80Disk } from '@/machines/trs80/services/disks.ts';
import { graphicsRow, m3Glyph } from '@/machines/trs80/video.ts';
import { TRS80_BORDER_LEFT, TRS80_BORDER_TOP, TRS80_M3_CPU_CLOCK } from '@/machines/trs80/constants.ts';
import { trs80ScreenText } from '@/ocr/trs80.ts';

const CACHE = join(import.meta.dirname, '../../mcp/.cache/trs80');
const ROM_PATH = process.env.TRS80_M3_ROM ?? join(CACHE, 'model3.rom');
const CHARGEN_PATH = join(CACHE, '8044316a.rom');
const LDOS = join(CACHE, 'dl-ldos/ld3-531.dsk');

/** One track of four 128-byte sectors, filled with their number. */
function oneTrack(encoding: 'fm' | 'mfm'): DskImage {
  const sectors: DskSector[] = [1, 2, 3, 4].map(r => ({
    c: 0, h: 0, r, n: 0, st1: 0, st2: 0, data: new Uint8Array(128).fill(r),
  }));
  const track: DskTrack = { sectors, sectorMap: new Map(sectors.map((s, i) => [s.r, i])), gap3: 12, filler: 0xE5, encoding };
  return { format: 'extended', numTracks: 1, numSides: 1, tracks: [[track]], diskFormat: '', protection: '' };
}

/** A board with its drives fitted and `image` in drive 0. */
function boardWithDisk(image = oneTrack('mfm')): Trs80M3Board {
  const b = new Trs80M3Board();
  b.disksFitted = true;
  b.fdc.insertDisk(image, 0);
  b.reset();
  b.read(0xF0);   // acknowledge the power-up RESTORE
  return b;
}

describe('Model III interrupts (port E0)', () => {
  it('reads 0xFF with nothing pending: the status is active low', () => {
    const b = new Trs80M3Board();
    b.reset();
    b.write(0xE0, 0xFF);
    expect(b.read(0xE0)).toBe(0xFF);
    expect(b.intLine).toBe(false);
  });

  it('ticks the clock every second field (vertical drive ÷ 2), and reading EC acknowledges it', () => {
    const b = new Trs80M3Board();
    b.reset();
    b.write(0xE0, 0x04);
    b.vsync();
    expect(b.read(0xE0)).toBe(0xFF);
    b.vsync();
    expect(b.read(0xE0)).toBe(0xFB);
    expect(b.intLine).toBe(true);
    b.read(0xEC);
    expect(b.read(0xE0)).toBe(0xFF);
    expect(b.intLine).toBe(false);
  });

  it('latches no clock tick while its mask bit is clear', () => {
    const b = new Trs80M3Board();
    b.reset();
    for (let i = 0; i < 4; i++) b.vsync();
    b.write(0xE0, 0x04);
    expect(b.read(0xE0)).toBe(0xFF);
  });

  it('latches each cassette edge on its own bit, and reading port FF clears them', () => {
    const b = new Trs80M3Board();
    b.reset();
    b.write(0xE0, 0x01);
    b.cassetteEdge(true);
    b.cassetteEdge(false);   // falling edges are masked off
    expect(b.read(0xE0)).toBe(0xFE);
    b.write(0xE0, 0x03);
    b.cassetteEdge(false);
    expect(b.read(0xE0)).toBe(0xFC);
    b.clearCassetteInts();
    expect(b.read(0xE0)).toBe(0xFF);
  });
});

describe('Model III disk controller (F0-F4) and NMI (E4)', () => {
  it('reads 0xFF on F0-F3 with no drives fitted, so the ROM goes to BASIC', () => {
    const b = new Trs80M3Board();
    b.reset();
    expect([0xF0, 0xF1, 0xF2, 0xF3].map(p => b.read(p))).toEqual([0xFF, 0xFF, 0xFF, 0xFF]);
  });

  it('gives one NMI per rising edge of INTRQ while E4 bit 7 is set', () => {
    const b = boardWithDisk();
    b.write(0xF4, 0x81);
    b.write(0xE4, 0x80);
    expect(b.read(0xE4)).toBe(0xFF);
    b.write(0xF0, 0x0B);   // RESTORE completes: INTRQ
    expect((b.read(0xE4) ?? 0) & 0x80).toBe(0);
    expect(b.takeNmi()).toBe(true);
    expect(b.takeNmi()).toBe(false);
    b.read(0xF0);          // reading the status drops INTRQ
    expect(b.read(0xE4)).toBe(0xFF);
    // The CPU looks at the line after every instruction, so it sees it low.
    expect(b.takeNmi()).toBe(false);
    b.write(0xF0, 0x0B);
    expect(b.takeNmi()).toBe(true);
  });

  it('gives no NMI for INTRQ with E4 bit 7 clear', () => {
    const b = boardWithDisk();
    b.write(0xF4, 0x81);
    b.write(0xE4, 0x00);
    b.write(0xF0, 0x0B);
    expect(b.takeNmi()).toBe(false);
  });

  it('reads the reset button high (not pressed) in E4 bit 5', () => {
    const b = new Trs80M3Board();
    b.reset();
    expect((b.read(0xE4) ?? 0) & 0x20).toBe(0x20);
  });

  it('picks the density with F4 bit 7: an MFM track reads only with it set', () => {
    const b = boardWithDisk(oneTrack('mfm'));
    const read = (): { status: number; first: number } => {
      b.write(0xF2, 2);
      b.write(0xF0, 0x80);
      const first = b.read(0xF3)!;
      for (let i = 1; i < 128; i++) b.read(0xF3);
      return { status: b.read(0xF0)!, first };
    };
    b.write(0xF4, 0x01);
    expect(read().status & 0x10).toBe(0x10);   // RECORD NOT FOUND
    b.write(0xF4, 0x81);
    expect(read()).toEqual({ status: 0, first: 2 });
  });

  it('selects the drive from bits 0-3 and the side from bit 4', () => {
    const b = boardWithDisk();
    b.write(0xF4, 0x94);
    expect(b.fdc.currentDrive).toBe(2);
    expect(b.fdc.side).toBe(1);
    expect(b.fdc.motorOn).toBe(true);
  });
});

describe('Model III memory and video', () => {
  it('stores all eight bits of video RAM: lower case survives', () => {
    const m = new Trs80Machine('trs80m3', null);
    m.memory.writeByte(0x3C00, 0x61);
    m.memory.writeByte(0x3C01, 0xC1);
    expect(m.memory.readByte(0x3C00)).toBe(0x61);
    expect(m.memory.readByte(0x3C01)).toBe(0xC1);
  });

  it('maps 14K of ROM to 37FF, with the printer status at 37E8-37E9', () => {
    const m = new Trs80Machine('trs80m3', null);
    const rom = new Uint8Array(0x3800).map((_, i) => (i * 7 + 3) & 0xFF);
    m.loadROM(rom);
    expect(m.memory.readByte(0x3000)).toBe(rom[0x3000]);
    expect(m.memory.readByte(0x37FF)).toBe(rom[0x37FF]);
    expect(m.memory.readByte(0x37E8)).toBe(0x30);
    expect(m.memory.readByte(0x37E9)).toBe(0x30);
    expect(m.memory.readByte(0x37EA)).toBe(rom[0x37EA]);
  });

  it('has RAM to FFFF', () => {
    const m = new Trs80Machine('trs80m3', null);
    m.memory.writeByte(0xFFFF, 0x5A);
    m.memory.writeByte(0x4000, 0xA5);
    expect([m.memory.readByte(0xFFFF), m.memory.readByte(0x4000)]).toEqual([0x5A, 0xA5]);
  });

  it('draws block graphics as two 4-dot columns in the 8-dot cell', () => {
    for (let line = 0; line < 4; line++) expect(graphicsRow(0x81, line, 8)).toBe(0xF0);
    for (let line = 8; line < 12; line++) expect(graphicsRow(0xA0, line, 8)).toBe(0x0F);
    for (let line = 0; line < 12; line++) expect(graphicsRow(0xBF, line, 8)).toBe(0xFF);
  });

  it('shows codes C0-FF from the special-symbol bank or the katakana bank', () => {
    expect(m3Glyph(0x41, false)).toBe(0x41);
    expect(m3Glyph(0x7F, true)).toBe(0x7F);
    expect(m3Glyph(0xC1, false)).toBe(0x81);
    expect(m3Glyph(0xFF, false)).toBe(0xBF);
    expect(m3Glyph(0xC1, true)).toBe(0xC1);
  });
});

describe.skipIf(!existsSync(CHARGEN_PATH))('Model III character generator', () => {
  let chargen: Uint8Array;
  beforeAll(() => { chargen = new Uint8Array(readFileSync(CHARGEN_PATH)); });

  /** The 8 dots of cell (0, 0) at `line` after drawing `code` with port EC = `ec`. */
  function dots(code: number, line: number, ec: number): number {
    const m = new Trs80Machine('trs80m3', null);
    const rom = new Uint8Array(0x3800 + 0x800);
    // A ROM that spins: JR $, so the frame just draws video RAM.
    rom.set([0x18, 0xFE]);
    rom.set(chargen, 0x3800);
    m.loadROM(rom);
    m.reset();
    m.memory.writeByte(0x3C00, code);
    m.board.write(0xEC, ec);
    m.runUntil(1);
    const width = m.frameWidth;
    const px = new Uint32Array(m.pixels.buffer);
    let v = 0;
    for (let d = 0; d < 8; d++) {
      const lit = px[(TRS80_BORDER_TOP + line) * width + TRS80_BORDER_LEFT + d] === 0xffffffff;
      v |= lit ? 0x80 >> d : 0;
    }
    return v;
  }

  it('draws lower-case a from its own glyph, all 8 dots wide', () => {
    for (let line = 0; line < 8; line++) expect(dots(0x61, line, 0)).toBe(chargen[0x61 * 8 + line]);
  });

  it('leaves cell lines 8-11 blank under a glyph', () => {
    for (let line = 8; line < 12; line++) expect(dots(0x5F, line, 0)).toBe(0);
  });

  it('switches C0-FF between glyphs 80-BF (EC bit 3 set) and C0-FF (clear)', () => {
    for (let line = 0; line < 8; line++) {
      expect(dots(0xC1, line, 0x08)).toBe(chargen[0x81 * 8 + line]);
      expect(dots(0xC1, line, 0x00)).toBe(chargen[0xC1 * 8 + line]);
    }
  });
});

describe('1500-baud .cas codec', () => {
  const T = 3.5;   // deck pulses are in 3.5 MHz T-states

  it('plays each bit as a high half then a low half: 188 µs for a 1, 376 µs for a 0', () => {
    const blocks = parseTrs80Cas(Uint8Array.of(0x55, 0x7F), true);
    const signal = blocks.find(b => b.kind === 'csw' && b.role === 'data') as CswBlock;
    expect(signal.startLevel).toBe(1);
    const one = Math.round(188 * T), zero = Math.round(376 * T);
    const bits = [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 1, 1, 1, 1, 1, 1];
    expect(Array.from(signal.pulses)).toEqual(bits.flatMap(b => (b ? [one, one] : [zero, zero])));
  });

  it('refuses a 1500-baud tape without the Model III', () => {
    expect(() => parseTrs80Cas(Uint8Array.of(0x55, 0x55, 0x7F))).toThrow(/1500-baud/);
  });

  /** Positive-swing times for `bits`: the gap after each is that bit's length. */
  function pulsesFor(bits: number[], tPerMs: number, from = 1000): number[] {
    const out = [from];
    for (const b of bits) out.push(out[out.length - 1] + Math.round((b ? 0.376 : 0.752) * tPerMs));
    return out;
  }
  const bitsOf = (byte: number) => Array.from({ length: 8 }, (_, i) => (byte >> (7 - i)) & 1);

  it('reframes a recording on its sync byte, keeping the start bits in the stream', () => {
    const tPerMs = TRS80_M3_CPU_CLOCK / 1000;
    // A short leader (the first bit is lost: it starts from rest), the sync,
    // then 0xD3 and 0x41, each after a 0 start bit.
    const bits = [...Array(16).fill(0x55).flatMap(bitsOf).slice(1), ...bitsOf(0x7F),
      0, ...bitsOf(0xD3), 0, ...bitsOf(0x41)];
    const out = decodeTrs80HighRecording(pulsesFor(bits, tPerMs), tPerMs)!;
    // 0 11010011 0 01000001 packed: 01101001 10010000 01000000.
    expect(Array.from(out)).toEqual([...Array(256).fill(0x55), 0x7F, 0x69, 0x90, 0x40]);
  });

  it('tells a 1500-baud recording from a 500-baud one by its pulse spacing', () => {
    const tPerMs = TRS80_M3_CPU_CLOCK / 1000;
    expect(isHighSpeedRecording(pulsesFor(Array(64).fill(0x55).flatMap(bitsOf), tPerMs), tPerMs)).toBe(true);
    // 500 baud: clock pulses 2 ms apart, a 1's data pulse 1 ms after its clock.
    const slow: number[] = [];
    for (let i = 0, t = 0; i < 64; i++, t += 2 * tPerMs) { slow.push(t); if (i & 1) slow.push(t + tPerMs); }
    expect(isHighSpeedRecording(slow, tPerMs)).toBe(false);
  });
});

// ── Through the Model III ROM ──────────────────────────────────────────────

function bootM3(): Trs80Machine {
  const m = new Trs80Machine('trs80m3', null);
  const rom = new Uint8Array(readFileSync(ROM_PATH));
  const chargen = existsSync(CHARGEN_PATH) ? new Uint8Array(readFileSync(CHARGEN_PATH)) : new Uint8Array(0);
  const both = new Uint8Array(rom.length + chargen.length);
  both.set(rom);
  both.set(chargen, rom.length);
  m.loadROM(both);
  return m;
}

const screen = (m: Trs80Machine) => trs80ScreenText(m.memory.getVram(), m.wideMode);

function typeText(m: Trs80Machine, text: string, hold = 3): void {
  for (const ch of text) {
    expect(m.keyboard.charDown(ch), `no key types ${JSON.stringify(ch)}`).toBe(true);
    m.runUntil(hold);
    m.keyboard.charUp(ch);
    m.runUntil(hold);
  }
}

/** Answer Cass? with `speed` and Memory Size? with ENTER; BASIC sizes 48K
 *  in a little over two seconds. */
function toReady(m: Trs80Machine, speed: 'L' | 'H' | '' = ''): void {
  m.runUntil(30);
  expect(screen(m)).toContain('Cass?');
  typeText(m, `${speed}\n`);
  m.runUntil(20);
  expect(screen(m)).toContain('Memory Size?');
  typeText(m, '\n');
  m.runUntil(150);
  expect(screen(m)).toContain('Radio Shack Model III Basic');
  expect(screen(m)).toMatch(/READY\s*\n>/);
}

function runUntilLine(m: Trs80Machine, re: RegExp, maxFrames: number): void {
  for (let i = 0; i < maxFrames; i++) {
    m.runUntil(1);
    const lines = screen(m).split('\n').filter(l => l.trim() !== '');
    if (re.test(lines[lines.length - 1] ?? '')) return;
  }
  throw new Error(`never saw ${re} on screen:\n${screen(m)}`);
}

describe.skipIf(!existsSync(ROM_PATH))('Model III ROM', () => {
  it('asks Cass? and Memory Size?, then sees 48K', () => {
    const m = bootM3();
    m.reset();
    toReady(m);
    typeText(m, 'PRINT MEM\n');
    m.runUntil(10);
    const mem = Number(/^\s*(\d+)\s*$/m.exec(screen(m).split('READY').slice(-2)[0] ?? '')?.[1]);
    expect(mem).toBeGreaterThan(40000);
    expect(mem).toBeLessThan(49152);
  });

  it('takes 30 clock interrupts a second in IM 1', () => {
    const m = bootM3();
    m.reset();
    toReady(m);
    let ints = 0;
    m.cpu.onInterrupt = (handler, nmi) => { if (!nmi && handler === 0x38) ints++; };
    m.runUntil(60);
    expect(ints).toBe(30);
  });

  /** CSAVE a one-line program at `speed`; what the cassette recorded. */
  function csave(speed: 'L' | 'H'): { data: Uint8Array; filename: string } {
    const m = bootM3();
    m.reset();
    toReady(m, speed);
    typeText(m, '10 PRINT "HI"\nCSAVE "A"\n');
    runUntilLine(m, /^>_?\s*$/, 60 * 20);
    const saved = m.services.tape.recordedBytes();
    expect(saved).not.toBeNull();
    return saved!;
  }

  async function cload(speed: 'L' | 'H', tape: { data: Uint8Array; filename: string }): Promise<void> {
    const m = bootM3();
    m.reset();
    toReady(m, speed);
    const r = await m.services.media.mount(tape.data, tape.filename);
    expect(r.ok, r.message).toBe(true);
    typeText(m, 'CLOAD\n');
    runUntilLine(m, /^>_?\s*$/, 60 * 20);
    typeText(m, 'LIST\n');
    m.runUntil(10);
    expect(screen(m)).toMatch(/^10 PRINT "HI"\s*$/m);
  }

  it('CSAVEs at 1500 baud to a .cas that CLOAD reads back', async () => {
    const saved = csave('H');
    const leader = Array.from(saved.data.subarray(0, 257));
    expect(leader).toEqual([...Array(256).fill(0x55), 0x7F]);
    // A BASIC file starts D3 D3 D3; its first byte follows a 0 start bit.
    expect(saved.data[257]).toBe(0xD3 >> 1);
    await cload('H', saved);
  }, 60_000);

  it('CSAVEs at 500 baud to a .cas that CLOAD reads back', async () => {
    const saved = csave('L');
    expect(splitCasFiles(saved.data).map(f => [f.kind, f.name])).toEqual([['basic', 'A']]);
    await cload('L', saved);
  }, 60_000);
});

describe.skipIf(!existsSync(ROM_PATH) || !existsSync(LDOS))('LDOS 5.3.1 on the Model III', () => {
  const HOLD = 4;

  async function ldos(): Promise<Trs80Machine> {
    const m = bootM3();
    m.reset();
    const r = await m.services.media.mount(new Uint8Array(readFileSync(LDOS)), 'ld3-531.dsk');
    expect(r.ok, r.message).toBe(true);
    expect(r.message).toContain('disk drives fitted');
    m.runUntil(150);
    expect(screen(m)).toContain('Date ?');
    typeText(m, '01/20/92\n', HOLD);
    m.runUntil(60);
    typeText(m, '\n', HOLD);
    m.runUntil(120);
    expect(screen(m)).toMatch(/LDOS Ready/);
    return m;
  }

  it('boots, lists drive :0 and copies a file on it', async () => {
    const m = await ldos();
    const name = Buffer.from('CONVX   BAS', 'latin1');
    expect(Buffer.from(m.services.disks.save('a')!.data).includes(name)).toBe(false);
    typeText(m, 'COPY COPY23B/BAS:0 TO CONVX/BAS:0\n', HOLD);
    m.runUntil(400);
    expect(screen(m)).toContain('Copying: COPY23B/BAS:0 to CONVX/BAS:0');
    const saved = m.services.disks.save('a')!;
    expect(saved.name).toBe('ld3-531.dsk');
    expect(typeof parseTrs80Disk(saved.data)).toBe('object');
    // The new file's directory entry: name and extension padded to 8 and 3.
    expect(Buffer.from(saved.data).includes(name), screen(m)).toBe(true);

    // The listing fills the screen and waits for a key there, so it goes last.
    typeText(m, 'DIR :0\n', HOLD);
    m.runUntil(300);
    expect(screen(m)).toMatch(/Drive :0 LDOS-531/);
    expect(screen(m)).toMatch(/^BASIC\/HLP /m);
  }, 120_000);

  it('round-trips a .trs80state snapshot with its disk', async () => {
    const m = await ldos();
    const state = await m.services.snapshots.save('.trs80state');

    const fresh = bootM3();
    fresh.reset();
    fresh.runUntil(10);
    const r = await fresh.services.media.mount(state, 'saved.trs80state');
    expect(r.ok, r.message).toBe(true);
    expect(fresh.services.disks.drives[0].mediaName).toBe('ld3-531.dsk');
    typeText(fresh, 'DIR :0\n', HOLD);
    fresh.runUntil(300);
    expect(screen(fresh)).toMatch(/Drive :0 LDOS-531/);
  }, 120_000);

  it('reaches BASIC when only drive :1 holds a disk (BREAK held at power-up)', async () => {
    const m = bootM3();
    m.reset();
    const r = await m.services.media.mount(new Uint8Array(readFileSync(LDOS)), 'ld3-531.dsk', 'b');
    expect(r.ok, r.message).toBe(true);
    m.runUntil(30);
    expect(screen(m)).toContain('Cass?');
    expect(screen(m)).not.toContain('Diskette?');
  });
});
