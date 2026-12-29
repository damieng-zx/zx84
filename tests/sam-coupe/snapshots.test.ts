import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';
import type { SamRamKb } from '@/machines/sam-coupe/models.ts';
import { crc32 } from '@/machines/shared/state-io.ts';
import { expectBasicOutput } from './basic.ts';

function board(ramKb: SamRamKb = 256) {
  const m = new SamCoupeMachine('sam-coupe', null, ramKb);
  const rom = new Uint8Array(32768);
  rom.set([0xdb, 0xfe, 0x32, 0x80, 0x40, 0xc3, 0, 0]); // sample EAR, store in B, repeat
  m.loadROM(rom);
  m.reset();
  return m;
}

const tape = Uint8Array.of(90, 88, 84, 97, 112, 101, 33, 26, 1, 20, 0x12, 0x78, 8, 255, 255);
const file = 'session.samstate';

describe('SAM native snapshots', () => {
  it.each([256, 512] as const)('restores every page and the write gate on %iK', async ramKb => {
    const m = board(ramKb);
    m.memory.ram.forEach((page, i) => page.fill(i + 1));
    m.memory.page(0xaf, 5);
    m.cpu.pc = 0x89ab;
    m.cpu.iff2 = m.cpu.eiDelay = m.cpu.halted = true;
    m.keyboard.breakPending = true;
    const data = await m.services.snapshots!.save('samstate');
    expect([...data.slice(0, 6)]).toEqual([83, 65, 77, 67, 1, 1]);
    const n = board(ramKb);
    n.keyboard.charDown('a');
    expect(await n.services.media.mount(data, file)).toMatchObject({ ok: true, target: 'snapshot' });
    expect(n.cpu.pc).toBe(0x89ab);
    expect(n.cpu.iff2 && n.cpu.eiDelay && n.cpu.halted).toBe(true);
    expect(n.keyboard.breakPending).toBe(true);
    expect(n.keyboard.scan(0xfd)).toBe(255);
    n.memory.writeByte(0, 0);
    expect(n.memory.readByte(0)).toBe(16);
    expect(n.memory.readByte(0x4000)).toBe(ramKb === 256 ? 255 : 17);
    expect(n.memory.readByte(0x8000)).toBe(6);
    n.memory.ram.forEach((page, i) => expect(page.every(v => v === i + 1)).toBe(true));
  });

  it.each(['portable', 'refresh'])('preserves a Mode 3 palette split on the paused %s frame', async profile => {
    const m = board();
    m.cpu.halted = true;
    m.memory.ram[0].fill(0x11);
    writePort(m, 0xfc, 0x40, 0);
    writePort(m, 0xf8, 0x22, 0);
    m.beamTarget = { frame: 0, t: 26248 };
    m.runUntil(1);
    // Eight dots have reached the DAC, alternating pen 0 and black.
    writePort(m, 0xf8, 0x44, 26248);
    const n = board();
    if (profile === 'portable') {
      const bytes = await m.services.snapshots!.save('samstate');
      expect((await n.services.media.mount(bytes, file)).ok).toBe(true);
    } else {
      expect(await n.services.snapshots!.restoreSync!(m.services.snapshots!.saveSync!()!)).toBe(true);
    }
    expect(n.beam()).toEqual(m.beam());
    const dots = new Uint32Array(n.pixels.buffer);
    const start = 48 * 624 + 56;
    expect([dots[0], dots[start + 6], dots[start + 7], dots[start + 8], dots.at(-1)])
      .toEqual([0xff0000db, 0xff0000db, 0xff000000, 0xff00db00, 0xff00db00]);
    // The restored display must not repaint the next frame or change the CLUT.
    n.runUntil(1);
    expect(dots[start + 6]).toBe(0xff00db00);
    m.destroy();
    n.destroy();
  });

  it('keeps the last fetched dots when screen RAM is cleared before output', async () => {
    const m = board();
    m.cpu.halted = true;
    writePort(m, 0xfc, 0x40, 0);
    writePort(m, 0x3f8, 0x7f, 0);
    m.memory.ram[1][0x1fff] = 0xff;
    // The last group was fetched at T99832. At T99840 the final
    // four dots have not yet been emitted but their indices are latched.
    m.beamTarget = { frame: 0, t: 99840 };
    m.runUntil(1);
    m.cpu.write8(0x5fff, 0);
    const n = board();
    expect(await n.services.snapshots!.restoreSync!(m.services.snapshots!.saveSync!()!)).toBe(true);
    expect(n.memory.readByte(0x5fff)).toBe(0);
    const edge = new Uint32Array(n.pixels.buffer, (239 * 624 + 563) * 4, 6);
    expect([...edge]).toEqual([0xff000000, 0xffffffff, 0xffffffff, 0xffffffff, 0xffffffff, 0xff000000]);
    n.runUntil(1);
    expect(edge.every(dot => dot === 0xff000000)).toBe(true);
    m.destroy();
    n.destroy();
  });

  it('omits raster data when the saved flash phase and RAM reproduce the picture', async () => {
    const m = board();
    m.cpu.halted = true;
    writePort(m, 0x1f8, 0x7f, 0);
    m.memory.ram[0][0x1800] = 0x81; // flashing white ink on black, empty bitmap
    m.runUntil(17); // the first frame with ink and paper swapped
    const data = m.services.snapshots!.saveSync!()!;
    expect(Buffer.from(data).indexOf('RAST')).toBe(-1);
    const n = board();
    expect(await n.services.snapshots!.restoreSync!(data)).toBe(true);
    expect(new Uint32Array(n.pixels.buffer)[48 * 624 + 56]).toBe(0xffffffff);
    m.destroy();
    n.destroy();
  });

  it('rejects a raster skip past the final border dot before changing the live machine', async () => {
    const m = board();
    m.cpu.halted = true;
    m.beamTarget = { frame: 0, t: 118400 }; // after the final visible border
    m.runUntil(1);
    writePort(m, 0xf8, 0x7f, 118400);
    const data = m.services.snapshots!.saveSync!()!;
    // The entire drawn frame was black. Replace its last colour byte
    // with a two-dot skip and recompute the outer checksum.
    expect(Buffer.from(data).indexOf('RAST')).toBe(data.length - 8 - 624 * 288);
    data[data.length - 1] = 0x81;
    new DataView(data.buffer).setUint32(6, crc32(data.subarray(14)), true);
    const n = board();
    n.memory.ram[0][0] = 0x55;
    expect(await n.services.snapshots!.restoreSync!(data)).toBe(false);
    expect(n.memory.ram[0][0]).toBe(0x55);
    expect(n.frameNumber).toBe(0);
    m.destroy();
    n.destroy();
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

  it('refuses a mismatched ROM and leaves RAM as it was', async () => {
    const m = board();
    m.memory.rom[1][100] = 1;
    m.memory.ram[0][123] = 0xba;
    const refused = await m.services.media.mount(await board(512).services.snapshots!.save('samstate'), file);
    expect(refused.ok).toBe(false);
    expect(refused.message).toContain('different ROM firmware');
    expect(m.memory.ramKb).toBe(256);
    expect(m.memory.ram[0][123]).toBe(0xba);
  });

  it.each([[256, 512], [512, 256]] as const)('fits the %iK a state was saved with on a %iK machine', async (saved, fitted) => {
    const source = board(saved);
    const last = saved / 16 - 1;
    source.memory.ram[last][16383] = 0x5c;
    const m = board(fitted);
    const setTextSetting = vi.fn();
    const requestModel = vi.fn(async () => false);
    m.attachHost({ requestModel, setStatus() {}, persistMedia() {}, setTextSetting });
    const bytes = await source.services.snapshots!.save('samstate');
    expect((await m.services.media.mount(bytes.subarray(0, -9), file)).ok).toBe(false);
    expect(m.memory.ramKb).toBe(fitted);
    expect(setTextSetting).not.toHaveBeenCalled();
    expect(await m.services.media.mount(bytes, file)).toMatchObject({ ok: true });
    expect(m.memory.ram.length).toBe(last + 1);
    expect(m.memory.ram[last][16383]).toBe(0x5c);
    expect(setTextSetting.mock.calls).toEqual([['sam-ram', saved + 'k']]);
    expect(requestModel).not.toHaveBeenCalled();
  });

  it.each([256, 512] as const)('opens a file that names the size as the model (sam-coupe-%i)', async ramKb => {
    const source = board(ramKb);
    Object.defineProperty(source, 'model', { value: 'sam-coupe-' + ramKb });
    source.memory.ram[3][7] = 0x42;
    const m = board(ramKb === 256 ? 512 : 256);
    expect((await m.services.media.mount(await source.services.snapshots!.save('samstate'), file)).ok).toBe(true);
    expect(m.memory.ramKb).toBe(ramKb);
    expect(m.memory.ram[3][7]).toBe(0x42);
    expect(m.model).toBe('sam-coupe');
  });
});

const rom = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');
it.skipIf(!existsSync(rom))('resumes the ROM in BASIC with a stored program', async () => {
  function boot() {
    const m = board(512);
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
