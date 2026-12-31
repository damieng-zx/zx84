/**
 * TI's disk controller card: its CRU bits, the controller behind its inverted bus,
 * and the way it holds the CPU for each byte. Then, where the free ROMs have been
 * fetched, the driver laid over the card's own.
 */

import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';
import { ti99Entry } from '@/machines/ti99/descriptor.ts';
import { readTi99Disk } from '@/machines/ti99/services/disks.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';
import { blankTiDisk, serializeTiDisk } from '@/media/floppy/ti-disk.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';

const createTi99 = await ti99Entry.load();

const DISK_ROM = 'mcp/.cache/ti99/libre99-disk-dsr.bin';
/** The card's CRU bits, from >1100. */
const CRU = 0x880;
const ROM = 0, MOTOR = 1, WAIT = 2, HEAD = 3, DSK1 = 4, DSK2 = 5, SIDE = 7;
const STATUS = 0x5FF0, DATA = 0x5FF6, COMMAND = 0x5FF8, TRACK_OUT = 0x5FFA, SECTOR_OUT = 0x5FFC, DATA_OUT = 0x5FFE;
const NOT_READY = 0x80, PROTECTED = 0x40, NOT_FOUND = 0x10, LOST = 0x04, BUSY = 0x01;

function console99(rom: Uint8Array = Uint8Array.from([0xAA, 0x01, 0x12, 0x34])): Ti99Machine {
  const m = createTi99('ti99-4a', null, 'us') as Ti99Machine;
  const image = new Uint8Array(0x8000);
  image.set([0x83, 0xE0, 0x01, 0x00]);
  image.set([0x10, 0xFF], 0x100); // JMP $
  m.loadROM(image);
  m.disk.loadRom(rom);
  m.setDisk(true);
  m.setExpansion(true);
  m.reset();
  return m;
}
const cru = (m: Ti99Machine, bit: number, on: 0 | 1): void => m.cpu.cruOut(CRU + bit, on);
/** The registers through the bus as a program sees them, turned the right way up. */
const read = (m: Ti99Machine, port: number): number => ~(m.cpu.readWord(port) >> 8) & 0xFF;
const write = (m: Ti99Machine, port: number, value: number): void => m.cpu.writeWord(port, (~value & 0xFF) << 8);

/** Two sides of nine sectors by 40, each filled with a byte of its own place. */
function patterned(): DskImage {
  const data = new Uint8Array(720 * 256);
  for (let s = 0; s < 720; s++) data.fill(s * 7 + 3, s * 256, s * 256 + 256);
  return readTi99Disk(data) as DskImage;
}
describe('turbo while loading', () => {
  const settings = (over: Record<string, unknown>) =>
    ({ get: (key: string, fallback: unknown) => ({ 'ti99-disk': true, ...over })[key] ?? fallback }) as SettingsView;
  const look = (m: Ti99Machine): boolean => { read(m, STATUS); m.tick(); return m.loadingTurbo; };
  const withDisk = (over = {}): Ti99Machine => {
    const m = console99();
    m.applySettings(settings(over));
    m.disk.fdc.insertDisk(patterned(), 0);
    cru(m, ROM, 1);
    cru(m, DSK1, 1);
    return m;
  };

  it('is on while a program uses the disk, and for a moment after', () => {
    const m = withDisk();
    m.tick();
    expect(m.loadingTurbo).toBe(false);
    expect(look(m)).toBe(true);
    for (let i = 0; i < 24; i++) m.tick();
    expect(m.loadingTurbo).toBe(true);
    for (let i = 0; i < 3; i++) m.tick();
    expect(m.loadingTurbo).toBe(false);
  });
  it('stays off when the user has turned it off', () => {
    expect(look(withDisk({ 'tape-turbo-load': false }))).toBe(false);
  });
  it('is not kept on by a program looking at a drive with no disk', () => {
    const m = withDisk();
    m.disk.fdc.ejectDisk(0);
    expect([look(m), look(m)]).toEqual([false, false]);
  });
  it('ends with a reset', () => {
    const m = withDisk();
    look(m);
    m.reset();
    expect(m.loadingTurbo).toBe(false);
  });
});

function ready(m = console99(), drive = DSK1): Ti99Machine {
  for (const bit of [ROM, HEAD, drive]) cru(m, bit, 1);
  cru(m, MOTOR, 0);
  cru(m, MOTOR, 1);
  return m;
}
function finish(m: Ti99Machine): number {
  for (let i = 0; i < 200_000; i++) {
    const status = read(m, STATUS);
    if (!(status & BUSY)) return status;
    m.cpu.tStates += 50;
  }
  throw new Error('the command never ended');
}
function seek(m: Ti99Machine, track: number): number {
  write(m, DATA_OUT, track);
  write(m, COMMAND, 0x1E);
  return finish(m);
}

describe('the card', () => {
  it('its ROM is there only while CRU bit 0 is set', () => {
    const m = console99();
    expect(m.cpu.readWord(0x4002)).toBe(0);
    cru(m, ROM, 1);
    expect(m.cpu.readWord(0x4002)).toBe(0x1234);
    cru(m, ROM, 0);
    expect(m.cpu.readWord(0x4002)).toBe(0);
  });

  it('nothing answers when it is not fitted', () => {
    const m = console99();
    m.setDisk(false);
    cru(m, ROM, 1);
    expect(m.cpu.readWord(0x4002)).toBe(0);
    expect(m.services.disks!.drives).toHaveLength(0);
  });

  it('registers are inverted, and at even addresses only', () => {
    const m = ready();
    write(m, TRACK_OUT, 0x12);
    write(m, SECTOR_OUT, 0x05);
    expect(m.cpu.readWord(0x5FF2)).toBe(0xEDFF);
    expect(m.cpu.readWord(0x5FF4)).toBe(0xFAFF);
  });

  it('CRU bits read back the side, one always 0 and one always 1', () => {
    const m = console99();
    const bits = (): number[] => [5, 6, 7].map(b => m.cpu.cruIn(CRU + b));
    expect(bits()).toEqual([0, 1, 0]);
    cru(m, SIDE, 1);
    expect(bits()).toEqual([0, 1, 1]);
  });

  it('the motor runs for 4.23 seconds from a rising edge, not from the level', () => {
    const m = console99();
    const off = (): number => m.cpu.cruIn(CRU + 4);
    expect(off()).toBe(1);
    cru(m, MOTOR, 1);
    m.cpu.tStates += 4.2 * 3e6;
    cru(m, MOTOR, 1);
    expect(off()).toBe(0);
    m.cpu.tStates += 0.1 * 3e6;
    expect(off()).toBe(1);
  });
});

describe('reading and writing', () => {
  it('the CPU is held for each byte, at 64 microseconds a byte', () => {
    const m = ready();
    m.services.disks!.insert('a', patterned(), 'x.dsk');
    expect(seek(m, 3) & (NOT_FOUND | NOT_READY)).toBe(0);
    cru(m, WAIT, 1);
    write(m, SECTOR_OUT, 4);
    write(m, COMMAND, 0x88);
    const first = read(m, DATA);
    const from = m.cpu.tStates;
    const rest = Array.from({ length: 255 }, () => read(m, DATA));
    // Sector 3 x 9 + 4 = 31: 31 x 7 + 3 = 220.
    expect(new Set([first, ...rest])).toEqual(new Set([220]));
    const perByte = (m.cpu.tStates - from) / 255 / 3;
    expect(perByte).toBeGreaterThan(63);
    expect(perByte).toBeLessThan(66);
    expect(finish(m) & (NOT_FOUND | LOST)).toBe(0);
  });

  it('the second side is the CRU bit’s', () => {
    const m = ready();
    m.services.disks!.insert('a', patterned(), 'x.dsk');
    seek(m, 0);
    cru(m, SIDE, 1);
    cru(m, WAIT, 1);
    write(m, SECTOR_OUT, 8);
    write(m, COMMAND, 0x88);
    // The last sector of the disk, 719: 719 x 7 + 3 = 5036 = 19 x 256 + 172.
    expect(read(m, DATA)).toBe(172);
  });

  it('a protected disk is not written', () => {
    const m = ready();
    m.services.disks!.insert('a', patterned(), 'x.dsk');
    m.services.disks!.setWriteProtect('a', true);
    seek(m, 0);
    write(m, COMMAND, 0xA8);
    expect(finish(m) & PROTECTED).toBe(PROTECTED);
  });

  it('an empty drive lets the CPU go', () => {
    const m = ready();
    cru(m, WAIT, 1);
    write(m, COMMAND, 0x88);
    read(m, DATA);
    expect(read(m, STATUS) & NOT_READY).toBe(NOT_READY);
    expect(m.cpu.tStates).toBeLessThan(5 * 3e6);
  });
});

describe('the drives', () => {
  it('take a double-density disk for what it is', () => {
    expect(readTi99Disk(new Uint8Array(1440 * 256))).toMatch(/double-density/);
    // A name that is also TeleDisk's signature, "TD".
    expect(readTi99Disk(blankTiDisk(1, 'TD GAMES'))).toMatchObject({ numTracks: 40 });
  });

  it('are saved as a sector dump under the disk’s own name', () => {
    const m = console99();
    m.services.disks!.insert('b', patterned(), 'My disk.dsk');
    const saved = m.services.disks!.save('b')!;
    expect([saved.name, saved.data.length]).toEqual(['My disk.dsk', 720 * 256]);
  });

  it('a disk mounted with no controller asks for one, and goes in with it', async () => {
    const asked: unknown[] = [];
    const m = createTi99('ti99-4a', null, 'us') as Ti99Machine;
    m.host = {
      setFlagSetting: (key: string, value: boolean) => { asked.push([key, value]); },
      requestModel: async (model: string) => { asked.push(model); return true; },
    } as unknown as MachineHost;
    const r = await m.services.media.mount(blankTiDisk(), 'new.dsk');
    expect(r).toMatchObject({ ok: true, replay: true });
    expect(asked).toEqual([['ti99-disk', true], 'ti99-4a']);
  });
});

const have = existsSync(DISK_ROM);
describe.skipIf(!have)('the driver laid over Libre99’s ROM', () => {
  const ABS = 0x4A, SUBERR = 0x50, DRIVE = 0x4C, DMA = 0x4E;
  const BUFFER = 0x1000;

  /** Call `entry` in the card's ROM, and return what became of it: EQ, and the
   *  error byte at >8350. A subprogram skips the word after the call. */
  function call(m: Ti99Machine, entry: number): { eq: boolean; error: number; seconds: number } {
    const code = [
      0x02E0, 0x83E0,            // LWPI >83E0
      0x020C, 0x1100, 0x1D00,    // LI   R12,>1100; SBO 0
      0x06A0, entry,             // BL   @entry
      0x1000,                    // NOP
      0x02C0, 0xC800, 0xA0FE,    // STST R0; MOV R0,@>A0FE
      0x0720, 0xA0FC, 0x10FF,    // SETO @>A0FC; JMP $
    ];
    m.cpu.writeWord(0xA0FC, 0);
    code.forEach((w, i) => m.cpu.writeWord(0xA000 + 2 * i, w));
    m.cpu.pc = 0xA000;
    m.cpu.st &= 0xFFF0; // no interrupts
    const start = m.cpu.tStates;
    while (m.cpu.readWord(0xA0FC) === 0) {
      if (m.cpu.tStates - start > 120 * 3e6) throw new Error('it never came back');
      m.cpu.step();
    }
    return { eq: (m.cpu.readWord(0xA0FE) & 0x2000) !== 0, error: m.memory.pad[SUBERR], seconds: (m.cpu.tStates - start) / 3e6 };
  }
  function sector(m: Ti99Machine, drive: number, abs: number, dma: number): void {
    m.memory.pad.set([abs >> 8, abs & 0xFF, drive], ABS);
    m.memory.pad.set([dma >> 8, dma & 0xFF], DMA);
  }
  const RDSEC = 0x41BC, WRSEC = 0x41F4, FORMAT = 0x5E92;
  const disk99 = (): Ti99Machine => console99(new Uint8Array(readFileSync(DISK_ROM)));

  it('reads any sector, first time, with the head of each drive in another place', () => {
    const m = disk99();
    m.services.disks!.insert('a', patterned(), 'a.dsk');
    m.services.disks!.insert('b', patterned(), 'b.dsk');
    for (const [drive, abs] of [[1, 0], [1, 359], [2, 360], [1, 719], [2, 5], [1, 200]]) {
      sector(m, drive, abs, BUFFER);
      const done = call(m, RDSEC);
      expect(done.eq, `sector ${abs}`).toBe(true);
      // Two turns of the disk at the most: the CPU never waits for the motor to stop.
      expect(done.seconds, `sector ${abs}`).toBeLessThan(0.4);
      expect(m.vdp.vram.slice(BUFFER, BUFFER + 256), `sector ${abs}`).toEqual(new Uint8Array(256).fill(abs * 7 + 3));
    }
  });

  it('writes one sector and leaves the others alone', () => {
    const m = disk99();
    m.services.disks!.insert('b', patterned(), 'b.dsk');
    const want = serializeTiDisk(patterned())!;
    for (let i = 0; i < 256; i++) m.vdp.vram[BUFFER + i] = i;
    want.set(m.vdp.vram.subarray(BUFFER, BUFFER + 256), 365 * 256);
    sector(m, 2, 365, BUFFER);
    expect(call(m, WRSEC).eq).toBe(true);
    expect(m.services.disks!.save('b')!.data).toEqual(want);
  });

  it('comes back with an error from an empty drive and a missing sector', () => {
    const m = disk99();
    sector(m, 1, 0, BUFFER);
    expect(call(m, RDSEC).eq).toBe(false);
    m.services.disks!.insert('a', readTi99Disk(blankTiDisk(1)) as DskImage, 'one side.dsk');
    sector(m, 1, 400, BUFFER);
    expect(call(m, RDSEC).eq).toBe(false);
  });

  it('formats both sides, and says how many sectors there are', () => {
    const m = disk99();
    m.services.disks!.insert('a', patterned(), 'a.dsk');
    // Drive 1, 40 tracks, single density, two sides.
    m.memory.pad.set([1, 40], DRIVE);
    m.memory.pad.set([1, 2], SUBERR);
    const done = call(m, FORMAT);
    expect(done.error).toBe(0);
    // 80 tracks at five turns a second take 16 seconds.
    expect(done.seconds).toBeLessThan(20);
    expect((m.memory.pad[ABS] << 8) | m.memory.pad[ABS + 1]).toBe(720);
    const disk = m.services.disks!.image('a') as DskImage;
    expect([disk.tracks.length, disk.numSides]).toEqual([40, 2]);
    expect([...disk.tracks[39][1]!.sectorMap.keys()].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(serializeTiDisk(disk)!.every(b => b === 0xE5)).toBe(true);
  });

  // Whole files, as the Disk Manager copies them: subprograms >14 and >15.
  const FILE_IN = 0x5CA2, FILE_OUT = 0x5D62;
  const NAME = 0x0F00, BLOCK = 0x10;
  function file(m: Ti99Machine, entry: number, name: string, count: number, block: number[]): number {
    m.vdp.vram.set(new TextEncoder().encode(name.padEnd(10)), NAME);
    m.memory.pad.set([1, count, NAME >> 8, NAME & 0xFF, BLOCK, 0], DRIVE);
    m.memory.pad.set(block, BLOCK);
    return call(m, entry).error;
  }
  /** Make a program of `sectors` sectors, each full of `fill`. */
  function make(m: Ti99Machine, name: string, sectors: number, fill: number): number {
    const error = file(m, FILE_OUT, name, 0, [0, 0, sectors >> 8, sectors & 0xFF, 0x01, 0, 0x42, 0, 0, 0]);
    if (error) return error;
    m.vdp.vram.fill(fill, BUFFER, BUFFER + 256);
    for (let s = 0; s < sectors; s++) {
      const e = file(m, FILE_OUT, name, 1, [BUFFER >> 8, BUFFER & 0xFF, s >> 8, s & 0xFF]);
      if (e) return e;
    }
    return 0;
  }
  /** What the disk holds, from the layout TI documents, and which sectors its map has as used. */
  function contents(m: Ti99Machine): { files: Record<string, number[]>; used: number[] } {
    const d = m.services.disks!.save('a')!.data;
    const word = (at: number): number => (d[at] << 8) | d[at + 1];
    const files: Record<string, number[]> = {};
    for (let i = 256; word(i) !== 0; i += 2) {
      const at = word(i) * 256;
      const list = [word(i)];
      let have = 0;
      for (let c = at + 0x1C; have < word(at + 0x0E); c += 3) {
        const first = d[c] | ((d[c + 1] & 0x0F) << 8);
        const last = (d[c + 1] >> 4) | (d[c + 2] << 4);
        for (let s = first; have <= last; s++, have++) list.push(s);
      }
      files[new TextDecoder().decode(d.subarray(at, at + 10)).trim()] = list;
    }
    const total = word(0x0A);
    return { files, used: Array.from({ length: total }, (_, s) => s).filter(s => d[0x38 + (s >> 3)] & (1 << (s & 7))) };
  }
  /** Every sector in use belongs to one file, or is the disk's own. */
  function consistent(m: Ti99Machine): Record<string, number[]> {
    const { files, used } = contents(m);
    expect([0, 1, ...Object.values(files).flat()].sort((a, b) => a - b)).toEqual(used);
    return files;
  }
  function withBlank(): Ti99Machine {
    const m = disk99();
    m.services.disks!.insert('a', readTi99Disk(blankTiDisk(1)) as DskImage, 'a.dsk');
    return m;
  }

  it('makes files, in order of name, and reads them back', () => {
    const m = withBlank();
    expect(make(m, 'ZEBRA', 3, 0x5A)).toBe(0);
    expect(make(m, 'APPLE', 20, 0xA5)).toBe(0);
    const files = consistent(m);
    expect(Object.keys(files)).toEqual(['APPLE', 'ZEBRA']);
    expect([files.APPLE.length, files.ZEBRA.length]).toEqual([21, 4]);
    // No sectors asked for: its details, then as many as there are.
    expect(file(m, FILE_IN, 'APPLE', 0, [0, 0])).toBe(0);
    expect([...m.memory.pad.subarray(BLOCK + 2, BLOCK + 7)]).toEqual([0, 20, 0x01, 0, 0x42]);
    expect(file(m, FILE_IN, 'ZEBRA', 9, [BUFFER >> 8, 0, 0, 1])).toBe(0);
    expect(m.memory.pad[DRIVE + 1]).toBe(2);
    expect(m.vdp.vram.slice(BUFFER, BUFFER + 512)).toEqual(new Uint8Array(512).fill(0x5A));
  });

  it('a file made again gives back the sectors it had', () => {
    const m = withBlank();
    make(m, 'ONE', 30, 1);
    make(m, 'TWO', 4, 2);
    expect(make(m, 'ONE', 2, 3)).toBe(0);
    const files = consistent(m);
    expect([Object.keys(files), files.ONE.length, files.TWO.length]).toEqual([['ONE', 'TWO'], 3, 5]);
  });

  it('a file with no room is not made, and one that was there is left empty', () => {
    const m = withBlank();
    // 360 sectors less the disk's 2: a file of 300 and its descriptor leave 57.
    expect(file(m, FILE_OUT, 'BIG', 0, [0, 0, 300 >> 8, 300 & 0xFF, 1, 0, 0, 0, 0, 0])).toBe(0);
    expect(file(m, FILE_OUT, 'MORE', 0, [0, 0, 0, 57, 1, 0, 0, 0, 0, 0])).not.toBe(0);
    expect(Object.keys(consistent(m))).toEqual(['BIG']);
    expect(file(m, FILE_OUT, 'MORE', 0, [0, 0, 0, 56, 1, 0, 0, 0, 0, 0])).toBe(0);
    expect(contents(m).used).toHaveLength(360);
    expect(file(m, FILE_OUT, 'MORE', 0, [0, 0, 0, 57, 1, 0, 0, 0, 0, 0])).not.toBe(0);
    expect(consistent(m).MORE).toHaveLength(1);
  });

  // The device's own entry, with a PAB in video memory as TI's manual lays one out.
  const DEVICE = 0x430A, PAB = 0x0800, LOAD = 5, NAME_AT = 10;
  /** Load a program into the buffer; returns the error in the PAB, from 0 to 7. */
  function load(m: Ti99Machine, name: string, nameInPad = true): number {
    const device = name.split('.')[0];
    const rest = PAB + NAME_AT + device.length;
    m.vdp.vram.set([LOAD, 0, BUFFER >> 8, BUFFER & 0xFF, 0, 0, 1, 0, 0, name.length], PAB);
    m.vdp.vram.set(new TextEncoder().encode(name), PAB + NAME_AT);
    // What the console leaves: the device's name and length, and where the rest starts.
    m.memory.pad.set(nameInPad ? new TextEncoder().encode(device.padEnd(8)) : new Uint8Array(8), 0x4A);
    m.memory.pad.set([0, device.length, rest >> 8, rest & 0xFF], 0x54);
    m.vdp.vram.fill(0, BUFFER, BUFFER + 256);
    call(m, DEVICE);
    return m.vdp.vram[PAB + 1] >> 5;
  }

  it('a disk is found by its name, however long the two names are', () => {
    const m = disk99();
    const put = (id: string, volume: string): void =>
      m.services.disks!.insert(id, readTi99Disk(blankTiDisk(1, volume)) as DskImage, `${id}.dsk`);
    put('a', 'WORKDISK/2');
    expect(make(m, 'PROGRAM/10', 1, 0x5A)).toBe(0);
    // Into the second drive, so that the first is not simply assumed.
    m.services.disks!.insert('b', m.services.disks!.image('a') as DskImage, 'b.dsk');
    put('a', 'WORK');
    const read = (name: string): [number, number] => [load(m, name), m.vdp.vram[BUFFER]];
    expect(read('DSK2.PROGRAM/10')).toEqual([0, 0x5A]);
    expect(read('DSK.WORKDISK/2.PROGRAM/10')).toEqual([0, 0x5A]);
    // Not there: the file, then the disk, then no file named at all.
    expect(read('DSK.WORK.PROGRAM/10')[0]).not.toBe(0);
    expect(read('DSK.WORKDISK.PROGRAM/10')).toEqual([7, 0]);
    expect(read('DSK.WORK')[0]).not.toBe(0);
  });

  it('a program that finds the device by itself need not leave its name at >834A', () => {
    // TI's manual asks only for the length at >8354 and the address after the name at >8356.
    const m = disk99();
    m.services.disks!.insert('a', readTi99Disk(blankTiDisk(1, 'ONE')) as DskImage, 'a.dsk');
    expect(make(m, 'PROGRAM', 1, 0x5A)).toBe(0);
    m.services.disks!.insert('b', m.services.disks!.image('a') as DskImage, 'b.dsk');
    m.services.disks!.insert('a', readTi99Disk(blankTiDisk(1, 'TWO')) as DskImage, 'a.dsk');
    expect(load(m, 'DSK2.PROGRAM', false)).toBe(0);
    expect(m.vdp.vram[BUFFER]).toBe(0x5A);
    expect(load(m, 'DSK1.PROGRAM', false)).not.toBe(0);
  });

  it('a file that is not there is not read', () => {
    expect(file(withBlank(), FILE_IN, 'NOBODY', 1, [BUFFER >> 8, 0, 0, 0])).not.toBe(0);
  });
});

const view = (settings: Record<string, unknown>): SettingsView =>
  ({ get: <T,>(key: string, fallback: T): T => (settings[key] ?? fallback) as T });

describe('snapshots', () => {
  it('carry the disks, and the head where it was', async () => {
    const a = ready(console99(), DSK2);
    a.services.disks!.insert('b', patterned(), 'Two.dsk');
    seek(a, 17);
    const file = await a.services.snapshots!.save('ti99state');
    const b = console99();
    b.applySettings(view({ 'ti99-disk': true, 'ti99-32k': true }));
    const r = await b.services.snapshots!.apply(file, 'x.ti99state');
    expect(r.ok, r.message).toBe(true);
    expect(b.services.disks!.drives.map(d => [d.label, d.mediaName])).toEqual([['DSK1', ''], ['DSK2', 'Two.dsk'], ['DSK3', '']]);
    expect(read(b, 0x5FF2)).toBe(17);
    cru(b, WAIT, 1);
    write(b, SECTOR_OUT, 0);
    write(b, COMMAND, 0x88);
    // Sector 153: 153 x 7 + 3 = 1074 = 4 x 256 + 50.
    expect(read(b, DATA)).toBe(50);
  });
});
