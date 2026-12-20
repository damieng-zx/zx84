import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';
import type { SamCoupeModel } from '@/machines/sam-coupe/models.ts';
import { crc32 } from '@/machines/shared/state-io.ts';
import { expectBasicOutput } from './basic.ts';

function board(model: SamCoupeModel = 'sam-coupe-256') {
  const m = new SamCoupeMachine(model);
  const rom = new Uint8Array(32768);
  rom.set([0xdb, 0xfe, 0x32, 0x80, 0x40, 0xc3, 0, 0]); // sample EAR, store in B, repeat
  m.loadROM(rom);
  m.reset();
  return m;
}

const tape = Uint8Array.of(90, 88, 84, 97, 112, 101, 33, 26, 1, 20, 0x12, 0x78, 8, 255, 255);
const file = 'session.samstate';

describe('SAM native snapshots', () => {
  it.each(['sam-coupe-256', 'sam-coupe-512'] as const)('restores every page and the write gate on %s', async model => {
    const m = board(model);
    m.memory.ram.forEach((page, i) => page.fill(i + 1));
    m.memory.page(0xaf, 5);
    m.cpu.pc = 0x89ab;
    m.cpu.iff2 = m.cpu.eiDelay = m.cpu.halted = true;
    m.keyboard.breakPending = true;
    const data = await m.services.snapshots!.save('samstate');
    expect([...data.slice(0, 6)]).toEqual([83, 65, 77, 67, 1, 1]);
    const n = board(model);
    n.keyboard.charDown('a');
    expect(await n.services.media.mount(data, file)).toMatchObject({ ok: true, target: 'snapshot' });
    expect(n.cpu.pc).toBe(0x89ab);
    expect(n.cpu.iff2 && n.cpu.eiDelay && n.cpu.halted).toBe(true);
    expect(n.keyboard.breakPending).toBe(true);
    expect(n.keyboard.scan(0xfd)).toBe(255);
    n.memory.writeByte(0, 0);
    expect(n.memory.readByte(0)).toBe(16);
    expect(n.memory.readByte(0x4000)).toBe(model === 'sam-coupe-256' ? 255 : 17);
    expect(n.memory.readByte(0x8000)).toBe(6);
    n.memory.ram.forEach((page, i) => expect(page.every(v => v === i + 1)).toBe(true));
  });

  it('keeps frozen beam coordinates across frame boundaries and portable restore', async () => {
    const m = board();
    writePort(m, 0xfc, 0x40, 0);
    // Picture row 63, T192. Disable and let a full frame pass.
    writePort(m, 0xfe, 0x80, 131 * 384 + 192);
    m.runUntil(1);
    const data = await m.services.snapshots!.save('samstate');
    const n = board();
    expect((await n.services.media.mount(data, file)).ok).toBe(true);
    n.runUntil(1);
    expect(readPort(n, 0x1f8, 0)).toBe(63);
    expect(readPort(n, 0xf8, 0) & 0xfc).toBe(64);
    n.destroy();
    m.destroy();
  });

  it('restores fitted controllers and their disks in both directions, including refresh', async () => {
    const m = board();
    const setDriveCount = vi.fn();
    m.attachHost({ requestModel: async () => false, setStatus() {}, persistMedia() {}, setDriveCount });
    const media = m.services.media;
    const disk = new Uint8Array(819200);
    disk[0] = 67;
    await media.mount(disk, 'second.dsk', 'b');
    writePort(m, 0xf2, 9, 0);
    const dual = await m.services.snapshots!.save('samstate');
    const single = board();
    single.setDriveCount(1);
    await single.services.media.mount(disk, 'first.dsk');
    const one = await single.services.snapshots!.save('samstate');
    expect((await media.mount(one, file)).ok).toBe(true);
    expect(setDriveCount).toHaveBeenCalledWith(1);
    expect(m.services.disks!.drives.map(d => d.mediaName)).toEqual(['first.dsk']);
    expect(readPort(m, 0xf2, 0)).toBe(255);
    const refresh = m.services.snapshots!.saveSync!()!;
    expect(await m.services.snapshots!.restoreSync!(refresh)).toBe(true);
    expect(m.drives).toHaveLength(1);
    expect((await media.mount(dual, file)).ok).toBe(true);
    expect(setDriveCount).toHaveBeenLastCalledWith(2);
    expect(readPort(m, 0xf2, 0)).toBe(9);
    expect(m.services.disks!.save('b')!.data[0]).toBe(67);
    expect(m.services.disks!.image!('a')).toBeNull();
    single.destroy();
    m.destroy();
  });

  it('rejects a mismatched controller section without removing the live second drive', async () => {
    const single = board();
    single.setDriveCount(1);
    const data = single.services.snapshots!.saveSync!()!;
    const tag = Buffer.from(data).indexOf('FDC1');
    data[tag + 3] = 50; // FDC2 in place of FDC1
    new DataView(data.buffer).setUint32(6, crc32(data.subarray(14)), true);
    const m = board();
    writePort(m, 0xf2, 6, 0);
    expect(await m.services.snapshots!.restoreSync!(data)).toBe(false);
    expect(readPort(m, 0xf2, 0)).toBe(6);
    m.destroy();
    single.destroy();
  });

  it('completes the open frame, then reproduces 100 frames of bus, video and stereo samples', async () => {
    const m = board();
    await m.services.media.mount(tape, 'pilot.tzx');
    writePort(m, 0xfc, 0x62, 0);
    writePort(m, 0x1f8, 0x7f, 0);
    m.memory.ram[2].fill(0x10);
    function reg(a: number, value: number) {
      writePort(m, 0x1ff, a, 0);
      writePort(m, 0xff, value, 0);
    }
    reg(0, 15); reg(1, 240); reg(8, 11); reg(9, 11); reg(16, 0x63);
    reg(2, 0xee); reg(20, 3); reg(21, 4); reg(24, 0x8a); reg(28, 1);
    writePort(m, 0xfe, 0x18, 320);
    writePort(m, 0xfe, 0, 1824);
    m.beamTarget = { frame: 0, t: 58100 };
    m.runUntil(1);
    expect(m.frameNumber).toBe(0);
    const data = await m.services.snapshots!.save('.samstate');
    expect(m.frameNumber).toBe(1);
    const n = board();
    expect((await n.services.media.mount(data, file)).ok).toBe(true);
    expect(n.beam()).toEqual(m.beam());
    expect(n.services.tape!.recordedBytes!()).toEqual(m.services.tape!.recordedBytes!());
    expect(n.services.tape!.mountedBytes!()).toEqual(tape);
    function run(b: SamCoupeMachine) {
      const samples: number[] = [];
      const bus: number[] = [];
      const input = b.cpu.portInHandler!;
      b.cpu.portInHandler = p => {
        const v = input(p);
        bus.push(b.cpu.tStates, v);
        return v;
      };
      b.audio.pushSample = (l, r) => samples.push(l, r);
      b.runUntil(100);
      expect(samples.some(s => s !== 0)).toBe(true);
      return [crc32(new Uint8Array(new Float64Array(samples).buffer)),
        crc32(new Uint8Array(new Uint32Array(bus).buffer)), crc32(b.pixels),
        crc32(b.services.snapshots!.saveSync!()!)];
    }
    expect(run(n)).toEqual(run(m));
  }, 15000);

  it('restores the byte latch, first-write gate, track data and independent protection', async () => {
    const m = board();
    const disk = new Uint8Array(819200);
    disk.set([0x87, 0x41]);
    await m.services.media.mount(disk, 'data.mgt');
    await m.services.media.mount(disk, 'second.dsk', 'b');
    m.drives[1].writeProtected = true;
    // Start the write 22 byte periods later so that both first-byte
    // requests are asserted at the same instant, before either is served.
    writePort(m, 0xf2, 1, 0);
    writePort(m, 0xf0, 0x88, 0);
    writePort(m, 0xe2, 1, 4224);
    writePort(m, 0xe0, 0xa9, 4224);
    expect(readPort(m, 0xe0, 4416) & 3).toBe(3);
    expect(readPort(m, 0xf0, 4416) & 3).toBe(3);
    const n = board();
    const bytes = await m.services.snapshots!.save('samstate');
    expect((await n.services.media.mount(bytes, file)).mediaChanged).toBe(true);
    expect(n.services.disks!.drives.map(d => d.mediaName)).toEqual(['data.mgt', 'second.dsk']);
    expect(n.drives[1].writeProtected).toBe(true);
    expect(readPort(n, 0xf3, 4417)).toBe(0x87);
    expect(n.drives[0].dirty).toBe(false);
    writePort(n, 0xe3, 0x5a, 4420);
    expect(readPort(n, 0xf3, 4608)).toBe(0x41);
    expect(n.drives[0].dirty).toBe(true);
    const sector = n.drives[0].image!.tracks[0][0]!.sectors[0];
    expect(sector.data[0]).toBe(0x5a);
    expect(sector.st2 & 0x40).toBe(0x40);
    const after = board();
    expect(await after.services.snapshots!.restoreSync!(n.services.snapshots!.saveSync!()!)).toBe(false);
    await after.services.media.mount(disk, 'second.dsk', 'b');
    expect(await after.services.snapshots!.restoreSync!(n.services.snapshots!.saveSync!()!)).toBe(true);
    expect(after.drives[0].image!.tracks[0][0]!.sectors[0].data[0]).toBe(0x5a);
  });

  it('requires the same cassette on refresh and retains a manual pause inside a pulse', async () => {
    const m = board();
    await m.services.media.mount(tape, 'pilot.tzx');
    m.services.tape!.play();
    readPort(m, 0xfe, 1000);
    m.services.tape!.pause();
    const bytes = m.services.snapshots!.saveSync!()!;
    const n = board();
    expect(await n.services.snapshots!.restoreSync!(bytes)).toBe(false);
    await n.services.tape!.mountBytes(tape, 'pilot.tzx');
    expect(await n.services.snapshots!.restoreSync!(bytes)).toBe(true);
    expect(n.services.tape!.paused).toBe(true);
    n.services.tape!.resume();
    expect(readPort(n, 0xfe, 3716) & 64).toBe(0);
    expect(readPort(n, 0xfe, 3717) & 64).toBe(64);
  });

  it('leaves a debugger stop and held key untouched on corrupt input, including a bad section with valid CRC', async () => {
    const m = board();
    m.keyboard.charDown('a');
    m.beamTarget = { frame: 0, t: 3100 };
    m.runUntil(1);
    const before = m.beam();
    const bytes = board().services.snapshots!.saveSync!()!;
    bytes[bytes.length - 1] ^= 1;
    expect(await m.services.snapshots!.restoreSync!(bytes)).toBe(false);
    const idx = Buffer.from(bytes).indexOf('FDC2');
    bytes[idx] = 0;
    new DataView(bytes.buffer).setUint32(6, crc32(bytes.subarray(14)), true);
    expect(await m.services.snapshots!.restoreSync!(bytes)).toBe(false);
    expect(m.beam()).toEqual(before);
    expect(m.keyboard.scan(0xfd) & 1).toBe(0);
  });

  it('rejects a mismatched ROM and asks the host to replay only a validated other-model file', async () => {
    const m = board();
    m.memory.rom[1][100] = 1;
    const data = await board().services.snapshots!.save('samstate');
    expect((await m.services.media.mount(data, file)).ok).toBe(false);
    const requestModel = vi.fn(async () => true);
    m.attachHost({ requestModel, setStatus() {}, persistMedia() {} });
    const other = board('sam-coupe-512');
    const bytes = await other.services.snapshots!.save('samstate');
    expect((await m.services.media.mount(bytes.subarray(0, -9), file)).ok).toBe(false);
    expect(requestModel).not.toHaveBeenCalled();
    expect((await m.services.media.mount(bytes, file)).replay).toBe(true);
    expect(requestModel).toHaveBeenCalledWith('sam-coupe-512', expect.any(String));
    expect(await m.services.snapshots!.restoreSync!(other.services.snapshots!.saveSync!()!)).toBe(false);
    expect(requestModel).toHaveBeenCalledTimes(1);
  });
});

const rom = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');
it.skipIf(!existsSync(rom))('resumes the ROM in BASIC with a stored program', async () => {
  function boot() {
    const m = board('sam-coupe-512');
    m.loadROM(new Uint8Array(readFileSync(rom)));
    return m;
  }
  function type(m: SamCoupeMachine, text: string) {
    for (const c of text) {
      m.keyboard.charDown(c); m.runUntil(4);
      m.keyboard.charUp(c); m.runUntil(5);
    }
    m.runUntil(20);
  }
  const m = boot();
  m.runUntil(220);
  type(m, ' ');
  type(m, '10 print 42\n');
  const data = await m.services.snapshots!.save('samstate');
  const n = boot();
  expect((await n.services.media.mount(data, file)).ok).toBe(true);
  type(n, 'run\n');
  expectBasicOutput(n, '42');
}, 15000);
