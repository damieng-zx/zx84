/**
 * The CD 90-640 disk controller. What is expected here comes from its ROM (see
 * docs/plans/thomson.md) and the WD1770 data sheet: a turn of 200 ms, 32 or 64
 * microseconds a byte, 6, 12, 20 or 30 ms a step.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFrameIndicators, type MachineHost, type SettingsView } from '@/machines/machine.ts';
import { DiskInterface } from '@/machines/thomson/cd90-640.ts';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';
import { blankThomsonDisk, parseThomsonFd } from '@/media/floppy/thomson-disk.ts';
import { sameBytes } from './thomson-support.ts';

const BUSY = 1, DRQ = 2, INDEX = 2, LOST = 4, CRC_ERROR = 8, NOT_FOUND = 0x10, PROTECTED = 0x40;
const STATUS = 0x10, TRACK = 0x11, SECTOR = 0x12, DATA = 0x13, CONTROL = 0x18;
/** Logical drives as the ROM's table has them. */
const DRIVE_BITS = [0x02, 0x03, 0x04, 0x05];

/** Every sector filled with a byte of its own. */
function patterned(length: number, size: number, seed: number): Uint8Array {
  const data = new Uint8Array(length);
  for (let i = 0; i * size < length; i++) data.fill((i * 7 + seed) & 0xFF, i * size, (i + 1) * size);
  return data;
}

describe('CD 90-640', () => {
  let disk: DiskInterface, t: number;
  const status = () => disk.read(STATUS, t);
  const command = (value: number) => disk.write(STATUS, value, t);

  beforeEach(() => {
    disk = new DiskInterface();
    disk.reset();
    t = 0;
  });

  /** Wait for a command to end; returns the time it took. */
  function finish(limit = 3_000_000): number {
    const from = t;
    while (status() & BUSY) {
      t += 8;
      if (t - from > limit) throw new Error('the command never ended');
    }
    return t - from;
  }

  /** Take the bytes of a read as the ROM does, with the time each was asked for. */
  function readBytes(): { data: number[]; times: number[]; status: number } {
    const data: number[] = [], times: number[] = [];
    for (;;) {
      const s = status();
      if (s & DRQ) { times.push(t); data.push(disk.read(DATA, t)); }
      else if (!(s & BUSY)) return { data, times, status: s };
      t += 4;
    }
  }
  function readSector(r: number) {
    disk.write(SECTOR, r, t);
    command(0x88);
    return readBytes();
  }
  function feed(bytes: Iterable<number>, then?: number): number {
    let count = 0;
    const from = bytes[Symbol.iterator]();
    for (;;) {
      const s = status();
      if (s & DRQ) {
        const next = from.next();
        if (next.done && then === undefined) return count;
        disk.write(DATA, next.done ? then! : next.value, t);
        count++;
      } else if (!(s & BUSY)) return count;
      t += 4;
    }
  }

  function twoDrives(): void {
    // Two sides of 40 tracks in the first drive, one in the second.
    const first = blankThomsonDisk();
    first.fill(0x11, 0, 256); first.fill(0x22, 163_840, 163_840 + 256);
    disk.fdc.mount(parseThomsonFd(first), false, 0);
    const second = new Uint8Array(163_840); second.fill(0x33, 0, 256);
    disk.fdc.mount(parseThomsonFd(second), false, 1);
  }

  it('picks the drive and side, and reads back what was written', () => {
    expect([disk.drive, disk.side]).toEqual([-1, 0]);
    const seen = [...DRIVE_BITS, 0x06, 0x01].map((bits) => {
      disk.write(CONTROL, bits, t);
      return [disk.drive, disk.side, disk.read(CONTROL, t), disk.fdc.singleDensity];
    });
    expect(seen).toEqual([
      [0, 0, 2, false], [0, 1, 3, false], [1, 0, 4, false], [1, 1, 5, false], [0, 0, 6, false], [-1, 1, 1, false],
    ]);
    disk.write(CONTROL, 0x82, t);
    expect([disk.read(CONTROL, t), disk.peek(CONTROL), disk.fdc.singleDensity]).toEqual([0x82, 0x82, true]);
    disk.reset();
    expect([disk.read(CONTROL, 0), disk.drive, disk.fdc.singleDensity]).toEqual([0, -1, false]);
  });

  it('has nothing between its registers', () => {
    for (const at of [0x14, 0x17, 0x19, 0x1F, 0x20]) {
      disk.write(at, 0x12, t);
      expect([disk.read(at, t), disk.peek(at)]).toEqual([0xFF, 0xFF]);
    }
    expect(disk.control).toBe(0);
  });

  it('reads each side of each drive', () => {
    twoDrives();
    const first = DRIVE_BITS.slice(0, 3).map((bits) => {
      disk.write(CONTROL, bits, t);
      command(0x00); finish();
      return readSector(1).data[0];
    });
    expect(first).toEqual([0x11, 0x22, 0x33]);
    disk.write(CONTROL, DRIVE_BITS[3], t);
    expect(readSector(1).status & NOT_FOUND).toBe(NOT_FOUND);
  });

  it('gives a byte every 32 microseconds in double density and 64 in single', () => {
    for (const [length, size, control, gap] of [[163_840, 256, 0x02, 32], [81_920, 128, 0x82, 64]]) {
      disk.fdc.mount(parseThomsonFd(patterned(length, size, 5)));
      disk.write(CONTROL, control, t);
      const { data, times, status: end } = readSector(3);
      expect(data).toEqual(new Array(size).fill(2 * 7 + 5));
      expect(end & 0x7F).toBe(0);
      expect((times[size - 1] - times[0]) / (size - 1)).toBeCloseTo(gap, 0);
    }
  });

  it('goes on reading while the other drive\'s disk is changed', () => {
    twoDrives();
    disk.write(CONTROL, 0x02, t);
    disk.write(SECTOR, 1, t); command(0x88);
    while (!(status() & DRQ)) t += 4;
    disk.fdc.mount(null, false, 1);
    expect(readBytes().data).toEqual(new Array(256).fill(0x11));
  });

  it('cannot find a sector of the other density', () => {
    disk.fdc.mount(parseThomsonFd(new Uint8Array(81_920)));
    disk.write(CONTROL, 0x02, t);
    expect(readSector(1)).toMatchObject({ data: [], status: expect.any(Number) });
    expect(status() & NOT_FOUND).toBe(NOT_FOUND);
    disk.write(CONTROL, 0x82, t);
    expect(readSector(1).data.length).toBe(128);
  });

  describe('index pulse', () => {
    /** When it rises and falls over five turns. */
    function edges(): { up: number[]; down: number[] } {
      const up: number[] = [], down: number[] = [];
      let before = status() & INDEX;
      for (const end = t + 1_000_000; t < end; t += 50) {
        const now = status() & INDEX;
        if (now !== before) (now ? up : down).push(t);
        before = now;
      }
      return { up, down };
    }

    it('comes every 200 ms while the disk turns, and has gone 20 ms later', () => {
      twoDrives();
      disk.write(CONTROL, 0x02, t);
      command(0x10); t += 100; command(0xD0);
      const { up, down } = edges();
      expect(up.length).toBeGreaterThanOrEqual(4);
      up.slice(1).forEach((at, i) => expect(Math.abs(at - up[i] - 200_000)).toBeLessThanOrEqual(50));
      const fall = down.find((at) => at > up[0])!;
      expect(fall - up[0]).toBeGreaterThan(1_000);
      expect(fall - up[0]).toBeLessThan(20_000);
    });

    it('does not come without a disk, a drive or a turning motor', () => {
      disk.write(CONTROL, 0x02, t);
      command(0x10); t += 100; command(0xD0);
      expect(edges().up).toEqual([]);
      twoDrives();
      disk.write(CONTROL, 0x00, t);
      expect(edges().up).toEqual([]);
      disk.write(CONTROL, 0x02, t);
      t += 10_000_000;
      expect(edges().up).toEqual([]);
    });

    it('is not in a drive that is not plugged in, and nor is track 0', () => {
      twoDrives();
      disk.fdc.connected[1] = false;
      for (const [bits, there] of [[0x02, true], [0x04, false]] as const) {
        disk.write(CONTROL, bits, t);
        command(0x00); finish();
        expect((status() & 4) !== 0).toBe(there);
        expect(edges().up.length > 0).toBe(there);
      }
    });
  });

  it('ends READ ADDRESS by itself, with the track in the sector register', () => {
    disk.fdc.mount(parseThomsonFd(new Uint8Array(163_840)));
    disk.write(CONTROL, 0x02, t);
    disk.write(DATA, 17, t); command(0x10); finish();
    command(0xC0);
    // Up to a turn to find one, and six bytes that nobody takes.
    expect(finish()).toBeLessThan(410_000);
    expect(status() & (BUSY | NOT_FOUND | CRC_ERROR | LOST)).toBe(LOST);
    expect(disk.read(SECTOR, t)).toBe(17);
  });

  it('steps at 6, 12, 20 or 30 ms', () => {
    disk.fdc.mount(parseThomsonFd(new Uint8Array(163_840)));
    disk.write(CONTROL, 0x02, t);
    [6, 12, 20, 30].forEach((ms, rate) => {
      command(0x08); finish();
      disk.write(DATA, 10, t);
      command(0x18 | rate);
      expect(Math.abs(finish() - 10_000 * ms)).toBeLessThan(200);
      expect(disk.read(TRACK, t)).toBe(10);
    });
  });

  describe('writing', () => {
    beforeEach(() => {
      disk.fdc.mount(parseThomsonFd(patterned(163_840, 256, 0)));
      disk.write(CONTROL, 0x02, t);
    });
    const sectorOf = (track: number, r: number) =>
      disk.fdc.getDiskImage(0)!.tracks[track][0]!.sectors.find((s) => s.r === r)!;

    it('puts a sector on the disk', () => {
      const bytes = Array.from({ length: 256 }, (_, i) => i ^ 0x5A);
      disk.write(SECTOR, 9, t);
      command(0xA8);
      expect(feed(bytes)).toBe(256);
      expect(status() & 0x7F).toBe(0);
      expect(disk.fdc.isDirty(0)).toBe(true);
      expect(readSector(9).data).toEqual(bytes);
      expect(readSector(8).data).toEqual(new Array(256).fill(49));
    });

    it('mends a sector that had a CRC error', () => {
      Object.assign(sectorOf(0, 9), { st1: 0x20, st2: 0x20 });
      expect(readSector(9).status & CRC_ERROR).toBe(CRC_ERROR);
      command(0xA8);
      feed(new Uint8Array(256));
      expect(readSector(9).status & CRC_ERROR).toBe(0);
    });

    it('shows a protected disk at once, and leaves it alone', () => {
      disk.fdc.setProtected(0, true);
      disk.write(SECTOR, 9, t);
      command(0xA8);
      // The ROM looks after two short waits.
      t += 100;
      expect(status() & (PROTECTED | DRQ)).toBe(PROTECTED);
      expect(disk.fdc.isDirty(0)).toBe(false);
    });

    it('changes nothing when the ROM starts one only to look for the tab', () => {
      disk.write(SECTOR, 9, t);
      command(0xA8); t += 100;
      expect(status() & PROTECTED).toBe(0);
      command(0xD0); t += 1_000_000;
      expect(status() & BUSY).toBe(0);
      expect(disk.fdc.isDirty(0)).toBe(false);
      expect([...sectorOf(0, 9).data]).toEqual(new Array(256).fill(56));
    });
  });

  describe('formatting', () => {
    /** A track as the ROM's own table has it, each density with its marks and gaps. */
    function* layout(single: boolean, track: number, order: readonly number[]): Generator<number> {
      const run = function* (n: number, b: number) { for (let i = 0; i < n; i++) yield b; };
      yield* run(single ? 16 : 30, single ? 0xFF : 0x4E);
      for (const r of order) {
        yield* run(single ? 6 : 12, 0);
        if (!single) yield* run(3, 0xF5);
        yield* [0xFE, track, 0, r, single ? 0 : 1, 0xF7];
        yield* run(single ? 11 : 22, single ? 0xFF : 0x4E);
        yield* run(single ? 6 : 12, 0);
        if (!single) yield* run(3, 0xF5);
        yield 0xFB;
        yield* run(single ? 128 : 256, 0xE5);
        yield 0xF7;
        yield* run(single ? 12 : 44, single ? 0xFF : 0x4E);
      }
    }
    const ORDER = [1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15, 4, 8, 12, 16];

    it.each([[false, 0x02, 256, 'mfm'], [true, 0x82, 128, 'fm']] as const)(
      'lays down 16 sectors in one turn (single density: %s)', (single, control, size, encoding) => {
        disk.fdc.mount(parseThomsonFd(patterned(163_840, 256, 0)));
        disk.write(CONTROL, control, t);
        command(0x58); finish();
        // Not at the index hole, or the wait for it would not show.
        t += 50_000;
        expect(status() & INDEX).toBe(0);
        const from = t;
        command(0xF8);
        // The ROM goes on feeding the last gap until the command ends.
        feed(layout(single, 1, ORDER), single ? 0xFF : 0x4E);
        // From the next index hole to the one after.
        expect(t - from).toBeGreaterThan(200_000);
        expect(t - from).toBeLessThan(401_000);
        // The last byte goes down as the hole comes round.
        command(0xD0); t += 80;
        expect(status() & INDEX).toBe(INDEX);
        const track = disk.fdc.getDiskImage(0)!.tracks[1][0]!;
        expect(track.encoding).toBe(encoding);
        expect(track.sectors.map((s) => s.r)).toEqual(ORDER);
        expect(track.sectors.every((s) => s.c === 1 && s.data.length === size && s.data.every((b) => b === 0xE5))).toBe(true);
        expect([disk.fdc.takeFormattedUnit(), disk.fdc.takeFormattedUnit()]).toEqual([0, -1]);
        expect(readSector(16).data.length).toBe(size);
      });

    it('does nothing to a protected disk', () => {
      disk.fdc.mount(parseThomsonFd(patterned(163_840, 256, 0)));
      disk.fdc.setProtected(0, true);
      disk.write(CONTROL, 0x02, t);
      command(0xF8);
      expect(feed(layout(false, 0, ORDER), 0x4E)).toBeLessThanOrEqual(1);
      expect(status() & PROTECTED).toBe(PROTECTED);
      expect(disk.fdc.takeFormattedUnit()).toBe(-1);
    });
  });
});

/** Not the controller's ROM, but of its size. */
const ROM = Uint8Array.from({ length: 1984 }, (_, i) => (i * 5 + 1) & 0xFF);
type Settings = Record<string, unknown>;
const view = (settings: Settings): SettingsView => ({
  get: <T,>(key: string, fallback: T): T => (key in settings ? settings[key] as T : fallback),
});
/** A host that stores a setting and applies the whole set again, as the shell does. */
function hostFor(m: Mo5Machine | To770Machine, settings: Settings) {
  const kept = new Map<string, { data: Uint8Array; name: string }>();
  const host = {
    setStatus: () => {},
    setFlagSetting: (key: string, on: boolean) => { settings[key] = on; m.applySettings(view(settings)); },
    setDriveCount: vi.fn(),
    persistMedia: (key: string, data: Uint8Array, name: string) => { kept.set(key, { data, name }); },
    restoreMedia: (key: string) => Promise.resolve(kept.get(key) ?? null),
  };
  m.attachHost(host as unknown as MachineHost);
  return { host, kept };
}

describe.each([
  ['MO5', () => new Mo5Machine(), 0xA000], ['TO7/70', () => new To770Machine(), 0xE000],
] as const)('%s disk drives', (_name, create, base) => {
  const machines: (Mo5Machine | To770Machine)[] = [];
  const make = () => { const made = create(); machines.push(made); return made; };
  /** As the shell builds one with the drives switched on. */
  function fitted(settings: Settings = {}, rom: Uint8Array = ROM) {
    const m = make();
    const all: Settings = { 'thomson-disk': true, ...settings };
    m.applySettings(view(all));
    for (const request of m.prepare(view(all))) if (request.failId === 'cd90-640') request.apply(rom);
    m.reset();
    return { m, all };
  }
  afterEach(() => { for (const m of machines.splice(0)) m.destroy(); });

  it('are out unless asked for, with nothing at their addresses', () => {
    const m = make();
    m.applySettings(view({}));
    expect(m.prepare(view({}))).toEqual([]);
    m.memory.writeByte(base + 0x7D8, 0x02);
    for (const at of [0, 0x7BF, 0x7D0, 0x7D3, 0x7D8]) expect(m.memory.readByte(base + at)).toBe(0xFF);
    expect(m.services.disks.drives).toEqual([]);
    expect(m.services.media.accepts().some(({ ext }) => ext === '.fd')).toBe(false);
  });

  it('put their ROM and registers in the address space, at the next power-up', () => {
    const { m } = fitted();
    expect([0, 1, 0x7BF].map((at) => m.memory.readByte(base + at))).toEqual([1, 6, (0x7BF * 5 + 1) & 0xFF]);
    m.memory.writeByte(base + 0x7D8, 0x83);
    expect([m.memory.readByte(base + 0x7D8), m.memory.peekByte(base + 0x7D8)]).toEqual([0x83, 0x83]);
    m.memory.writeByte(base + 0x7D2, 9);
    expect(m.memory.readByte(base + 0x7D2)).toBe(9);
    expect(m.memory.readByte(base + 0x7D9)).toBe(0xFF);
    expect(m.memory.readByte(base + 0x800)).toBe(m.memory.romBase === base + 0x800 ? m.memory.rom[0] : 0xFF);
    m.reset();
    expect(m.memory.readByte(base + 0x7D8)).toBe(0);
    m.applySettings(view({}));
    expect(m.memory.readByte(base)).toBe(0xFF);
  });

  it('are not there until their ROM is, and are kept through other settings', () => {
    const m = make();
    const all = { 'thomson-disk': true };
    m.applySettings(view(all));
    expect(m.memory.readByte(base)).toBe(0xFF);
    expect(m.services.disks.drives).toEqual([]);
    m.loadDiskRom(ROM);
    m.memory.writeByte(base + 0x7D8, 0x02);
    m.applySettings(view({ ...all, volume: 10 }));
    expect(m.memory.readByte(base + 0x7D8)).toBe(0x02);
    expect(() => m.loadDiskRom(new Uint8Array(100))).toThrow('1984');
  });

  it('take a ROM kept from an earlier session', async () => {
    const m = make(), settings: Settings = { 'thomson-disk': true };
    const { kept } = hostFor(m, settings);
    m.applySettings(view(settings));
    await m.restorePersisted();
    expect(m.disk.present).toBe(false);
    kept.set('thomson-cd90-640-rom', { data: ROM, name: 'cd90-640.rom' });
    await m.restorePersisted();
    expect(m.memory.readByte(base + 1)).toBe(6);
  });

  it('say what is wrong with a disk that does not go in', async () => {
    const bare = make();
    const disk = new Uint8Array(163_840);
    expect((await bare.services.media.mount(disk, 'a.fd')).message).toContain('Fit the disk drives');
    const { m } = fitted({ 'drive-count:thomson': 1 });
    expect(m.services.disks.drives.length).toBe(1);
    expect((await m.services.media.mount(disk, 'a.fd', 'unit:1')).message).toContain('not fitted');
    expect((await m.services.media.mount(disk.subarray(1), 'a.fd')).message).toContain('163,839 bytes');
    expect((await m.services.media.mount(disk, 'a.sap')).message).toContain('not a .sap');
    expect(m.services.disks.drives[0].loaded).toBe(false);
  });

  it('take a disk each, and save them as they came', async () => {
    const { m } = fitted();
    const first = blankThomsonDisk(), second = patterned(81_920, 128, 3);
    expect(await m.services.media.mount(first, 'dir/one.fd', 'unit:0')).toMatchObject({ ok: true, target: 'a' });
    expect(await m.services.media.mount(second, 'two.FD', 'unit:1')).toMatchObject({ ok: true, target: 'b' });
    expect(m.services.disks.drives.map((d) => [d.label, d.mediaName, d.loaded, d.dirty]))
      .toEqual([['Drives 0 and 1', 'one.fd', true, false], ['Drives 2 and 3', 'two.FD', true, false]]);
    const one = m.services.disks.save('a')!, two = m.services.disks.save('b')!;
    expect([one.name, sameBytes(one.data, first), two.name, sameBytes(two.data, second)]).toEqual(['one.fd', true, 'two.fd', true]);
    m.services.disks.insert('a', first, 'one.fd', true);
    const dirty = () => m.services.disks.drives.map((d) => d.dirty);
    expect(dirty()).toEqual([true, false]);
    m.services.disks.save('a');
    expect(dirty()).toEqual([false, false]);
    m.services.disks.eject('a');
    expect(m.services.disks.save('a')).toBeNull();
    expect(m.services.disks.save('b')).not.toBeNull();
  });

  it('save as a .sap or .hfe what a .fd cannot hold, and read it back', async () => {
    const { m } = fitted();
    await m.services.media.mount(patterned(163_840, 256, 1), 'a.fd');
    const image = m.services.disks.image('a')!;
    image.tracks[2][0]!.sectors[0].st2 = 0x40;
    const sap = m.services.disks.save('a')!;
    expect(sap.name).toBe('a.sap');
    expect((await m.services.media.mount(sap.data, sap.name)).ok).toBe(true);
    const again = m.services.disks.save('a')!;
    expect([again.name, sameBytes(again.data, sap.data)]).toEqual(['a.sap', true]);
    m.services.disks.image('a')!.tracks[5][0]!.sectors.pop();
    const hfe = m.services.disks.save('a')!;
    expect(hfe.name).toBe('a.hfe');
    expect((await m.services.media.mount(hfe.data, hfe.name)).ok).toBe(true);
    const back = m.services.disks.image('a')!;
    expect([back.tracks[5][0]!.sectors.length, back.tracks[6][0]!.sectors.length]).toEqual([15, 16]);
    expect(back.tracks[0][0]!.sectors.find((s) => s.r === 2)!.data).toEqual(new Uint8Array(256).fill(8));
  });

  it('keep the write-protect switches as they were left', () => {
    const { m } = fitted({ 'write-protect-b': true });
    expect(m.services.disks.drives.map((d) => d.writeProtected)).toEqual([false, true]);
    m.services.disks.insert('b', blankThomsonDisk(), 'x.fd');
    m.services.disks.eject('b');
    expect(m.services.disks.drives[1].writeProtected).toBe(true);
  });

  it('light their lamps, and make their sound, for the drive that is turning', () => {
    const { m } = fitted();
    m.services.disks.insert('b', blankThomsonDisk(), 'x.fd');
    const out = createFrameIndicators();
    const sample = () => { m.services.probe.sample(out); return [out.driveLed[0], out.driveLed[1], out.floppySlot, out.floppyMotor]; };
    expect(sample()).toEqual([0, 0, 0, false]);
    m.memory.writeByte(base + 0x7D8, 0x04);
    m.memory.writeByte(base + 0x7D0, 0x08);
    expect(sample()).toEqual([0, 1, 1, true]);
    expect(m.services.disks.drives.map((d) => d.motorOn)).toEqual([false, true]);
    expect(out.disk).toBeGreaterThan(0);
    m.disk.fdc.advanceTo(m.cpu.tStates + 100_000);
    m.memory.writeByte(base + 0x7D0, 0x88);
    expect(sample()).toEqual([0, 2, 1, true]);
    m.memory.writeByte(base + 0x7D0, 0xD0);
    m.memory.writeByte(base + 0x7D0, 0xA8);
    expect(sample()).toEqual([0, 3, 1, true]);
    expect(m.chips().find(({ name }) => name === 'disk')!.dump()).toContain('drive 2 (side 0 of the second drive)');
  });

  it('stop turning ten turns after the last command, with nothing looking at them', () => {
    const { m } = fitted();
    m.services.disks.insert('a', blankThomsonDisk(), 'x.fd');
    // BRA to itself, so that the CPU stays out of the I/O page.
    const at = base === 0xA000 ? 0x2200 : 0x6200;
    m.memory.writeByte(at, 0x20); m.memory.writeByte(at + 1, 0xFE);
    m.cpu.pc = at;
    m.memory.writeByte(base + 0x7D8, 0x02);
    m.memory.writeByte(base + 0x7D0, 0x08);
    m.runUntil(80);
    expect(m.services.disks.drives[0].motorOn).toBe(true);
    m.runUntil(50);
    expect(m.services.disks.drives[0].motorOn).toBe(false);
  });

  it('refuse a snapshot saved with another controller ROM', async () => {
    const { m: a } = fitted(), { m: b, all } = fitted({}, ROM.map((v) => v ^ 1));
    hostFor(b, all);
    const result = await b.services.snapshots.apply(await a.services.snapshots.save('.thomsonstate'), 'x.thomsonstate');
    expect(result.ok).toBe(false);
    expect(result.message).toContain('another disk controller ROM');
  });

  it('go on through a snapshot in the middle of a sector', async () => {
    const { m: a } = fitted();
    a.services.disks.insert('b', patterned(163_840, 256, 9), 'mid.fd');
    a.services.disks.setWriteProtect('a', true);
    const read = (m: Mo5Machine | To770Machine, count: number) => {
      const got: number[] = [];
      let at = m.disk.fdc.time;
      while (got.length < count) {
        at += 4;
        if (m.disk.read(STATUS, at) & DRQ) got.push(m.disk.read(DATA, at));
      }
      return got;
    };
    a.memory.writeByte(base + 0x7D8, 0x04);
    a.memory.writeByte(base + 0x7D2, 6);
    a.memory.writeByte(base + 0x7D0, 0x88);
    expect(read(a, 100)).toEqual(new Array(100).fill(44));
    const state = await a.services.snapshots.save('.thomsonstate');

    const settings: Settings = { 'drive-count:thomson': 1 };
    const b = make();
    b.applySettings(view(settings));
    b.prepare(view(settings));
    b.loadDiskRom(ROM);
    const { host } = hostFor(b, settings);
    expect((await b.services.snapshots.apply(state, 'x.thomsonstate')).ok).toBe(true);
    expect(settings['thomson-disk']).toBe(true);
    expect(host.setDriveCount).toHaveBeenCalledWith(2);
    expect(b.services.disks.drives.map((d) => [d.loaded, d.mediaName, d.writeProtected]))
      .toEqual([[false, '', true], [true, 'mid.fd', false]]);
    expect(b.memory.peekByte(base + 0x7D8)).toBe(0x04);
    expect(read(b, 156)).toEqual(new Array(156).fill(44));
    expect(b.disk.read(STATUS, b.disk.fdc.time + 64) & 0x7F).toBe(0);
  });

  it('are taken out by a snapshot saved without them', async () => {
    const plain = make();
    plain.applySettings(view({}));
    const { m, all } = fitted();
    hostFor(m, all);
    expect(await m.services.snapshots.restoreSync!(plain.services.snapshots.saveSync!()!)).toBe(true);
    expect([m.disk.present, all['thomson-disk']]).toEqual([false, false]);
  });

  it('are asked for by a snapshot, which changes nothing without their ROM', async () => {
    const { m: a } = fitted();
    const b = make();
    b.applySettings(view({ 'thomson-game-extension': false }));
    const result = await b.services.snapshots.apply(await a.services.snapshots.save('.thomsonstate'), 'x.thomsonstate');
    expect(result.ok).toBe(false);
    expect(result.message).toContain('cd90-640.rom');
    expect(b.gameFitted).toBe(false);
  });
});
