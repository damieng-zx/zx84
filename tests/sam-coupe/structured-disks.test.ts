import { describe, expect, it } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { parseSamDisk, samDiskFormat, saveSamDisk } from '@/media/floppy/sam-disk.ts';
import { crcCcitt } from '@/utils/crc-ccitt.ts';

// Synthetic payloads. The explicit ID bytes below are from the local SAM
// SDF disks. Use the disk CRC helper only to populate unrelated tracks.
function sdf() {
  const bytes = new Uint8Array(983040);
  for (let t = 0; t < 160; t++) {
    const c = t % 80, h = t < 80 ? 0 : 1;
    const crc = crcCcitt([0xa1, 0xa1, 0xa1, 0xfe, c, h, 1, 2]);
    bytes.set([1, 0, 0, c, h, 1, 2, crc >> 8, crc & 255], t * 6144);
  }
  // Head 0 cylinder 4 has sector 4 (1024 bytes) followed by sector 1 (512).
  bytes.set([2, 0, 0, 4, 0, 4, 3, 0xef, 0x4a], 24576);
  bytes[25608] = 0x9a;
  bytes.set([0, 0, 4, 0, 1, 2, 0, 0x9e, 0x31], 25609);
  bytes.set([1, 0, 0, 0, 1, 1, 2, 0xfd, 0x5f, 0x77], 491520);
  return bytes;
}

describe('SAM structured disk imports', () => {
  it('preserves SDF physical order, mixed sector sizes, both sides and edited data', () => {
    const bytes = sdf();
    const disk = parseSamDisk(bytes, 'disk.SDF');
    const track = disk.tracks[4][0]!;
    expect(track.sectors.map(s => [s.r, s.data.length])).toEqual([[4, 1024], [1, 512]]);
    expect(track.sectors[0].data[1023]).toBe(0x9a);
    expect(track.sectors[track.sectorMap.get(1)!].data[0]).toBe(0x31);
    expect(disk.tracks[0][1]!.sectors[0].data[0]).toBe(0x77);
    track.sectors[1].data[511] = 0xaa;
    expect(bytes[26128]).toBe(0);
    const saved = saveSamDisk(disk, 'edited');
    expect(saved.name).toBe('edited.sdf');
    bytes[26128] = 0xaa;
    expect(Buffer.from(saved.data).equals(bytes)).toBe(true);
  });

  it('retains the SDF container in a portable state and falls back to DSK for a deleted mark', async () => {
    const m = new SamCoupeMachine('sam-coupe', null, 512);
    m.reset();
    const { media, disks, snapshots } = m.services;
    expect(media.accepts().map(a => a.ext)).toEqual(expect.arrayContaining(['.sdf', '.td0']));
    expect((await media.mount(sdf(), 'game.sdf', 'b')).ok).toBe(true);
    const state = await snapshots!.save('samstate');
    disks!.eject('b');
    expect((await media.mount(state, 'test.samstate')).ok).toBe(true);
    expect(disks!.save('b')!.name).toBe('game.sdf');
    disks!.image!('b')!.tracks[4][0]!.sectors[0].st2 = 0x40;
    const saved = disks!.save('b')!;
    expect(saved.name).toBe('game.dsk');
    expect(parseSamDisk(saved.data, saved.name).tracks[4][0]!.sectors[0].st2).toBe(0x40);
    m.destroy();
  });

  it('rejects invalid IDs, unrecognized flags, track overflow and nonzero padding', () => {
    const bytes = sdf();
    expect(() => parseSamDisk(bytes.subarray(0, -1), 'short.sdf')).toThrow(/length/);
    for (const offset of [1, 2, 3, 4, 6, 8, 6143]) {
      const bad = bytes.slice();
      bad[offset] ^= 1;
      expect(() => parseSamDisk(bad, 'bad.sdf')).toThrow(/SDF/);
    }
    // Six 1024-byte sectors cannot fit alongside their headers.
    bytes[24576] = 6;
    for (const [i, crc] of [0x10bf, 0x45ec, 0x76dd, 0xef4a, 0xdc7b, 0x8928].entries()) {
      bytes.set([0, 0, 4, 0, i + 1, 3, crc >> 8, crc & 255], 24577 + 1032 * i);
    }
    expect(() => parseSamDisk(bytes, 'overflow.sdf')).toThrow(/exceeds track/);
  });

  it('imports a repeat-encoded Teledisk sector and exports its decoded bytes as extended DSK', () => {
    const bytes = Uint8Array.of(
      84, 68, 0, 82, 21, 0, 4, 0, 0, 2, 8, 246,
      1, 0, 0, 148, 0, 0, 1, 2, 0, 231,
      5, 0, 1, 0, 1, 0x12, 0x34, 255,
    );
    const disk = parseSamDisk(bytes, 'test.td0');
    expect(samDiskFormat(disk)).toBe('td0');
    const saved = saveSamDisk(disk, 'test');
    expect(saved.name).toBe('test.dsk');
    const sector = parseSamDisk(saved.data, saved.name).tracks[0][0]!.sectors[0];
    expect([sector.data.length, sector.st1, sector.st2]).toEqual([512, 0, 0]);
    expect([...sector.data.slice(-4)]).toEqual([0x12, 0x34, 0x12, 0x34]);
    expect(() => parseSamDisk(bytes.subarray(0, -2), 'cut.td0')).toThrow(/truncated/);
  });
});
