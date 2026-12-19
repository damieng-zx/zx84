/** Cartridge wiring from the DragonDOS schematic and
 * https://www.kernelcrash.com/blog/emulating-roms-and-floppy-disks-on-the-dragon-32/2021/09/26/
 * Disk layout from Dragon User's DOS directory notes and the Dragon Archive
 * VDK specification. All media here are disposable in-memory disks. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DragonMachine } from '@/machines/dragon/dragon-machine.ts';
import { dragonEntry } from '@/machines/dragon/descriptor.ts';
import { DRAGON_DOS_ROM } from '@/machines/dragon/dragondos.ts';
import { blankCocoDisk, parseVdk, serializeVdk } from '@/media/floppy/coco-disk.ts';
import { formattedDragonDisk } from '@/media/floppy/dragon-disk.ts';

let m: DragonMachine;
beforeEach(() => { m = new DragonMachine(); });
afterEach(() => m.destroy());

function fit() {
  m.loadDiskRom(new Uint8Array(8192));
  m.setFdcFitted(true);
}

describe('DragonDOS cartridge', () => {
  it('requires the 8 KiB controller ROM and takes the cartridge slot exclusively', async () => {
    expect(m.services.disks.drives).toHaveLength(0);
    expect(() => m.loadDiskRom(new Uint8Array(4096))).toThrow(/8 KiB/);
    m.insertCartridge(Uint8Array.of(0x42), 'game.rom');
    fit();
    expect(m.services.roms.cartridge).toBeNull();
    expect(m.memory.readByte(0xC000)).toBe(0);
    expect((await m.services.media.mount(Uint8Array.of(1), 'other.rom')).ok).toBe(false);
    m.setFdcFitted(false);
    expect(m.memory.readByte(0xC000)).toBe(0xFF);
    expect(m.services.disks.drives).toHaveLength(0);
  });

  it('maps the binary drive select onto 1–4 and the WD2797 side flag onto side 1', () => {
    fit();
    m.memory.writeByte(0xFF48, 0x27);
    expect(m.services.disks.drives.filter(d => d.motorOn).map(d => d.label)).toEqual(['Drive 4']);
    m.memory.writeByte(0xFF40, 0x8A);
    expect(m.dos.fdc.side).toBe(1);
  });

  it('routes DRQ to PIA1 CB1 and drops the request when the CPU takes the byte', () => {
    fit();
    m.services.disks.insert('a', formattedDragonDisk(), 'disk.vdk');
    m.memory.writeByte(0xFF23, 7); // rising edge, IRQ enabled
    m.memory.writeByte(0xFF48, 4);
    m.memory.writeByte(0xFF42, 1);
    m.memory.writeByte(0xFF40, 0x88);
    expect(m.dos.fdc.drq).toBe(false);
    m.dos.fdc.tick(60);
    expect(m.pia1.irq).toBe(true);
    m.memory.snapshot();
    expect(m.dos.fdc.drq).toBe(true);
    m.memory.readByte(0xFF22);
    m.memory.readByte(0xFF43);
    expect(m.dos.fdc.drq).toBe(false);
    m.dos.fdc.tick(60);
    expect(m.pia1.irq).toBe(true);
  });

  it('cancels silently on D0 but raises NMI on D8 with the interrupt gate open', () => {
    fit();
    m.cpu.nmiArmed = true;
    m.memory.writeByte(0xFF48, 0x24);
    m.memory.writeByte(0xFF40, 0xD0);
    m.dos.fdc.tick(100);
    expect(m.cpu.nmiPending).toBe(false);
    m.memory.writeByte(0xFF40, 0xD8);
    m.dos.fdc.tick(100);
    expect(m.cpu.nmiPending).toBe(true);
    m.memory.snapshot();
    expect(m.dos.fdc.interruptRequest).toBe(true);
    m.memory.readByte(0xFF40);
    expect(m.dos.fdc.interruptRequest).toBe(false);
  });

  it('preserves a mounted disk when a truncated image is rejected', async () => {
    fit();
    const old = formattedDragonDisk();
    m.services.disks.insert('a', old, 'original.vdk');
    const data = Uint8Array.of(0x64, 0x6B, 12, 0, 16, 16, 0, 0, 40, 1, 0, 0);
    expect((await m.services.media.mount(data, 'short.vdk')).ok).toBe(false);
    expect(m.services.disks.image('a')).toBe(old);
  });

  it('retains drive 4 and the write-protect flag across a native snapshot', async () => {
    fit();
    const disk = serializeVdk(formattedDragonDisk(), true);
    const { media, disks, snapshots } = m.services;
    expect((await media.mount(disk, 'archive.vdk', 'unit:3')).target).toBe('d');
    const saved = await snapshots.save('.dragonstate');
    disks.eject('d');
    disks.setWriteProtect('d', false);
    expect((await snapshots.apply(saved, 'archive.dragonstate')).ok).toBe(true);
    expect(disks.drives[3]).toMatchObject({ loaded: true, mediaName: 'archive.vdk', writeProtected: true });
    expect(disks.save('d')?.data[10]).toBe(1);
  });

  it('writes standard VDK geometry and both directory copies', () => {
    const disk = serializeVdk(formattedDragonDisk());
    expect(disk.length).toBe(184332);
    expect(Array.from(disk.slice(0, 12))).toEqual([100, 107, 12, 0, 16, 16, 0, 0, 40, 1, 0, 0]);
    for (const t of [16, 20]) {
      const dir = 12 + t * 4608;
      expect(Array.from(disk.slice(dir + 252, dir + 256))).toEqual([40, 18, 215, 237]);
      expect(disk[dir + 512]).toBe(0x89);
    }
  });

  it('stores both sides in cylinder order with the side changing first', () => {
    const bytes = new Uint8Array(12 + 4 * 4608);
    bytes.set([100, 107, 12, 0, 16, 16, 0, 0, 2, 2, 0, 0]);
    bytes[12 + 4608] = 42;
    bytes[12 + 9216] = 77;
    const disk = parseVdk(bytes);
    if (typeof disk === 'string') throw new Error(disk);
    expect(disk.tracks[0][1]?.sectors[0].data[0]).toBe(42);
    expect(disk.tracks[1][0]?.sectors[0].data[0]).toBe(77);
    expect(Buffer.compare(serializeVdk(disk), bytes)).toBe(0);
  });
});

const cachePath = (source: string) => join(process.cwd(), 'mcp', '.cache', new URL(source).pathname);
const basic = cachePath(dragonEntry.romSources()[0]);
const dos = cachePath(DRAGON_DOS_ROM);

function frames(n: number) {
  for (let i = 0; i < n; i++) m.tick();
}

function type(text: string, wait: number) {
  m.typeText(text + '\n');
  for (let i = 0; m.pasteRemaining && i < 2500; i++) m.tick();
  frames(wait);
}

describe.skipIf(!existsSync(basic) || !existsSync(dos))('DragonDOS 1.0 ROM', () => {
  beforeEach(() => {
    m.loadROM(readFileSync(basic));
    m.loadDiskRom(readFileSync(dos));
    m.setFdcFitted(true);
    frames(130);
  });

  it('formats an unformatted disk through WRITE TRACK and verifies every sector', () => {
    m.services.disks.insert('a', blankCocoDisk(), 'scratch.vdk');
    type('DSKINIT', 950);
    type('DIR', 150);
    // 40 tracks minus the directory and its backup, 18 sectors of 256 bytes.
    expect(m.ocrScreenForMcp()).toMatch(/DSKINIT\s+OK\s+DIR\s+175104 FREE BYTES/);
    expect(m.services.disks.image('a')?.numTracks).toBe(40);
  }, 20000);

  it('saves to drive 1, exports, cold boots and runs the file from drive 2', async () => {
    const { media, disks, inspect } = m.services;
    disks.insert('a', formattedDragonDisk(), 'scratch.vdk');
    type('10 PRINT "DRAGON"\n20 DIR:PRINT FREE(2)\nSAVE"TEST"', 180);
    expect(m.dos.fdc.isDirty(0)).toBe(true);
    const saved = disks.save('a')!;
    expect(saved.name).toBe('scratch.vdk');
    expect(m.dos.fdc.isDirty(0)).toBe(false);
    disks.eject('a');
    m.memory.ram.fill(0);
    m.reset();
    frames(130);
    expect((await media.mount(saved.data, saved.name, 'b')).ok).toBe(true);
    type('DIR 2', 140);
    expect(m.ocrScreenForMcp()).toMatch(/TEST +\.BAS +40\s+174848 FREE BYTES/);
    type('DRIVE 2\nLOAD"TEST"', 160);
    expect(inspect.basicListing()).toEqual([
      { lineNumber: 10, text: 'PRINT "DRAGON"' },
      { lineNumber: 20, text: 'DIR:PRINT FREE(2)' },
    ]);
    type('RUN', 160);
    expect(m.ocrScreenForMcp()).toMatch(/RUN\s+DRAGON\s+TEST +\.BAS[\s\S]+174848\s+OK/);
  }, 20000);
});
