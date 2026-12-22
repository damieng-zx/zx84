/**
 * TRS-80 Color Computer disks: the JVC and VDK image formats, the FD-500
 * controller board's drive latch and its HALT/NMI byte handshake, and — when
 * the CoCo ROMs and Disk BASIC 1.1 are in the MCP cache (`mcp/.cache/coco/`)
 * — Disk Extended Color BASIC itself: DSKINI, SAVE, DIR, LOAD and RUN.
 *
 * The JVC header rule (its length is the file length modulo 256; absent bytes
 * take their defaults 18, 1, 1, 1, 0) is Jeff Vavasour's format description.
 * The board's handshake follows Disk BASIC 1.1's own loops: $D881 reads
 *     LDB $FF4B / STB ,X+ / STA $FF40 / BRA $D881
 * with halt enable set, and its NMI handler ($D8A1) ends the loop, so every
 * byte of the sector, the last included, must reach memory.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MC6809 } from '@/cores/mc6809.ts';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import { CocoFd500, FD500_INTRQ_DELAY } from '@/machines/coco/fd500.ts';
import { parseCocoDisk } from '@/machines/coco/services/disks.ts';
import {
  blankCocoDisk, detectCocoDisk, formattedCocoDisk, jvcLayout, parseJvc, parseVdk, serializeJvc,
} from '@/media/floppy/coco-disk.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { decodeNativeState, saveNativeState } from '@/machines/shared/native-state.ts';
import { COCO_STATE } from '@/machines/coco/snapshots/coco-state.ts';
import type { SettingsView } from '@/machines/machine.ts';

/** `count` sectors of `size` bytes, sector i filled with i & 0xFF. */
function sectors(count: number, size = 256): Uint8Array {
  const out = new Uint8Array(count * size);
  for (let i = 0; i < count; i++) out.fill(i & 0xFF, i * size, (i + 1) * size);
  return out;
}

function withHeader(header: number[], body: Uint8Array): Uint8Array {
  const out = new Uint8Array(header.length + body.length);
  out.set(header);
  out.set(body, header.length);
  return out;
}

function image(data: Uint8Array): DskImage {
  const parsed = parseJvc(data);
  if (typeof parsed === 'string') throw new Error(parsed);
  return parsed;
}

/** The sector with ID `r` on cylinder `c`, side `h`. */
function sectorAt(img: DskImage, c: number, h: number, r: number) {
  const t = img.tracks[c]?.[h];
  const idx = t?.sectorMap.get(r);
  return idx === undefined ? undefined : t!.sectors[idx];
}

describe('coco JVC images', () => {
  it('reads a headerless image as 18 sectors of 256 bytes a track, numbered from 1, one side', () => {
    const img = image(sectors(35 * 18));
    expect(img.numTracks).toBe(35);
    expect(img.numSides).toBe(1);
    expect(img.tracks[0][0]!.sectors).toHaveLength(18);
    expect(sectorAt(img, 0, 0, 1)!.data[0]).toBe(0);
    expect(sectorAt(img, 0, 0, 18)!.data[0]).toBe(17);
    expect(sectorAt(img, 1, 0, 1)!.data[0]).toBe(18);
    expect(sectorAt(img, 34, 0, 18)!.data.length).toBe(256);
    expect(sectorAt(img, 0, 0, 0)).toBeUndefined();
  });

  it('a 1-byte header sets the sectors a track', () => {
    const img = image(withHeader([10], sectors(20)));
    expect(img.numTracks).toBe(2);
    expect(img.tracks[0][0]!.sectors).toHaveLength(10);
    expect(sectorAt(img, 1, 0, 1)!.data[0]).toBe(10);
  });

  it('a 2-byte header sets the sides: each track holds side 0 then side 1', () => {
    const img = image(withHeader([18, 2], sectors(4 * 18)));
    expect(img.numSides).toBe(2);
    expect(img.numTracks).toBe(2);
    expect(sectorAt(img, 0, 1, 1)!.data[0]).toBe(18);
    expect(sectorAt(img, 0, 1, 1)!.h).toBe(1);
    expect(sectorAt(img, 1, 0, 1)!.data[0]).toBe(36);
  });

  it('a 3-byte header sets the sector size code (0 = 128 bytes)', () => {
    const img = image(withHeader([18, 1, 0], sectors(36, 128)));
    expect(img.numTracks).toBe(2);
    expect(sectorAt(img, 0, 0, 1)!.data.length).toBe(128);
    expect(sectorAt(img, 0, 0, 1)!.n).toBe(0);
    expect(sectorAt(img, 1, 0, 2)!.data[0]).toBe(19);
  });

  it('a 4- or 5-byte header sets the first sector ID; a zero attribute flag is fine', () => {
    const img = image(withHeader([18, 1, 1, 0, 0], sectors(18)));
    expect(sectorAt(img, 0, 0, 0)!.data[0]).toBe(0);
    expect(sectorAt(img, 0, 0, 17)!.data[0]).toBe(17);
    expect(sectorAt(img, 0, 0, 18)).toBeUndefined();
  });

  it('refuses sector attribute bytes and impossible geometry', () => {
    expect(parseJvc(withHeader([18, 1, 1, 1, 1], sectors(18)))).toMatch(/attribute/);
    expect(parseJvc(withHeader([0], sectors(18)))).toMatch(/0 sectors/);
    expect(parseJvc(withHeader([18, 3], sectors(54)))).toMatch(/3 sides/);
  });

  it('an image cut short ends its last track early instead of inventing sectors', () => {
    const img = image(sectors(18 + 5));
    expect(img.numTracks).toBe(2);
    expect(img.tracks[1][0]!.sectors).toHaveLength(5);
    expect(sectorAt(img, 1, 0, 6)).toBeUndefined();
  });

  it('saves with the shortest header that carries a geometry, and reads back the same bytes', () => {
    const plain = sectors(35 * 18);
    expect(serializeJvc(image(plain))).toEqual(plain);
    const twoSided = withHeader([18, 2], sectors(40 * 2 * 18));
    expect(serializeJvc(image(twoSided))).toEqual(twoSided);
    const zeroBased = withHeader([18, 1, 1, 0], sectors(18));
    expect(serializeJvc(image(zeroBased))).toEqual(zeroBased);
    // A redundant default byte at the end is not kept.
    expect(serializeJvc(image(withHeader([18, 1, 1, 1, 0], sectors(18))))).toEqual(sectors(18));
  });

  it('a disk whose tracks differ is not JVC-shaped', () => {
    const img = image(sectors(2 * 18));
    img.tracks[1][0]!.sectors.pop();
    img.tracks[1][0]!.sectorMap.delete(18);
    expect(jvcLayout(img)).toBeNull();
  });
});

describe('coco VDK images', () => {
  function vdk(tracks: number, sides: number): Uint8Array {
    const header = [0x64, 0x6B, 12, 0, 0x10, 0x10, 0, 0, tracks, sides, 0, 0];
    return withHeader(header, sectors(tracks * sides * 18));
  }

  it('reads the track and side counts from the header and the sectors after it', () => {
    const data = vdk(3, 2);
    expect(detectCocoDisk(data)).toBe('vdk');
    const img = parseVdk(data);
    if (typeof img === 'string') throw new Error(img);
    expect(img.numTracks).toBe(3);
    expect(img.numSides).toBe(2);
    expect(sectorAt(img, 0, 1, 1)!.data[0]).toBe(18);
    expect(sectorAt(img, 2, 1, 18)!.data[0]).toBe((5 * 18 + 17) & 0xFF);
  });

  it('routes .dsk data with no VDK or DMK header to JVC', () => {
    expect(detectCocoDisk(sectors(35 * 18))).toBe('jvc');
    const parsed = parseCocoDisk(sectors(35 * 18));
    expect(typeof parsed).not.toBe('string');
  });
});

describe('coco formatted blank disk', () => {
  it('is 35 tracks of 18 $FF sectors, laid round each track at a skip factor of 4', () => {
    const img = formattedCocoDisk();
    expect(img.numTracks).toBe(35);
    expect(img.tracks[0][0]!.sectors.map((s) => s.r)).toEqual(
      [1, 12, 5, 16, 9, 2, 13, 6, 17, 10, 3, 14, 7, 18, 11, 4, 15, 8]);
    expect(serializeJvc(img)).toEqual(new Uint8Array(35 * 18 * 256).fill(0xFF));
  });

  it('the unformatted blank has no tracks at all', () => {
    expect(blankCocoDisk().tracks).toHaveLength(0);
  });
});

// ── The FD-500 board ────────────────────────────────────────────────────────

/** A 6809 on 64K of RAM with the FD-500 in $FF40-$FF5F, timed at the slow
 *  rate (2 half-cycles a CPU cycle). NMI goes to $3000. */
function bench(program: number[]) {
  const mem = new Uint8Array(0x10000);
  mem.set(program, 0x1000);
  mem[0xFFFE] = 0x10; mem[0xFFFF] = 0x00;
  mem[0xFFFC] = 0x30; mem[0xFFFD] = 0x00;
  // NMI handler: LDA $FF48 (status), then BRA *.
  mem.set([0xB6, 0xFF, 0x48, 0x20, 0xFE], 0x3000);
  const cpu = new MC6809();
  const fd = new CocoFd500(cpu);
  const clock = () => cpu.tStates * 2;
  cpu.read = (a) => (a >= 0xFF40 && a < 0xFF60 ? fd.read(a, clock()) : mem[a]);
  cpu.write = (a, v) => { if (a >= 0xFF40 && a < 0xFF60) fd.write(a, v, clock()); else mem[a] = v; };
  fd.reset();
  cpu.reset();
  return { cpu, fd, mem, clock };
}

/** A one-sided disk of `tracks` tracks, sector bytes `fill(i)`. */
function disk(fill: (i: number) => number): DskImage {
  const data = new Uint8Array(18 * 256);
  for (let i = 0; i < 256; i++) data[i] = fill(i);
  return image(data);
}

// LDS #$8000; LDX #$2000; LDA #$29; STA $FF40 (drive 0, motor, density);
// LDA #$01; STA $FF4A (sector 1); LDA #cmd; STA $FF48; LDA #$A9 (halt enable)
const SETUP = (cmd: number) => [
  0x10, 0xCE, 0x80, 0x00, 0x8E, 0x20, 0x00, 0x86, 0x29, 0xB7, 0xFF, 0x40,
  0x86, 0x01, 0xB7, 0xFF, 0x4A, 0x86, cmd, 0xB7, 0xFF, 0x48, 0x86, 0xA9,
];
// $1018: LDB $FF4B / STB ,X+ / STA $FF40 / BRA $1018 (Disk BASIC's $D881)
const READ_LOOP = [0xF6, 0xFF, 0x4B, 0xE7, 0x80, 0xB7, 0xFF, 0x40, 0x20, 0xF6];
// $1018: LDB ,X+ / STB $FF4B / STA $FF40 / BRA $1018 (Disk BASIC's $D86B)
const WRITE_LOOP = [0xE6, 0x80, 0xF7, 0xFF, 0x4B, 0xB7, 0xFF, 0x40, 0x20, 0xF6];

describe('coco FD-500 drive latch', () => {
  it('bits 0-2 select drives 0-2; bit 6 alone is drive 3, with another select it is side 1', () => {
    const { fd } = bench([]);
    const cases: [number, number, number][] = [
      [0x01, 0, 0], [0x02, 1, 0], [0x04, 2, 0], [0x40, 3, 0], [0x41, 0, 1], [0x42, 1, 1],
    ];
    for (const [v, drive, side] of cases) {
      fd.write(0xFF40, v, 0);
      expect(fd.selectedDrive).toBe(drive);
      expect(fd.fdc.currentDrive).toBe(drive);
      expect(fd.fdc.side).toBe(side);
    }
  });

  it('bit 3 runs the motor and bit 5 picks double density', () => {
    const { fd } = bench([]);
    fd.write(0xFF40, 0x29, 0);
    expect(fd.motorOn).toBe(true);
    expect(fd.fdc.singleDensity).toBe(false);
    fd.write(0xFF40, 0x01, 0);
    expect(fd.motorOn).toBe(false);
    expect(fd.fdc.singleDensity).toBe(true);
  });

  it('puts the 1793 track and sector registers at $FF49 and $FF4A', () => {
    const { fd } = bench([]);
    fd.write(0xFF49, 0x11, 0);
    fd.write(0xFF4A, 0x07, 0);
    expect(fd.fdc.trackReg).toBe(0x11);
    expect(fd.fdc.sectorReg).toBe(0x07);
    expect(fd.read(0xFF49, 0)).toBe(0x11);
    expect(fd.read(0xFF4A, 0)).toBe(0x07);
  });
});

describe('coco FD-500 HALT and NMI', () => {
  it('a read loop gets every byte, the last included, then NMI ends it', () => {
    const { cpu, fd, mem, clock } = bench([...SETUP(0x80), ...READ_LOOP]);
    fd.fdc.insertDisk(disk((i) => i ^ 0x5A), 0);
    let firstHalt: { x: number; b: number } | null = null;
    let haltedClocks = 0;
    for (let guard = 0; guard < 20000 && cpu.pc !== 0x3003; guard++) {
      const before = clock();
      if (cpu.halted) {
        firstHalt ??= { x: cpu.x, b: cpu.b };
      }
      const wasHalted = cpu.halted;
      cpu.step();
      if (wasHalted) haltedClocks += clock() - before;
      fd.tick(clock());
    }
    expect(cpu.pc).toBe(0x3003);
    const expected = Array.from({ length: 256 }, (_, i) => i ^ 0x5A);
    expect(Array.from(mem.subarray(0x2000, 0x2100))).toEqual(expected);
    // The CPU halts only once, after the last LDB, with that byte not yet stored.
    expect(firstHalt).toEqual({ x: 0x20FF, b: 0xFF ^ 0x5A });
    // It stays halted until INTRQ, two byte times after the last byte.
    expect(haltedClocks).toBeGreaterThanOrEqual(FD500_INTRQ_DELAY - 2);
    expect(haltedClocks).toBeLessThanOrEqual(FD500_INTRQ_DELAY + 2);
  });

  it('a write loop puts every byte on the disk, and the CPU is not left halted after the status read', () => {
    const program = [...SETUP(0xA0), ...WRITE_LOOP];
    const { cpu, fd, mem } = bench(program);
    const target = disk(() => 0x00);
    fd.fdc.insertDisk(target, 0);
    for (let i = 0; i < 256; i++) mem[0x2000 + i] = (i * 7) & 0xFF;
    let guard = 0;
    for (; guard < 20000 && cpu.pc !== 0x3003; guard++) { cpu.step(); fd.tick(cpu.tStates * 2); }
    expect(cpu.pc).toBe(0x3003);
    expect(Array.from(sectorAt(target, 0, 0, 1)!.data)).toEqual(Array.from({ length: 256 }, (_, i) => (i * 7) & 0xFF));
    // The loop wrote DSKREG with halt enable again while INTRQ was up: it did
    // not take, so the handler's status read (which drops INTRQ) leaves HALT off.
    for (let i = 0; i < 50; i++) { cpu.step(); fd.tick(cpu.tStates * 2); }
    expect(cpu.halted).toBe(false);
    expect(cpu.pc).toBe(0x3003);
  });

  it('INTRQ raises NMI only with DSKREG bit 5 set', () => {
    // RESTORE with DSKREG $01 (no density bit): the command completes, no NMI.
    const program = [0x10, 0xCE, 0x80, 0x00, 0x86, 0x01, 0xB7, 0xFF, 0x40,
      0x86, 0x03, 0xB7, 0xFF, 0x48, 0x12, 0x12, 0x12, 0x12, 0x20, 0xFE];
    const { cpu, fd } = bench(program);
    fd.fdc.insertDisk(disk(() => 0), 0);
    for (let i = 0; i < 400; i++) { cpu.step(); fd.tick(cpu.tStates * 2); }
    expect(cpu.pc).toBe(0x1012);
    expect(fd.intrq).toBe(true);
  });
});

// ── Disk Extended Color BASIC 1.1 ───────────────────────────────────────────

const CACHE = join(process.cwd(), 'mcp', '.cache', 'coco');
const romPath = (f: string): string => join(CACHE, f);
const romsAvailable = ['extbas11.rom', 'bas12.rom', 'disk11.rom'].every((f) => existsSync(romPath(f)));

function viewOf(values: Record<string, unknown>): SettingsView {
  return { get: <T>(key: string, def: T): T => (key in values ? values[key] as T : def) } as SettingsView;
}

/** A CoCo 2 with the disk controller (or without) from power-on. */
function bootDisk(fitted = true): CocoMachine {
  const m = new CocoMachine('coco2', null);
  for (const r of m.prepare(viewOf({ 'coco-fdc': fitted }))) r.apply(new Uint8Array(readFileSync(romPath('disk11.rom'))));
  const sys = new Uint8Array(0x4000);
  sys.set(readFileSync(romPath('extbas11.rom')), 0);
  sys.set(readFileSync(romPath('bas12.rom')), 0x2000);
  m.loadROM(sys);
  m.reset();
  for (let i = 0; i < 200; i++) m.tick();
  return m;
}

/** The BASIC program in memory: TXTTAB ($19) up to VARTAB ($1B). */
function programBytes(m: CocoMachine): number[] {
  const ram = m.memory.ram;
  const start = (ram[0x19] << 8) | ram[0x1A];
  const end = (ram[0x1B] << 8) | ram[0x1C];
  return Array.from(ram.subarray(start, end));
}

const lastLine = (m: CocoMachine): string => m.ocrScreenForMcp().split('\n').pop() ?? '';

/** Type one command and run until BASIC prints OK again. */
function command(m: CocoMachine, text: string, maxFrames = 1500): void {
  m.typeText(`${text}\n`);
  for (let i = 0; i < 4000 && m.pasteRemaining > 0; i++) m.tick();
  for (let i = 0; i < maxFrames && lastLine(m) !== 'OK'; i++) m.tick();
  for (let i = 0; i < 10; i++) m.tick();
}

describe.skipIf(!romsAvailable)('coco Disk Extended Color BASIC 1.1', () => {
  it('boots to the Disk BASIC banner with the controller in, and to Extended BASIC without it', () => {
    const disk = bootDisk(true);
    expect(disk.ocrScreenForMcp()).toMatch(/^DISK EXTENDED COLOR BASIC 1\.1/);
    disk.destroy();
    const plain = bootDisk(false);
    expect(plain.ocrScreenForMcp()).toMatch(/^EXTENDED COLOR BASIC 1\.1/);
    expect(plain.services.disks.drives).toHaveLength(0);
    expect(plain.memory.readByte(0xFF48)).toBe(0xFF);
    plain.destroy();
  });

  it('DSKINI0 formats a new disk exactly as the formatted blank has it', () => {
    const m = bootDisk();
    m.services.disks.insert('a', blankCocoDisk(), 'new.dsk');
    command(m, 'DSKINI0', 3000);
    const img = m.services.disks.image('a')!;
    expect(serializeJvc(img)).toEqual(serializeJvc(formattedCocoDisk()));
    for (let c = 0; c < 35; c++) {
      expect(img.tracks[c][0]!.sectors.map((s) => s.r)).toEqual(formattedCocoDisk().tracks[c][0]!.sectors.map((s) => s.r));
    }
    m.destroy();
  });

  it('SAVEs a program, lists it in DIR, and LOADs it byte for byte and RUNs it on a fresh machine', () => {
    const m = bootDisk();
    m.services.disks.insert('a', formattedCocoDisk(), 'work.dsk');
    command(m, '10 PRINT "DISK OK"');
    const program = programBytes(m);
    command(m, 'SAVE "HELLO"');
    command(m, 'DIR');
    expect(m.ocrScreenForMcp()).toMatch(/HELLO\s+BAS\s+0\s+B\s+1/);
    const saved = m.services.disks.save('a')!;
    expect(saved.name).toBe('work.dsk');
    expect(saved.data.length).toBe(35 * 18 * 256);
    // The directory's first entry (track 17, sector 3): the name, padded.
    const dir = (17 * 18 + 2) * 256;
    expect(new TextDecoder().decode(saved.data.subarray(dir, dir + 11))).toBe('HELLO   BAS');
    m.destroy();

    const fresh = bootDisk();
    const parsed = parseCocoDisk(saved.data);
    if (typeof parsed === 'string') throw new Error(parsed);
    fresh.services.disks.insert('a', parsed.image, 'work.dsk');
    command(fresh, 'LOAD "HELLO"');
    expect(programBytes(fresh)).toEqual(program);
    command(fresh, 'RUN');
    expect(fresh.ocrScreenForMcp().split('\n').slice(-2)).toEqual(['DISK OK', 'OK']);
    fresh.destroy();
  });

  it('SAVEM and LOADM move five sectors of memory exactly, every sector\'s last byte included', () => {
    const m = bootDisk();
    m.services.disks.insert('a', formattedCocoDisk(), 'work.dsk');
    const pattern = Array.from({ length: 0x500 }, (_, i) => (i * 13 + 7) & 0xFF);
    m.memory.ram.set(pattern, 0x5000);
    command(m, 'SAVEM "BLOCK",&H5000,&H54FF,&H5000');
    command(m, 'DIR');
    expect(m.ocrScreenForMcp()).toMatch(/BLOCK\s+BIN\s+2\s+B\s+1/);
    const saved = m.services.disks.save('a')!.data;
    m.destroy();

    const fresh = bootDisk();
    const parsed = parseCocoDisk(saved);
    if (typeof parsed === 'string') throw new Error(parsed);
    fresh.services.disks.insert('a', parsed.image, 'work.dsk');
    fresh.memory.ram.fill(0x00, 0x5000, 0x5500);
    command(fresh, 'LOADM "BLOCK"');
    expect(Array.from(fresh.memory.ram.subarray(0x5000, 0x5500))).toEqual(pattern);
    fresh.destroy();
  });

  it('reads drive 1 as DIR 1 sees it', () => {
    const m = bootDisk();
    m.services.disks.insert('a', formattedCocoDisk(), 'a.dsk');
    m.services.disks.insert('b', formattedCocoDisk(), 'b.dsk');
    command(m, '10 REM');
    command(m, 'SAVE "ONE:1"');
    command(m, 'DIR 1');
    expect(m.ocrScreenForMcp()).toMatch(/ONE\s+BAS/);
    command(m, 'DIR 0');
    const after = m.ocrScreenForMcp().split('DIR 0').pop()!;
    expect(after).not.toMatch(/ONE/);
    m.destroy();
  });

  it('refuses a Program Pak while the controller fills the port', () => {
    const m = bootDisk();
    expect(m.insertCartridge(new Uint8Array(0x2000), 'pak.ccc')).toBe(false);
    expect(m.memory.readByte(0xC000)).toBe(0x44); // still Disk BASIC's "DK"
    m.destroy();
  });

  it('a .cocostate snapshot carries the controller and its disks', async () => {
    const m = bootDisk();
    m.services.disks.insert('a', formattedCocoDisk(), 'work.dsk');
    command(m, '10 PRINT "SNAP"');
    command(m, 'SAVE "SNAP"');
    const state = await saveNativeState(COCO_STATE, m);
    const before = m.services.disks.save('a')!.data;
    m.destroy();

    const other = bootDisk();
    const decoded = await decodeNativeState(COCO_STATE, state);
    other.stop();
    other.loadState(decoded.body);
    expect(other.services.disks.save('a')!.data).toEqual(before);
    command(other, 'DIR');
    expect(other.ocrScreenForMcp()).toMatch(/SNAP\s+BAS/);
    other.destroy();

    const plain = bootDisk(false);
    plain.stop();
    const again = await decodeNativeState(COCO_STATE, state);
    expect(() => plain.loadState(again.body)).toThrow(/disk controller/);
    plain.destroy();
  });
});
