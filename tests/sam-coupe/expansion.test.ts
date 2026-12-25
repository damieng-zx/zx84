import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzip } from '@/media/zip.ts';
import { describe, expect, it, vi } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';
import { crc32 } from '@/machines/shared/state-io.ts';

function configure(m: SamCoupeMachine, on: boolean) {
  m.applySettings({ get: <T>(key: string, fallback: T) => key === 'sam-one-meg' ? on as T : fallback });
}

function board() {
  const m = new SamCoupeMachine('sam-coupe', null, 256);
  configure(m, true);
  m.reset();
  return m;
}

describe('SAM One Meg external memory', () => {
  it('latches independent C and D selections before enabling the upper 32 KiB', () => {
    const m = board();
    const mem = m.memory;
    mem.writeByte(0x8000, 0x11);
    mem.writeByte(0xffff, 0x22);
    writePort(m, 0x3480, 0x7f, 0);
    writePort(m, 0xab81, 0x42, 0);
    expect(mem.readByte(0x8000)).toBe(0x11);
    writePort(m, 0xfb, 0x80, 0);
    mem.writeByte(0x8000, 0x33);
    mem.writeByte(0xffff, 0x44);
    writePort(m, 0x80, 0x42, 0);
    expect(mem.readByte(0xbfff)).toBe(0x44);
    writePort(m, 0x81, 0x7f, 0);
    expect(mem.readByte(0xc000)).toBe(0x33);
    expect(mem.readByte(0xbfff)).toBe(0x44);
    writePort(m, 0xfb, 0, 0);
    expect(mem.readByte(0x8000)).toBe(0x11);
    expect(mem.readByte(0xffff)).toBe(0x22);
  });

  it('leaves missing units and missing internal pages disconnected', () => {
    const m = board();
    const mem = m.memory;
    mem.page(0x20, 0x80);
    writePort(m, 0x81, 0x42, 0);
    mem.writeByte(0xc000, 0x42);
    for (const unit of [0x02, 0x82, 0xc2]) {
      writePort(m, 0x80, unit, 0);
      mem.writeByte(0x8000, 0x12);
      expect(mem.readByte(0x8000)).toBe(255);
      expect(mem.readByte(0xc000)).toBe(0x42);
    }
    mem.page(0x32, 18);
    expect(mem.readByte(0)).toBe(255);
    expect(mem.readByte(0x8000)).toBe(255);
    mem.page(0x20, 0x80);
    configure(m, false);
    mem.writeByte(0xc000, 0);
    expect(mem.readByte(0xc000)).toBe(255);
    expect(m.resolveMemoryRegion('ext2')).toBeNull();
    expect(m.ramExportBytes().data.length).toBe(262144);
  });

  it('gives external D provisional priority over ROM1 until HMPR bit 7 clears', () => {
    const m = board();
    m.memory.rom[1][0] = 0x77;
    writePort(m, 0x81, 0x40, 0);
    m.memory.page(0x40, 0x80);
    m.memory.writeByte(0xc000, 0x55);
    expect(m.memory.readByte(0xc000)).toBe(0x55);
    writePort(m, 0xfb, 0, 0);
    expect(m.memory.readByte(0xc000)).toBe(0x77);
  });

  it('leaves display fetches on internal RAM and bypasses picture waits', () => {
    const m = board();
    const t = 68 * 384 + 129;
    m.memory.ram[0][0x1800] = 0x32;
    m.memory.page(0, 0x80);
    writePort(m, 0x80, 0x40, 0);
    m.cpu.tStates = t;
    m.cpu.write8(0x9800, 0x75);
    expect(m.cpu.read8(0x9800)).toBe(0x75);
    expect(m.cpu.tStates).toBe(t);
    expect(readPort(m, 0xff, t)).toBe(0x32);
    m.memory.page(0, 0);
    m.cpu.read8(0x9800);
    // Back on internal RAM, T129 waits for the CPU slot at T132.
    expect(m.cpu.tStates).toBe(68 * 384 + 132);
  });

  it('exports 64 independent banks after internal RAM and retains them across reset', () => {
    const m = board();
    m.memory.page(0, 0x80);
    for (let page = 0; page < 64; page++) {
      writePort(m, 0x80, 0x40 + page, 0);
      m.memory.writeByte(0xbfff, page + 1);
    }
    configure(m, true);
    expect(m.services.debug.resolveMemoryRegion('ext63')?.data[16383]).toBe(64);
    expect(m.services.inspect?.memoryMap?.()?.slots[1].read).toBe('External 63');
    m.reset();
    const dump = m.ramExportBytes().data;
    expect(dump.length).toBe(1310720);
    for (let page = 0; page < 64; page++) expect(dump[262144 + (page + 1) * 16384 - 1]).toBe(page + 1);
    m.memory.page(0, 0x80);
    expect(m.memory.readByte(0xbfff)).toBe(255); // Reset clears the selector to unit zero.
    writePort(m, 0x80, 0x40, 0);
    expect(m.memory.readByte(0xbfff)).toBe(1);
  });

  it.each([256, 512] as const)('restores fitted and stock states on %iK', async ramKb => {
    const m = new SamCoupeMachine('sam-coupe', null, ramKb);
    m.reset();
    const stock = m.services.snapshots!.saveSync!()!;
    const setFlagSetting = vi.fn();
    m.attachHost({ requestModel: async () => false, setStatus() {}, persistMedia() {}, setFlagSetting });
    const source = new SamCoupeMachine('sam-coupe', null, ramKb);
    configure(source, true);
    source.reset();
    writePort(source, 0x80, 0x7d, 0);
    writePort(source, 0x81, 0x43, 0);
    source.memory.page(0, 0x80);
    source.memory.writeByte(0x8000, 0x45);
    source.memory.writeByte(0xc000, 0x21);
    const bytes = await source.services.snapshots!.save('samstate');
    expect((await m.services.media.mount(bytes, 'pack.samstate')).ok).toBe(true);
    expect(setFlagSetting).toHaveBeenCalledWith('sam-one-meg', true);
    expect(m.memory.readByte(0x8000)).toBe(0x45);
    expect(m.memory.readByte(0xc000)).toBe(0x21);
    expect(await m.services.snapshots!.restoreSync!(stock)).toBe(true);
    expect(setFlagSetting).toHaveBeenLastCalledWith('sam-one-meg', false);
    expect(m.memory.expanded).toBe(false);
  });

  it('keeps the unit-zero mapping of legacy states until the next reset', async () => {
    const m = board();
    m.memory.getRamBank(16 + 2)[0] = 0x52;
    writePort(m, 0x80, 2, 0);
    m.memory.page(0, 0x80);
    // The original RAM section ended with the two selectors and no unit byte.
    const data = m.services.snapshots!.saveSync!()!;
    const start = Buffer.from(data).indexOf('RAM ') + 8;
    const size = 3 + 80 * 16384 + 2;
    const legacy = data.slice(0, -1);
    legacy.set(data.subarray(start + size + 1), start + size);
    const view = new DataView(legacy.buffer);
    view.setUint32(start - 4, size, true);
    view.setUint32(10, legacy.length - 14, true);
    view.setUint32(6, crc32(legacy.subarray(14)), true);
    expect(await m.services.snapshots!.restoreSync!(legacy)).toBe(true);
    expect(m.memory.readByte(0x8000)).toBe(0x52);
    writePort(m, 0x81, 2, 0);
    expect(m.memory.readByte(0xc000)).toBe(0x52);
    writePort(m, 0x80, 0x42, 0);
    expect(m.memory.readByte(0x8000)).toBe(255);
    m.reset();
    m.memory.page(0, 0x80);
    writePort(m, 0x80, 0x42, 0);
    expect(m.memory.readByte(0x8000)).toBe(0x52);
    m.destroy();
  });

  it('rejects a partial pack before changing live memory', async () => {
    const m = board();
    const data = m.services.snapshots!.saveSync!()!;
    data[Buffer.from(data).indexOf('RAM ') + 8] = 79;
    new DataView(data.buffer).setUint32(6, crc32(data.subarray(14)), true);
    m.memory.page(0, 0x80);
    writePort(m, 0x80, 0x40, 0);
    m.memory.writeByte(0x8000, 0x57);
    expect(await m.services.snapshots!.restoreSync!(data)).toBe(false);
    expect(m.memory.readByte(0x8000)).toBe(0x57);
  });
});

const rom = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');
const topGun = process.env.SAM_TOP_GUN_DISK;
describe.skipIf(!topGun || !existsSync(rom))('Top Gun 1Mb Demo Disk 1', () => {
  it.each([256, 512] as const)('copies to RAM and requests Disk 2 on %iK', async ramKb => {
    const m = new SamCoupeMachine('sam-coupe', null, ramKb);
    const data = new Uint8Array(readFileSync(topGun!));
    const disk = /\.zip$/i.test(topGun!) ? (await unzip(data, ['.sad']))[0].data : data;
    m.loadROM(new Uint8Array(readFileSync(rom)));
    configure(m, true);
    m.reset();
    expect((await m.services.media.mount(disk, 'topgun.sad')).ok).toBe(true);
    m.armBootTrap('disk');
    // Lines 12 and 13 format D3 (109 tracks) and D4 (86 tracks).
    // Only after both formats and copies of files 0 and 3 does line 115 run.
    m.runUntil(4300);
    expect(m.services.debug.ocr()).toContain('Please insert DISK 2');
    m.destroy();
  }, 30_000);
});

const masterDos = process.env.SAM_MASTERDOS_DISK;
describe.skipIf(!masterDos || !existsSync(rom))('MasterDOS 2.3 RAM disk', () => {
  it.each([
    [256, 160],
    [512, 160],
  ] as const)('detects the pack and saves and reloads BASIC on %iK', async (ramKb, tracks) => {
    const m = new SamCoupeMachine('sam-coupe', null, ramKb);
    const data = new Uint8Array(readFileSync(masterDos!));
    const disk = /\.zip$/i.test(masterDos!) ? (await unzip(data, ['.dsk', '.mgt']))[0].data : data;
    m.loadROM(new Uint8Array(readFileSync(rom)));
    configure(m, true);
    m.reset();
    expect((await m.services.media.mount(disk, 'masterdos.dsk')).ok).toBe(true);
    function type(text: string, frames: number) {
      for (const c of text) {
        m.keyboard.charDown(c); m.runUntil(4);
        m.keyboard.charUp(c); m.runUntil(5);
      }
      m.runUntil(frames);
    }
    m.runUntil(220);
    type(' ', 15);
    type('boot 1\n', 220);
    expect(m.services.debug.ocr()).toContain('1024K External Memory');
    type('format "d3",4,' + tracks + '\n', 180);
    expect(m.services.debug.ocr()).toContain('0 OK');
    type('10 print 12345\n', 20);
    type('save "d3:test"\n', 110);
    expect(m.services.debug.ocr()).toContain('0 OK');
    type('10\n', 20);
    expect(m.services.inspect!.basicListing!()).toHaveLength(0);
    type('load "d3:test"\n', 110);
    type('run\n', 25);
    expect(m.services.debug.ocr().trim()).toMatch(/^12345\s+0 OK/);
    expect(m.drives[0].dirty).toBe(false);
    m.destroy();
  }, 20000);
});
