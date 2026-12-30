/**
 * The SF-7000 on the SC-3000, driven by a start-up ROM written for the test in the
 * way the real one has to work: polled transfers on the uPD765A's interrupt line,
 * ended with terminal count, then the ROM switched out from over the RAM.
 */

import { describe, expect, it } from 'vitest';
import type { SettingsView } from '@/machines/machine.ts';
import { Sg1000Machine } from '@/machines/sg1000/sg1000-machine.ts';
import { blankSf7, isSf7Image, parseSf7, serializeSf7 } from '@/media/floppy/sf7-disk.ts';
import { encodeHFE } from '@/media/floppy/hfe.ts';
import { IDLE, machineWith, rom } from './helpers.ts';

const BOOT = rom(0x2000, {
  0x0000: [
    0xF3, 0x31, 0x00, 0xF0,                                           // DI : LD SP,F000
    0x21, 0x00, 0x00, 0x11, 0x00, 0x00, 0x01, 0x00, 0x20, 0xED, 0xB0, // LDIR the ROM onto itself
    0x3E, 0x90, 0xD3, 0xE7,                                           // 8255: A in, B and C out; motor on
    0x21, 0x80, 0x00, 0x06, 0x05, 0xCD, 0x60, 0x00,                   // SPECIFY, RECALIBRATE
    0xDB, 0xE4, 0x0F, 0x30, 0xFB,                                     // wait for the interrupt line
    0x06, 0x01, 0xCD, 0x60, 0x00, 0xDB, 0xE1, 0xDB, 0xE1,             // SENSE INTERRUPT STATUS
    0x06, 0x09, 0xCD, 0x60, 0x00,                                     // READ DATA from sector 1
    0x21, 0x00, 0xFF, 0x06, 0x00,                                     // 256 bytes to FF00
    0xDB, 0xE4, 0x0F, 0x30, 0xFB, 0xDB, 0xE1, 0x77, 0x23, 0x10, 0xF5,
    0x3E, 0x05, 0xD3, 0xE7, 0x3D, 0xD3, 0xE7,                         // terminal count on and off
    0x06, 0x07, 0x21, 0x00, 0xE0, 0xDB, 0xE1, 0x77, 0x23, 0x10, 0xFA, // the results to E000
    0x3E, 0x0D, 0xD3, 0xE7, 0xC3, 0x00, 0xFF,                         // ROM out : JP FF00
  ],
  // Send B bytes from HL when the controller asks for them.
  0x0060: [0xDB, 0xE0, 0xE6, 0xC0, 0xFE, 0x80, 0x20, 0xF8, 0x7E, 0xD3, 0xE1, 0x23, 0x10, 0xF2, 0xC9],
  0x0080: [0x03, 0xDF, 0x03, 0x07, 0x00, 0x08, 0x46, 0x00, 0x00, 0x00, 0x01, 0x01, 0x10, 0x1B, 0xFF],
});

/** LD A,5A : LD (0000),A : JR $ in sector 1. */
function systemDisk(): Uint8Array {
  const disk = blankSf7();
  disk.set([0x3E, 0x5A, 0x32, 0x00, 0x00, 0x18, 0xFE], 0);
  return disk;
}

const view = (values: Record<string, unknown>): SettingsView => ({
  get: <T>(key: string, fallback: T): T => (key in values ? values[key] as T : fallback),
});

/** An SC-3000 with the SF-7000 in its slot, reset and not running. */
function fitted(image: Uint8Array = BOOT): Sg1000Machine {
  const m = new Sg1000Machine('sc3000-pal');
  m.start = async () => {};
  for (const request of m.prepare(view({ 'sc3000-sf7000': true }))) request.apply(image);
  m.reset();
  return m;
}

describe('SF-7000', () => {
  it('starts from the disk in its drive', async () => {
    const m = fitted();
    expect((await m.services.media.mount(systemDisk(), 'sys.sf7')).ok).toBe(true);
    for (let i = 0; i < 5; i++) m.tick();           // copying 8K takes over two fields
    expect(m.memory.readByte(0x0000)).toBe(0x5A);
    expect(m.memory.readByte(0x0001)).toBe(0x31);   // the copy of the ROM, in RAM
    expect(m.cpu.pc).toBe(0xFF05);
    // ST0-ST2 clean: terminal count ended it, one sector on.
    expect([...m.memory.readBlock(0xE000, 7)]).toEqual([0, 0, 0, 0, 0, 2, 1]);
  });

  it('has its ROM twice over 0000-3FFF, and RAM under it and everywhere else', () => {
    const m = fitted();
    expect(m.memory.readByte(0x2000)).toBe(0xF3);
    expect(m.memory.readByte(0x4000)).toBe(0x00);
    m.memory.writeByte(0x0000, 0x77);
    m.memory.writeByte(0xC000, 0x11);
    m.memory.writeByte(0xC800, 0x22);               // not the SC-3000's 2K, repeated
    expect(m.memory.readByte(0x0000)).toBe(0xF3);
    expect(m.memory.readByte(0xC000)).toBe(0x11);
    m.cpu.portOut(0xE7, 0x90);
    expect(m.memory.readByte(0x0000)).toBe(0xF3);
    m.cpu.portOut(0xE7, 0x0D);                      // C6 on
    expect(m.memory.readByte(0x0000)).toBe(0x77);
    m.cpu.portOut(0xE7, 0x0C);
    expect(m.memory.readByte(0x0000)).toBe(0xF3);
    m.reset();
    expect(m.memory.readByte(0xC000)).toBe(0);
  });

  it('sees the index hole five times a second while a disk turns', () => {
    const m = fitted();
    m.cpu.portOut(0xE7, 0x90);                      // motor on, no disk
    const pulses = (): number => {
      let n = 0, was = 0;
      const from = m.cpu.tStates;
      for (let t = 0; t < 3_579_545; t += 1000) {
        m.cpu.tStates = from + t;
        const now = m.cpu.portIn(0xE4) & 4;
        if (now && !was) n++;
        was = now;
      }
      return n;
    };
    expect(pulses()).toBe(0);
    m.services.disks!.insert('a', parseSf7(systemDisk()), 'x');
    expect(pulses()).toBeGreaterThanOrEqual(5);
    m.cpu.portOut(0xE7, 0x03);                      // motor off
    expect(m.sf7000.motorOn).toBe(false);
    expect(pulses()).toBe(0);
  });

  it('has nothing in its printer and serial sockets', () => {
    const m = fitted();
    expect(m.cpu.portIn(0xE4) & 0x03).toBe(0x02);   // printer busy, no disk interrupt
    m.cpu.portOut(0xE9, 0x4E); m.cpu.portOut(0xE9, 0x05);
    expect(m.cpu.portIn(0xE9)).toBe(0x05);          // transmitter empty, nothing received
    m.cpu.portOut(0xE8, 0x41);
    expect(m.cpu.portIn(0xE9) & 0x01).toBe(0);      // never clear to send
  });

  it('resets the disk controller from port C bit 3', () => {
    const m = fitted();
    m.cpu.portOut(0xE7, 0x90);
    m.cpu.portOut(0xE1, 0x46);                      // part of a command
    expect(m.cpu.portIn(0xE0)).toBe(0x90);
    m.cpu.portOut(0xE7, 0x07); m.cpu.portOut(0xE7, 0x06);
    expect(m.cpu.portIn(0xE0)).toBe(0x80);
    expect(m.sf7000.motorOn).toBe(true);
  });

  it('takes the place of the cartridge, and gives it back', async () => {
    const m = fitted();
    const media = m.services.media;
    expect(m.services.roms.cartridge).toBeNull();
    expect((await media.mount(rom(0x2000, { 0: IDLE }), 'game.sg')).message).toMatch(/SF-7000 is in the cartridge slot/);
    m.loadROM(rom(0x8000, { 0: IDLE }));            // BASIC has nowhere to go
    expect(m.memory.cartridgeRom).toBeNull();
    m.prepare(view({}));
    expect(m.services.disks!.drives).toEqual([]);
    expect((await media.mount(rom(0x2000, { 0: IDLE }), 'game.sg')).ok).toBe(true);
    expect((await media.mount(systemDisk(), 'sys.sf7')).message).toMatch(/Fit the SF-7000/);
  });

  it('is an ordinary SC-3000 while its ROM is missing, and the console never has one', () => {
    const m = new Sg1000Machine('sc3000');
    expect(m.prepare(view({ 'sc3000-sf7000': true }))).toHaveLength(1);
    expect(m.services.roms.cartridge).not.toBeNull();
    expect(new Sg1000Machine('sg1000').prepare(view({ 'sc3000-sf7000': true }))).toEqual([]);
    expect(machineWith(null).services.disks).toBeNull();
  });

  it('goes into a snapshot with its disk, stopped in the middle of a sector', async () => {
    const a = fitted();
    a.services.disks!.insert('a', parseSf7(systemDisk()), 'sys.sf7');
    while (a.cpu.pc !== 0x003A || a.cpu.h !== 0xFF || a.cpu.l !== 0x64) a.cpu.step();
    const saved = a.services.snapshots.saveSync();
    const withDisk = await a.services.snapshots.save('.sgstate');

    const b = fitted();
    expect((await b.services.snapshots.apply(withDisk, 'x.sgstate')).ok).toBe(true);
    expect(b.services.disks!.drives[0]).toMatchObject({ loaded: true, mediaName: 'sys.sf7' });
    for (let i = 0; i < 2; i++) b.tick();
    expect(b.memory.readByte(0x0000)).toBe(0x5A);
    expect([...b.memory.readBlock(0xE000, 7)]).toEqual([0, 0, 0, 0, 0, 2, 1]);

    // After a refresh the app puts the disk back itself.
    const c = fitted();
    expect(await c.services.snapshots.restoreSync(saved)).toBe(true);
    expect(c.services.disks!.drives[0].loaded).toBe(false);
  });

  it('refuses a snapshot from a machine without one, and the other way', async () => {
    const plain = machineWith(rom(0x2000, { 0: IDLE }), 'sc3000-pal');
    plain.start = async () => {};
    const without = await plain.services.snapshots.save('.sgstate');
    const m = fitted();
    const withOne = await m.services.snapshots.save('.sgstate');
    expect((await m.services.snapshots.apply(without, 'x.sgstate')).message).toMatch(/without the SF-7000/);
    expect((await plain.services.snapshots.apply(withOne, 'x.sgstate')).message).toMatch(/with the SF-7000/);
  });
});

describe('.sf7 disks', () => {
  /** Every sector different. */
  const patterned = (): Uint8Array => blankSf7().map((_, i) => (i >> 8) * 7 + i);

  it('puts track 1 sector 1 after the sixteen of track 0', () => {
    const data = patterned();
    const image = parseSf7(data);
    const track = image.tracks[20][0]!;
    expect(track.sectors.map(s => s.r)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
    expect(image.tracks[1][0]!.sectors[0].data).toEqual(data.slice(4096, 4352));
    expect(serializeSf7(image)).toEqual(data);
  });

  it('makes a new disk as Disk BASIC formats one', () => {
    // Read back from a disk that UTILITY's F command had just formatted.
    const disk = blankSf7();
    const track = 20 * 16 * 256;
    const used = (from: number, to: number): number[] =>
      Array.from(disk.subarray(from, to), (b, i) => (b === 0xFF ? -1 : i)).filter(i => i >= 0);
    expect(used(0, track)).toEqual([]);
    expect(disk.subarray(track, track + 12 * 256).every(b => b === 0)).toBe(true);
    for (const sector of [12, 13, 14, 15]) {
      const at = track + sector * 256;
      expect(used(at, at + 256)).toEqual([80, 81, 82, 83]);
      expect(Array.from(disk.subarray(at + 80, at + 84))).toEqual([0xFE, 0xFE, 0xFE, 0xFE]);
    }
    expect(used(track + 16 * 256, disk.length)).toEqual([]);
  });

  it('refuses a file of any other size', () => {
    expect(() => parseSf7(new Uint8Array(163_839))).toThrow(/163840/);
  });

  it('saves a written disk as .sf7, and one with an odd sector as something that keeps it', () => {
    const m = fitted();
    const disks = m.services.disks!;
    disks.insert('a', parseSf7(patterned()), 'mine.sf7');
    m.sf7000.fdc.getDiskImage(0)!.tracks[39][0]!.sectors[15].data.fill(0x99);
    const saved = disks.save('a')!;
    expect(saved.name).toBe('mine.sf7');
    expect(saved.data.subarray(-256).every(b => b === 0x99)).toBe(true);

    const image = parseSf7(patterned());
    image.tracks[3][0]!.sectors[2].st2 = 0x40;      // a deleted data mark
    expect(isSf7Image(image)).toBe(false);
    disks.insert('a', image, 'odd.sf7');
    expect(disks.save('a')!.name).toBe('odd.dsk');
  });

  it('reads the same disk from a bitstream', () => {
    const data = patterned();
    expect(serializeSf7(parseSf7(encodeHFE(parseSf7(data))))).toEqual(data);
  });
});
