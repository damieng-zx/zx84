import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';
import { createFrameIndicators } from '@/machines/machine.ts';
import { parseSamDisk, saveSamDisk } from '@/media/floppy/sam-disk.ts';
import { deflate } from '@/utils/compress.ts';
import { serializeDSK } from '@/media/floppy/dsk.ts';
import { expectBasicOutput } from './basic.ts';

function board() {
  const m = new SamCoupeMachine('sam-coupe', null, 256);
  m.reset();
  return m;
}

describe('independent SAM drive modules', () => {
  it('distinguishes an empty second drive from an unclaimed socket during a B-DOS probe', () => {
    const m = board();
    // B-DOS 1.7J selects a hard disk and reads its status via F5/F6/F7.
    // With a floppy module fitted these are the track, sector and data latches.
    function probe() {
      writePort(m, 0xf6f5, 0xf6, 0);
      writePort(m, 0xa0f7, 0xa0, 0);
      writePort(m, 0xeff5, 0xef, 0);
      readPort(m, 0xeff6, 0);
      return readPort(m, 0xf7, 0);
    }
    expect(probe()).toBe(0xa0);
    expect(readPort(m, 0xf1, 0)).toBe(0xef);
    m.applySettings({ get: <T>(k: string, fallback: T) => k === 'drive-count:sam-coupe' ? 1 as T : fallback });
    m.reset();
    expect(probe()).toBe(0xff);
    for (let port = 0xf0; port <= 0xf7; port++) {
      writePort(m, port, 0x80, 0);
      expect(readPort(m, port | 0xff00, 0)).toBe(0xff);
    }
    expect(m.diskAccess).toBe(false);
    expect(m.diskLoading).toBe(false);
    expect(readPort(m, 0xe1, 0)).toBe(0);
    const indicators = createFrameIndicators();
    m.services.probe.frameTick?.(indicators);
    m.services.probe.sample(indicators);
    expect(indicators.driveLed[1]).toBe(-1);
    m.destroy();
  });

  it('refuses media in a missing module and keeps drive 1 available across drive-count changes', async () => {
    const m = board();
    const { disks, media } = m.services;
    const raw = new Uint8Array(819200);
    raw[5120] = 0x56;
    expect((await media.mount(raw, 'first.mgt')).ok).toBe(true);
    m.setDriveCount(1);
    expect(disks!.drives.map(d => d.label)).toEqual(['1']);
    for (const id of ['b', '2', 'unit:1']) {
      expect((await media.mount(raw, 'second.mgt', id)).ok).toBe(false);
      expect(disks!.image!(id)).toBeNull();
      expect(disks!.save(id)).toBeNull();
    }
    expect(disks!.save('a')!.data[5120]).toBe(0x56);
    m.setDriveCount(2);
    expect(disks!.drives[1]).toMatchObject({ loaded: false, label: '2' });
    expect(disks!.drives[0].mediaName).toBe('first.mgt');
    m.destroy();
  });

  it('decodes A2 as head, A4 as unit and ignores the high byte', () => {
    const m = board();
    const disk = new Uint8Array(819200);
    disk[0] = 0x33;
    disk[5120] = 0x47;
    m.services.disks!.insert('a', disk, 'first.mgt');
    writePort(m, 0x01e6, 1, 0);
    writePort(m, 0x00e4, 0x88, 0);
    writePort(m, 0x12f1, 11, 0);
    expect(readPort(m, 0x55f5, 0)).toBe(11);
    expect(m.drives[1].track).toBe(0);
    expect(readPort(m, 0xe5, 0)).toBe(0);
    expect(readPort(m, 0xf0, 0) & 0x81).toBe(0);
    expect(readPort(m, 0xe8, 0)).toBe(255);
    expect(readPort(m, 0xe7, 4416)).toBe(0x47);
    const out = createFrameIndicators();
    m.services.probe.sample(out);
    expect([...out.driveLed]).toEqual([2, 0, -1, -1]);
  });

  it('paces DRQ by disk motion, loses an unread byte and ends with lost data', () => {
    const m = board();
    const disk = new Uint8Array(819200);
    disk.set([7, 8, 9]);
    m.services.disks!.insert('a', disk, 'test.dsk');
    writePort(m, 0xe2, 1, 0);
    writePort(m, 0xe0, 0x88, 0);
    // The sector-image timing model allows 22 byte periods from ID to
    // data, then 192 T per byte at 250 kbit/s. Polls must not advance it.
    for (let i = 0; i < 500; i++) expect(readPort(m, 0xe0, 4415) & 3).toBe(1);
    expect(readPort(m, 0xe0, 4416) & 3).toBe(3);
    expect(readPort(m, 0xe3, 4434)).toBe(7);
    expect(readPort(m, 0xe0, 4607) & 3).toBe(1);
    expect(readPort(m, 0xe0, 4608) & 3).toBe(3);
    expect(readPort(m, 0xe3, 4800)).toBe(9);
    expect(readPort(m, 0xe0, 4800) & 7).toBe(5);
    expect(readPort(m, 0xe0, 102720) & 7).toBe(4);
  });

  it('does not lose sector one when a step finishes just before the next index', () => {
    const m = board();
    const disk = new Uint8Array(819200);
    disk[10240] = 0x5a; // cylinder 1, head 0, sector 1
    m.services.disks!.insert('a', disk, 'step.mgt');
    writePort(m, 0xe0, 0x08, 0);
    writePort(m, 0xe0, 0x5b, 1181700); // step in, update track, 3 ms
    expect(readPort(m, 0xe1, 1199700)).toBe(1);
    writePort(m, 0xe2, 1, 1199760);
    writePort(m, 0xe0, 0x80, 1199820);
    expect(readPort(m, 0xe0, 1200600) & 7).toBe(1);
    expect(readPort(m, 0xe0, 1204416) & 7).toBe(3);
    expect(readPort(m, 0xe3, 1204420)).toBe(0x5a);
  });

  it('moves the head on seek completion and acknowledges INTRQ on status read', () => {
    const m = board();
    writePort(m, 0xe3, 4, 0);
    writePort(m, 0xe0, 0x1a, 0); // skip spin-up, 4 steps at 2 ms
    writePort(m, 0xe0, 0x08, 1); // busy, RESTORE must be ignored
    expect(readPort(m, 0xe0, 47999) & 1).toBe(1);
    expect(readPort(m, 0xe1, 48000)).toBe(4);
    expect(m.drives[0].track).toBe(4);
    expect(m.drives[0].interruptRequest).toBe(true);
    expect(readPort(m, 0xe0, 48000) & 0x85).toBe(0x80);
    expect(m.drives[0].interruptRequest).toBe(false);
    expect(readPort(m, 0xe0, 18000000) & 0x80).toBe(0);
  });

  it('ends an empty drive search with record not found', () => {
    const m = board();
    writePort(m, 0xf2, 1, 0);
    writePort(m, 0xf0, 0x88, 0);
    expect(readPort(m, 0xf0, 192) & 3).toBe(1);
    expect(readPort(m, 0xf0, 9000000) & 0x13).toBe(0x10);
  });

  it('terminates a missed initial write without changing a sector or its mark', () => {
    const m = board();
    const disks = m.services.disks!;
    disks.insert('b', new Uint8Array(819200).fill(0x31), 'b.mgt');
    writePort(m, 0xf2, 1, 0);
    writePort(m, 0xf0, 0xa9, 0);
    expect(readPort(m, 0xf0, 192) & 3).toBe(3);
    expect(readPort(m, 0xf0, 4416) & 7).toBe(4);
    expect(m.drives[1].dirty).toBe(false);
    expect(disks.save('b')!.name).toBe('b.mgt');
    expect(disks.image!('b')!.tracks[0][0]!.sectors[0].data[0]).toBe(0x31);
  });

  it('waits for the next sector ID and reopens its write gate even across a snapshot', async () => {
    const m = board();
    m.services.disks!.insert('a', new Uint8Array(819200).fill(0x31), 'multi.mgt');
    writePort(m, 0xe2, 1, 0);
    writePort(m, 0xe0, 0xb9, 0); // multiple, deleted mark, motor already up
    writePort(m, 0xe3, 0x47, 192);
    for (let i = 1; i < 512; i++) writePort(m, 0xe3, 0x47, 4416 + (i - 1) * 192);
    // 300 rpm, ten evenly spaced IDs. Sector 2 is 20 ms (120,000 T)
    // later. First DRQ lasts 22 byte periods at 192 T per byte.
    expect(readPort(m, 0xe0, 110000) & 7).toBe(1);
    const saved = m.services.snapshots!.saveSync!()!;
    const n = board();
    expect(await n.services.snapshots!.restoreSync!(saved)).toBe(true);
    for (const b of [m, n]) {
      expect(readPort(b, 0xe0, 120191) & 7).toBe(1);
      expect(readPort(b, 0xe0, 120192) & 7).toBe(3);
      expect(readPort(b, 0xe0, 124415) & 7).toBe(3);
    }
    writePort(n, 0xe3, 0x55, 124415);
    expect(readPort(n, 0xe0, 124416) & 7).toBe(3);
    expect(n.drives[0].image!.tracks[0][0]!.sectors[1].data[0]).toBe(0x55);
    expect(readPort(m, 0xe0, 124416) & 7).toBe(4);
    const sectors = m.drives[0].image!.tracks[0][0]!.sectors;
    expect(sectors[0].data[511]).toBe(0x47);
    expect(sectors[1].data[0]).toBe(0x31);
    expect(sectors[1].st2 & 0x40).toBe(0);
    m.destroy();
    n.destroy();
  });

  it('honours protection and keeps a completed write across reset and export', () => {
    const m = board();
    const disks = m.services.disks!;
    disks.insert('b', new Uint8Array(819200), 'two.mgt');
    disks.setWriteProtect('b', true);
    writePort(m, 0xf6, 1, 0);
    writePort(m, 0xf4, 0xa8, 0);
    expect(readPort(m, 0xf4, 192) & 0x43).toBe(0x40);
    expect(m.drives[1].dirty).toBe(false);
    disks.setWriteProtect('b', false);
    m.reset();
    writePort(m, 0xf6, 1, 0);
    writePort(m, 0xf4, 0xa8, 0);
    writePort(m, 0xf7, 0xa5, 192);
    for (let i = 1; i < 512; i++) writePort(m, 0xf7, i & 255, 4416 + (i - 1) * 192);
    expect(readPort(m, 0xf4, 102528) & 0x7f).toBe(0);
    m.reset();
    expect(m.drives[1].dirty).toBe(true);
    const saved = disks.save('b')!;
    expect(saved.data[5120]).toBe(0xa5);
    expect(saved.data[5631]).toBe(255);
    expect(saved.data[0]).toBe(0);
  });

  it('cancels on force interrupt and never resumes a transfer into replacement media', () => {
    const m = board();
    const disks = m.services.disks!;
    disks.insert('a', new Uint8Array(819200), 'one.mgt');
    writePort(m, 0xe2, 1, 0);
    writePort(m, 0xe0, 0xa8, 0);
    writePort(m, 0xe0, 0xd0, 192);
    expect(m.drives[0].busy).toBe(false);
    expect(m.drives[0].interruptRequest).toBe(false);
    writePort(m, 0xe0, 0xa8, 200);
    disks.eject('a');
    disks.insert('a', new Uint8Array(819200), 'next.mgt');
    writePort(m, 0xe3, 13, 1200192);
    expect(disks.save('a')!.data[0]).toBe(0);
    expect(m.drives[0].dirty).toBe(false);
  });
});

describe('SAM sector containers', () => {
  it('distinguishes interleaved MGT under a DSK name from side-major SAD', () => {
    const raw = new Uint8Array(819200);
    raw[5120] = 1;
    raw[10240] = 2;
    raw[40960] = 3;
    const sad = new Uint8Array(819222);
    sad.set(new TextEncoder().encode("Aley's disk backup"));
    sad.set([2, 80, 10, 8], 18);
    sad[409622] = 1;
    sad[5142] = 2;
    sad[20502] = 3;
    for (const [bytes, name] of [[raw, 'raw.dsk'], [sad, 'backup.sad']] as const) {
      const image = parseSamDisk(bytes, name);
      expect(image.tracks[0][1]!.sectors[0].data[0]).toBe(1);
      expect(image.tracks[1][0]!.sectors[0].data[0]).toBe(2);
      expect(image.tracks[4][0]!.sectors[0].data[0]).toBe(3);
      const saved = saveSamDisk(image, name.split('.')[0]);
      expect(saved.name).toBe(name);
      expect(Buffer.from(saved.data).equals(bytes)).toBe(true);
    }
    sad[19] = 0;
    expect(() => parseSamDisk(sad, 'bad.sad')).toThrow(/SAD/);
  });

  it('recognizes a mislabelled raw SAD only with the boot marker at the interleaved offset', () => {
    const raw = new Uint8Array(819200);
    raw.set([66, 79, 79, 212], 20480 + 256);
    expect(() => parseSamDisk(raw, 'side.sad')).toThrow(/SAD/);
    raw.set([66, 79, 79, 212], 40960 + 256);
    raw[5120] = 0x51;
    const image = parseSamDisk(raw, 'dump.sad');
    expect(image.tracks[0][1]!.sectors[0].data[0]).toBe(0x51);
    expect(saveSamDisk(image, 'dump').name).toBe('dump.dsk');
    raw.set([98, 111, 111, 244], 40960 + 256);
    expect(parseSamDisk(raw, 'lower.sad').tracks[4][0]!.sectors[0].data[259]).toBe(244);
  });

  it('keeps all nine Pro-DOS sectors per head, including the last byte', () => {
    const raw = new Uint8Array(737280);
    raw[4608] = 11;
    raw[9216] = 22;
    raw[737279] = 33;
    const image = parseSamDisk(raw, 'system.dsk');
    expect(image.tracks[0][1]!.sectors[0].data[0]).toBe(11);
    expect(image.tracks[1][0]!.sectors[0].data[0]).toBe(22);
    expect(image.tracks[79][1]!.sectors).toHaveLength(9);
    expect(image.tracks[79][1]!.sectors[8].data[511]).toBe(33);
    expect(Buffer.from(saveSamDisk(image, 'system').data).equals(raw)).toBe(true);
  });

  it.each([[80, 9, 737302], [82, 10, 839702], [84, 10, 860182]])(
    'uses SAD header geometry for %i cylinders and %i sectors per track', (tracks, sectors, size) => {
      const bytes = new Uint8Array(size);
      bytes.set(new TextEncoder().encode("Aley's disk backup"));
      bytes.set([2, tracks, sectors, 8], 18);
      bytes[22 + (size - 22) / 2] = 88;
      const image = parseSamDisk(bytes, 'archive.dsk');
      expect(image.tracks[0][1]!.sectors[0].data[0]).toBe(88);
      expect(image.tracks).toHaveLength(tracks);
      expect(Buffer.from(saveSamDisk(image, 'archive').data).equals(bytes)).toBe(true);
      expect(() => parseSamDisk(bytes.subarray(0, -1), 'truncated.sad')).toThrow(/SAD/);
    });

  it('limits gzip expansion and keeps the old disk when compressed media fails validation', async () => {
    const m = board();
    const bytes = new Uint8Array(819222);
    bytes.set(new TextEncoder().encode("Aley's disk backup"));
    bytes.set([2, 80, 10, 8], 18);
    bytes[22] = 99;
    const media = m.services.media;
    expect((await media.mount(await deflate(bytes, 'gzip'), 'good.sad')).ok).toBe(true);
    const saved = m.services.disks!.save('a')!;
    expect(Buffer.from(saved.data).equals(bytes)).toBe(true);
    const bad = await deflate(new Uint8Array(860183), 'gzip');
    expect((await media.mount(bad, 'huge.sad')).message).toMatch(/exceed|limit/i);
    expect(m.services.disks!.drives[0].mediaName).toBe('good.sad');
    m.destroy();
  });

  it('preserves sector errors with extended DSK and rejects truncated records before mounting', async () => {
    const m = board();
    const media = m.services.media;
    const image = parseSamDisk(new Uint8Array(819200), 'x.mgt');
    image.tracks[0][0]!.sectors[0].st2 = 0x40;
    const data = serializeDSK(image);
    expect((await media.mount(data, 'good.dsk', 'unit:1')).target).toBe('b');
    const disks = m.services.disks!;
    const before = disks.image!('b');
    const copy = disks.save('b')!;
    expect(parseSamDisk(copy.data, copy.name).tracks[0][0]!.sectors[0].st2).toBe(0x40);
    expect((await media.mount(data.subarray(0, -1), 'bad.dsk', 'b')).ok).toBe(false);
    data[0x11f] = 0xff;
    expect((await media.mount(data, 'bad.dsk', 'b')).ok).toBe(false);
    expect((await media.mount(new Uint8Array(819199), 'bad.mgt', 'b')).ok).toBe(false);
    expect(disks.image!('b')).toBe(before);
    expect(disks.drives[1].mediaName).toBe('good.dsk');
  });
});

const rom = process.env.SAM_ROM ?? join(import.meta.dirname, '../../mcp/.cache/mgt/sam30-plc.rom');
const dos = process.env.SAM_DOS_DISK;
it.skipIf(!existsSync(rom) || !dos)('MGT 3.0 boots SAMDOS 2.0 and saves and reloads a program on drive 2', async () => {
  const m = new SamCoupeMachine('sam-coupe', null, 512);
  const { media, disks, input } = m.services;
  m.loadROM(new Uint8Array(readFileSync(rom)));
  m.reset();
  const bytes = new Uint8Array(readFileSync(dos!));
  expect((await media.mount(bytes, 'SAMDOSVersion2.0.dsk')).ok).toBe(true);
  const blank = m.descriptor.ui.blankDisk!;
  expect((await media.mount(blank.create(), blank.name, 'unit:1')).ok).toBe(true);

  function type(text: string) {
    for (const c of text) {
      expect(input.charDown!(c)).toBe(true);
      m.runUntil(4);
      input.charUp!(c);
      m.runUntil(5);
    }
  }
  m.runUntil(210);
  type(' ');
  m.runUntil(15);
  const key = { code: 'PageUp', key: 'PageUp', shift: false, ctrl: false, alt: false };
  input.keyDown(key);
  m.runUntil(4);
  input.keyUp(key);
  m.breakpoints.add(0x8009);
  m.runUntil(400);
  expect(m.cpu.pc).toBe(0x8009);
  expect(m.memory.readBlock(0x8100, 4)).toEqual(bytes.slice(41216, 41220));
  m.breakpoints.clear();
  m.runUntil(160);
  expect(m.memory.readByte(0x5bc2)).not.toBe(0);

  type('l'); // Exit to BASIC on the distribution disk's AUTO menu.
  m.runUntil(50);
  type(' ');
  m.runUntil(10);
  type('10 print 42\n');
  m.runUntil(20);
  type('save "d2:hello"\n');
  m.runUntil(160);
  expect(m.drives[0].dirty).toBe(false);
  expect(m.drives[1].dirty).toBe(true);
  const saved = disks!.save('b')!;
  expect(new TextDecoder().decode(saved.data.slice(1, 11))).toBe('hello     ');
  disks!.eject('b');
  await media.mount(saved.data, saved.name, 'b');
  type('new\n');
  m.runUntil(40);
  type(' ');
  m.runUntil(15);
  type('load "d2:hello"\n');
  m.runUntil(200);
  type('run\n');
  m.runUntil(25);
  expectBasicOutput(m, '42');
  m.destroy();
}, 20000);
