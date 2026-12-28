import { describe, expect, it } from 'vitest';
import { MtxMachine } from '@/machines/mtx/mtx-machine.ts';
import {
  MTX_TYPE03_SIZE,
  MTX_TYPE07_SIZE,
  parseMtxMfloppy,
} from '@/media/floppy/mtx-mfloppy.ts';
import { attachHfeBitstream, serializeHFE } from '@/media/floppy/hfe.ts';

/** The hosted CP/M system disk is an HFE, so the boot-disk tests feed one in. */
function systemDiskHfe(firstByte = 0): Uint8Array {
  const raw = new Uint8Array(MTX_TYPE07_SIZE);
  raw[0] = firstByte;
  const image = parseMtxMfloppy(raw);
  attachHfeBitstream(image);
  return serializeHFE(image);
}

function machine(): MtxMachine {
  const m = new MtxMachine('mtx512', null);
  m.reset();
  return m;
}

describe('Memotech FDX/SDX disk expansion', () => {
  it('maps the controller registers and drive latch at ports 10h-14h', () => {
    const m = machine();
    const raw = new Uint8Array(MTX_TYPE07_SIZE);
    raw[0] = 0xA5;
    m.loadDisk(parseMtxMfloppy(raw), 0);

    // Drive 0, side 0, motor on and ready, double density.
    m.cpu.portOut(0x14, 0x1C);
    expect(m.cpu.portIn(0x14)).toBe(0x28);

    m.cpu.portOut(0x11, 0);
    m.cpu.portOut(0x12, 1);
    m.cpu.portOut(0x10, 0x80);
    expect(m.cpu.portIn(0x14)).toBe(0xA8);
    expect(m.cpu.portIn(0x13)).toBe(0xA5);

    for (let i = 1; i < 256; i++) m.cpu.portIn(0x13);
    expect(m.cpu.portIn(0x14)).toBe(0x68);
  });

  it('uses control bits 0 and 1 to select the second drive and side', () => {
    const m = machine();

    m.cpu.portOut(0x14, 0x1F);

    expect(m.fdc.currentDrive).toBe(1);
    expect(m.fdc.side).toBe(1);
    expect(m.fdx.motorOn).toBe(true);
    expect(m.fdx.doubleDensity).toBe(true);
  });

  it('routes .mfloppy media to both historical FDX drive slots', async () => {
    const m = machine();
    const image = new Uint8Array(MTX_TYPE07_SIZE);

    const result = await m.services.media.mount(image, 'system.mfloppy', 'unit:1');

    expect(result).toMatchObject({ ok: true, target: 'b' });
    expect(m.services.disks.drives[1]).toMatchObject({
      id: 'b',
      label: 'Drive C:',
      loaded: true,
      mediaName: 'system.mfloppy',
    });
    expect(m.services.disks.save('b')).toMatchObject({
      name: 'system.mfloppy',
    });
  });

  it('accepts the explicit Type 07 extension used by MEMU', async () => {
    const m = machine();

    const result = await m.services.media.mount(
      new Uint8Array(MTX_TYPE07_SIZE),
      'blank.mfloppy-07',
    );

    expect(result).toMatchObject({ ok: true, target: 'a' });
  });

  it('mounts, detects, and saves 40-track Type 03 images', async () => {
    const m = machine();

    const result = await m.services.media.mount(
      new Uint8Array(MTX_TYPE03_SIZE),
      'original.mfloppy-03',
    );

    expect(result).toMatchObject({ ok: true, target: 'a' });
    expect(m.services.disks.image('a')).toMatchObject({
      numTracks: 40,
      numSides: 2,
      diskFormat: 'Memotech Type 03',
    });
    expect(m.services.disks.save('a')).toMatchObject({
      name: 'original.mfloppy-03',
      data: { length: MTX_TYPE03_SIZE },
    });
  });

  it('declares and decodes the public Type 07 CP/M system disk only for the CP/M profile', () => {
    const m = machine();
    expect(m.services.disks.bootDisk).toBeNull();

    m.setCpmSystemEnabled(true);
    const request = m.services.disks.bootDisk;
    expect(request?.source).toBe(
      'https://zx84files.bitsparse.com/library/memotech/disks/Dave07Sys.hfe',
    );
    expect(request?.cacheKey).toBe('disk-mtx-cpm-dave07');

    m.services.disks.insert('a', request!.parse(systemDiskHfe(0xA5)), '');

    expect(m.services.disks.drives[0]).toMatchObject({
      id: 'a',
      label: 'Drive B:',
      loaded: true,
      mediaName: '',
    });
    expect(m.fdc.getDiskImage(0)?.tracks[0][0]?.sectors[0].data[0]).toBe(0xA5);
  });

  it('boots the hidden CP/M disk with a type-43 SiDisc drive when 512 KiB is fitted', () => {
    const m = machine();
    m.set512kRamEnabled(true);
    m.setCpmSystemEnabled(true);
    const request = m.services.disks.bootDisk!;
    const image = request.parse(systemDiskHfe());
    if (image instanceof Uint8Array) throw new Error('Expected parsed MTX floppy image');
    const startup = image.tracks[0][0]!.sectors[0].data.subarray(0x10, 0x30);

    expect(new TextDecoder().decode(startup))
      .toBe('CONFIG B:07\rSIDISC\rCONFIG F:43\r\0');
    m.services.disks.insert('a', image, '');

    m.set512kRamEnabled(false);
    const restored = image.tracks[0][0]!.sectors[0].data.subarray(0x10, 0x1D);
    expect(new TextDecoder().decode(restored)).toBe('CONFIG B:07\r\0');
  });

  it('does not rewrite startup commands on an explicitly mounted disk', () => {
    const m = machine();
    const raw = new Uint8Array(MTX_TYPE07_SIZE);
    raw.set(new TextEncoder().encode('CUSTOM\r'), 0x10);
    const image = parseMtxMfloppy(raw);
    m.services.disks.insert('a', image, 'custom.mfloppy');

    m.set512kRamEnabled(true);

    const startup = image.tracks[0][0]!.sectors[0].data.subarray(0x10, 0x17);
    expect(new TextDecoder().decode(startup)).toBe('CUSTOM\r');
  });
});
