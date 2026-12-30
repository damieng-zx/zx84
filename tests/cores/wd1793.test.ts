import { describe, it, expect } from 'vitest';
import { WD179x } from '@/cores/wd179x.ts';
import type { DskImage, DskTrack, DskSector } from '@/media/floppy/disk-image.ts';

const ST_BUSY    = 0x01;
const ST_CRCERR  = 0x08;
const ST_RNF     = 0x10;
const ST_RECTYPE = 0x20; // Type II read: record type (deleted-data mark)
const ST_BIT7    = 0x80; // NOT READY on the 1793

const CMD_RESTORE   = 0x00;
const CMD_READ      = 0x80;
const CMD_READ_MULTI = 0x90;
const CMD_WRITE     = 0xA0;
const CMD_WRITETRACK = 0xF0;

function wd1793(): WD179x {
  return new WD179x({ statusBit7: 'not-ready', formatSectorsPerTrack: 16 });
}

/** One-track single-sided TR-DOS-geometry image (16 × 256-byte sectors). */
function trdImage(fill = 0xAB): DskImage {
  const sectors: DskSector[] = [];
  const sectorMap = new Map<number, number>();
  for (let s = 0; s < 16; s++) {
    const data = new Uint8Array(256); data.fill(fill);
    sectors.push({ c: 0, h: 0, r: s + 1, n: 1, st1: 0, st2: 0, data });
    sectorMap.set(s + 1, s);
  }
  const track: DskTrack = { sectors, sectorMap, gap3: 0x2A, filler: 0 };
  return { format: 'standard', numTracks: 1, numSides: 1, tracks: [[track]], diskFormat: 'TR-DOS', protection: '' };
}

describe('WD1793 status bit 7 = NOT READY', () => {
  it('sets bit 7 after a Type I command when no disk is present', () => {
    const wd = wd1793();
    wd.selectDrive(0);
    wd.writeCommand(CMD_RESTORE);
    expect(wd.readStatus() & ST_BIT7).toBe(ST_BIT7); // not ready
  });

  it('clears bit 7 when a disk is present (drive ready)', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.writeCommand(CMD_RESTORE);
    expect(wd.readStatus() & ST_BIT7).toBe(0); // ready
  });
});

describe('WD1793 INTRQ / DRQ lines', () => {
  it('INTRQ set (command complete) and DRQ clear after a Type I command', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.writeCommand(CMD_RESTORE); // Type I completes instantly → not busy
    expect(wd.intrq).toBe(true);
    expect(wd.drq).toBe(false);
  });

  it('INTRQ clear (busy) and DRQ set during a Type II read transfer', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ); // BUSY|DRQ until the buffer is drained
    expect(wd.intrq).toBe(false);
    expect(wd.drq).toBe(true);
  });
});

describe('WD1793 WRITE TRACK finalises at 16 sectors', () => {
  it('rebuilds a 16-sector TR-DOS track from the format stream', () => {
    const wd = wd1793();
    const img = trdImage(); // reuse geometry; we overwrite cylinder 0
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeCommand(CMD_WRITETRACK);

    // Feed 16 sectors: each is an ID field (0xFE, C,H,R,N) then a data field
    // (0xFB + 256 bytes). The parser finalises the track at 16 sectors.
    for (let r = 1; r <= 16; r++) {
      wd.writeData(0xFE);
      wd.writeData(0);      // C
      wd.writeData(0);      // H
      wd.writeData(r);      // R
      wd.writeData(1);      // N (256 bytes)
      wd.writeData(0xFB);   // data address mark
      for (let b = 0; b < 256; b++) wd.writeData(r); // fill with the sector no.
    }

    const track = img.tracks[0]![0]!;
    expect(track.sectors.length).toBe(16);
    expect(track.sectors.map(s => s.r).sort((a, b) => a - b))
      .toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    // Each sector's data is its own R value; sector 5's byte 0 is 5.
    const s5 = track.sectors[track.sectorMap.get(5)!];
    expect(s5.data.length).toBe(256);
    expect(s5.data[0]).toBe(5);
    expect(wd.readStatus() & ST_BUSY).toBe(0); // command finished
  });
});

describe('WD1793 Type II status — record type and CRC error', () => {
  function readSector(wd: WD179x, r: number, bytes = 256): number {
    wd.writeSectorReg(r);
    wd.writeCommand(CMD_READ);
    const status = wd.readStatus();
    for (let i = 0; i < bytes; i++) wd.readData();
    return status;
  }

  it('READ SECTOR reports bit 5 (record type) for a sector stored with a deleted-data mark', () => {
    const wd = wd1793();
    const img = trdImage();
    img.tracks[0][0]!.sectors[0].st2 = 0x40; // DDAM
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(0);
    const status = readSector(wd, 1);
    expect(status & ST_RECTYPE).toBeTruthy();
    // Completion status (after the buffer drains) still carries the flag.
    expect(wd.readStatus() & ST_RECTYPE).toBeTruthy();
  });

  it('READ SECTOR leaves bit 5 clear for a normal data-mark sector', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    const status = readSector(wd, 1);
    expect(status & ST_RECTYPE).toBe(0);
  });

  it('READ SECTOR reports bit 3 (CRC error) for a sector flagged with a data CRC error', () => {
    const wd = wd1793();
    const img = trdImage();
    img.tracks[0][0]!.sectors[0].st1 = 0x20; // data field CRC error
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(0);
    const status = readSector(wd, 1);
    expect(status & ST_CRCERR).toBeTruthy();
  });

  it('a0 (bit 0) on WRITE SECTOR marks the sector with a deleted-data address mark', () => {
    const wd = wd1793();
    const img = trdImage();
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE | 0x01); // a0=1 -> deleted-data mark
    for (let i = 0; i < 256; i++) wd.writeData(0xEE);
    expect(img.tracks[0][0]!.sectors[0].st2 & 0x40).toBeTruthy();

    // A subsequent read now reports the record-type bit.
    const status = readSector(wd, 1);
    expect(status & ST_RECTYPE).toBeTruthy();
  });

  it('a0=0 on WRITE SECTOR clears a previously-set deleted-data mark', () => {
    const wd = wd1793();
    const img = trdImage();
    img.tracks[0][0]!.sectors[0].st2 = 0x40; // starts deleted
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE); // a0=0 -> normal data mark
    for (let i = 0; i < 256; i++) wd.writeData(0x11);
    expect(img.tracks[0][0]!.sectors[0].st2 & 0x40).toBe(0);
  });
});

describe('WD1793 multi-sector READ termination', () => {
  it('reads through consecutive sectors when each R+1 is found', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ_MULTI);
    // Drain sectors 1..15 (256 bytes each) — each finishRead should chain
    // straight into the next sector's DRQ instead of completing.
    for (let s = 1; s < 15; s++) {
      for (let i = 0; i < 256; i++) wd.readData();
      const status = wd.readStatus();
      expect(status & ST_BUSY).toBeTruthy();
      expect(wd.readSectorReg()).toBe(s + 1);
    }
  });

  it('ends in RECORD NOT FOUND once R+1 is absent (real hardware behaviour)', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0); // sectors 1..16 only
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(16); // last sector on the track
    wd.writeCommand(CMD_READ_MULTI);
    for (let i = 0; i < 256; i++) wd.readData();
    const status = wd.readStatus();
    expect(status & ST_BUSY).toBe(0);
    expect(status & ST_RNF).toBeTruthy();
  });
});

describe('WD1793 Type II ID search — cylinder must match the Track Register', () => {
  // trdImage's sectors are all stored with C=0. The physical head position
  // (headTrack) and the Track Register normally move together, but a STEP
  // without the 'u' flag — or directly poking trackReg, as here — can desync
  // them, which is exactly the technique some protections use.
  it('READ SECTOR fails RNF when the Track Register does not match the ID field', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.trackReg = 5; // desynced from the physical position (still 0)
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    expect(wd.readStatus() & ST_RNF).toBeTruthy();
  });

  it('READ SECTOR succeeds when the Track Register matches the ID field', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0); // trackReg defaults to 0, matching every sector's C
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    expect(wd.readStatus() & ST_RNF).toBe(0);
  });
});

describe('WD1793 Type II side compare (S/C command bits)', () => {
  const CMD_READ_SIDE0 = 0x82; // C=1 (enable), S=0 -> compare for side 0
  const CMD_READ_SIDE1 = 0x8A; // C=1 (enable), S=1 -> compare for side 1

  it('accepts a sector whose stored side matches the S bit', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0); // sectors stored with h=0
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ_SIDE0);
    expect(wd.readStatus() & ST_RNF).toBe(0);
  });

  it('rejects (RNF) a sector whose stored side does not match the S bit', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0); // sectors stored with h=0
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ_SIDE1);
    expect(wd.readStatus() & ST_RNF).toBeTruthy();
  });

  it('side compare is off by default (C=0): a stored-side mismatch is not checked', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ); // C=0, S=0 — no comparison performed
    expect(wd.readStatus() & ST_RNF).toBe(0);
  });
});

describe('WD1793 READ ADDRESS rotation', () => {
  const CMD_READ_ADDRESS = 0xC0;

  function readOneId(wd: WD179x): number {
    wd.writeCommand(CMD_READ_ADDRESS);
    wd.readData();               // track
    wd.readData();               // side
    const sector = wd.readData(); // sector
    wd.readData(); wd.readData(); wd.readData(); // size, CRC hi/lo
    return sector;
  }

  it('returns successive ID fields on repeated calls instead of always the first', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    expect(readOneId(wd)).toBe(1);
    expect(readOneId(wd)).toBe(2);
    expect(readOneId(wd)).toBe(3);
  });

  it('wraps back to the first ID field after the last one on the track', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0); // 16 sectors
    wd.selectDrive(0);
    wd.setSide(0);
    for (let i = 0; i < 16; i++) readOneId(wd);
    expect(readOneId(wd)).toBe(1); // wrapped
  });
});

describe('WD1793 READ TRACK on an empty track', () => {
  const CMD_READ_TRACK = 0xE0;

  it('reports RECORD NOT FOUND instead of handing back undefined for a sector-less track', () => {
    const wd = wd1793();
    const emptyTrack: DskTrack = { sectors: [], sectorMap: new Map(), gap3: 0x2A, filler: 0 };
    const img: DskImage = {
      format: 'standard', numTracks: 1, numSides: 1,
      tracks: [[emptyTrack]], diskFormat: 'TR-DOS', protection: '',
    };
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeCommand(CMD_READ_TRACK);
    expect(wd.readStatus() & ST_RNF).toBeTruthy();
    expect(wd.readStatus() & ST_BUSY).toBe(0);
    expect(wd.readData()).not.toBe(undefined);
  });

  it('still streams data normally for a populated track', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(0x42), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeCommand(CMD_READ_TRACK);
    expect(wd.readStatus() & ST_BUSY).toBeTruthy();
    expect(wd.readData()).toBe(0x42);
  });
});

describe('WD1793 command register ignores writes while BUSY', () => {
  it('a command issued mid-transfer does not overwrite the in-flight read', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(0x11), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ); // BUSY|DRQ, streaming sector 1's 256 bytes
    expect(wd.readData()).toBe(0x11); // one byte consumed
    wd.writeSectorReg(2);
    wd.writeCommand(CMD_READ); // rogue re-issue while still BUSY — must be dropped
    // The original transfer keeps streaming sector 1's data undisturbed.
    for (let i = 0; i < 255; i++) expect(wd.readData()).toBe(0x11);
    expect(wd.readStatus() & ST_BUSY).toBe(0);
  });

  it('FORCE INTERRUPT is always accepted, even while BUSY, and aborts the transfer', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    expect(wd.readStatus() & ST_BUSY).toBeTruthy();
    wd.writeCommand(0xD0); // Force Interrupt
    expect(wd.readStatus() & ST_BUSY).toBe(0);
  });
});

describe('WD1793 WRITE SECTOR clears stale weak-sector copies', () => {
  it('a write to a weak sector drops its copies, so later reads see the new data deterministically', () => {
    const wd = wd1793();
    const img = trdImage();
    const weak = img.tracks[0][0]!.sectors[0];
    weak.copies = [new Uint8Array(256).fill(0x11), new Uint8Array(256).fill(0x22)];
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(0);

    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    for (let i = 0; i < 256; i++) wd.writeData(0x99);
    expect(weak.copies).toBe(undefined);

    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    for (let i = 0; i < 256; i++) expect(wd.readData()).toBe(0x99);
  });
});

describe('WD1793 Type I verify (V bit)', () => {
  const CMD_SEEK_V = 0x14; // SEEK with V=1 (bit 2)

  it('sets the seek-error bit (shares ST_RNF) when the destination track has no matching ID', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0); // only cylinder 0 exists
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeData(5); // seek target has no track in the image at all
    wd.writeCommand(CMD_SEEK_V);
    expect(wd.readStatus() & ST_RNF).toBeTruthy();
  });

  it('clears the seek-error bit when the destination track\'s ID matches the Track Register', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeData(0); // the image's only track, ID C=0 matches the post-seek TR=0
    wd.writeCommand(CMD_SEEK_V);
    expect(wd.readStatus() & ST_RNF).toBe(0);
  });

  it('V=0 (default) never checks the ID field, even seeking to a non-existent track', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeData(5);
    wd.writeCommand(0x10); // plain SEEK, V=0
    expect(wd.readStatus() & ST_RNF).toBe(0);
  });
});

describe('WD1793 Type I verify searches every ID on the track', () => {
  const CMD_SEEK_V = 0x14;
  function imageOf(sectors: DskSector[]): DskImage {
    const sectorMap = new Map<number, number>();
    sectors.forEach((s, i) => sectorMap.set(s.r, i));
    return {
      format: 'standard', numTracks: 1, numSides: 1, diskFormat: '', protection: '',
      tracks: [[{ sectors, sectorMap, gap3: 0x2A, filler: 0 }]],
    };
  }
  const sec = (c: number, r: number, st1 = 0, st2 = 0): DskSector =>
    ({ c, h: 0, r, n: 1, st1, st2, data: new Uint8Array(256) });

  it('verifies when a later ID field matches even though the first does not', () => {
    const wd = wd1793();
    wd.insertDisk(imageOf([sec(7, 1), sec(0, 2)]), 0);
    wd.selectDrive(0);
    wd.writeData(0);
    wd.writeCommand(CMD_SEEK_V);
    expect(wd.readStatus() & ST_RNF).toBe(0);
  });

  it('a matching ID with an ID CRC error does not verify, and flags CRC ERROR', () => {
    const wd = wd1793();
    wd.insertDisk(imageOf([sec(0, 1, 0x20, 0x00)]), 0);
    wd.selectDrive(0);
    wd.writeData(0);
    wd.writeCommand(CMD_SEEK_V);
    const st = wd.readStatus();
    expect(st & ST_RNF).toBe(ST_RNF);
    expect(st & ST_CRCERR).toBe(ST_CRCERR);
  });

  it('a data CRC error (DE with DD) does not spoil the ID field', () => {
    const wd = wd1793();
    wd.insertDisk(imageOf([sec(0, 1, 0x20, 0x20)]), 0);
    wd.selectDrive(0);
    wd.writeData(0);
    wd.writeCommand(CMD_SEEK_V);
    expect(wd.readStatus() & (ST_RNF | ST_CRCERR)).toBe(0);
  });
});

describe('WD1793 multi-sector WRITE termination', () => {
  it('ends in RECORD NOT FOUND once R+1 is absent, after writing the last sector', () => {
    const wd = wd1793();
    const img = trdImage();             // sectors 1..16
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.writeSectorReg(16);
    wd.writeCommand(0xB0);              // WRITE SECTOR, multi
    for (let i = 0; i < 256; i++) wd.writeData(0x5A);
    const status = wd.readStatus();
    expect(status & ST_BUSY).toBe(0);
    expect(status & ST_RNF).toBe(ST_RNF);
    expect(img.tracks[0][0]!.sectors[15].data.every(b => b === 0x5A)).toBe(true);
  });

  it('a single-sector write still ends cleanly', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.writeSectorReg(16);
    wd.writeCommand(CMD_WRITE);
    for (let i = 0; i < 256; i++) wd.writeData(0x5A);
    expect(wd.readStatus() & (ST_BUSY | ST_RNF)).toBe(0);
  });
});

// WD1793 datasheet, Write Track / Write Sector: the first data byte must be
// loaded within a few byte times of DRQ. If the CPU does not, LOST DATA (status
// bit 2) is set, INTRQ is raised and the command terminates with nothing
// written. TR-DOS relies on this: with its step-rate register holding a BASIC
// token it issues a seek-style command word of 0xFF — which decodes as WRITE
// TRACK — and simply waits for INTRQ, never servicing DRQ.
describe('WD1793 LOST DATA on an unserviced write command', () => {
  const ST_DRQ = 0x02;
  const ST_LOST = 0x04;
  const lossy = () => new WD179x({ statusBit7: 'not-ready', formatSectorsPerTrack: 16, lostDataPolls: 8 });
  const poll = (wd: WD179x, n: number) => { for (let i = 0; i < n; i++) wd.readStatus(); };

  it('terminates WRITE TRACK (including the 0xFF command word) with LOST DATA and INTRQ', () => {
    for (const cmd of [CMD_WRITETRACK, 0xF4, 0xFF]) {
      const wd = lossy();
      wd.insertDisk(trdImage(), 0);
      wd.selectDrive(0);
      wd.writeCommand(cmd);
      expect(wd.drq).toBe(true);        // DRQ is offered first...
      expect(wd.intrq).toBe(false);
      poll(wd, 64);                     // ...and never serviced
      const status = wd.readStatus();
      expect(status & ST_BUSY).toBe(0);
      expect(status & ST_LOST).toBe(ST_LOST);
      expect(wd.intrq).toBe(true);
      expect(wd.drq).toBe(false);
    }
  });

  it('leaves the disk untouched when WRITE TRACK is abandoned', () => {
    const wd = lossy();
    const img = trdImage(0xAB);
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.writeCommand(0xFF);
    poll(wd, 64);
    expect(img.tracks[0][0]!.sectors).toHaveLength(16);
    expect(img.tracks[0][0]!.sectors.every(s => s.data.every(b => b === 0xAB))).toBe(true);
  });

  it('terminates WRITE SECTOR with LOST DATA and writes nothing', () => {
    const wd = lossy();
    const img = trdImage(0xAB);
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    poll(wd, 64);
    const status = wd.readStatus();
    expect(status & ST_BUSY).toBe(0);
    expect(status & ST_LOST).toBe(ST_LOST);
    expect(img.tracks[0][0]!.sectors[0].data.every(b => b === 0xAB)).toBe(true);
  });

  it('does not abort while the first byte is still within its window', () => {
    const wd = lossy();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    poll(wd, 1);
    expect(wd.readStatus() & ST_DRQ).toBe(ST_DRQ);
    expect(wd.intrq).toBe(false);
  });

  it('lets a CPU that services DRQ promptly finish the write, however long it takes', () => {
    const wd = lossy();
    const img = trdImage(0xAB);
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    poll(wd, 2);                        // a couple of polls, then the first byte arrives
    wd.writeData(0x5A);
    poll(wd, 200);                      // slow remainder must not trip the timeout
    for (let i = 1; i < 256; i++) wd.writeData(0x5A);
    expect(wd.readStatus() & (ST_BUSY | ST_LOST)).toBe(0);
    expect(img.tracks[0][0]!.sectors[0].data.every(b => b === 0x5A)).toBe(true);
  });

  it('is off by default, so other WD179x hosts keep waiting for the CPU', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.writeCommand(CMD_WRITETRACK);
    poll(wd, 1000);
    expect(wd.readStatus() & ST_BUSY).toBe(ST_BUSY);
    expect(wd.drq).toBe(true);
  });
});

/**
 * READ ADDRESS (Type III) status and ID bytes. WD179x datasheet, status register
 * summary for READ ADDRESS: bit 7 NOT READY, bit 6 0, bit 5 0, bit 4 RNF,
 * bit 3 CRC ERROR (of the ID field), bit 2 LOST DATA, bit 1 DRQ, bit 0 BUSY.
 * The six bytes are track, side, sector, length and the two CRC bytes recorded
 * after the ID field (CRC-CCITT, x^16 + x^12 + x^5 + 1, preset to ones, over
 * the A1 A1 A1 FE sync/mark and the four ID bytes).
 */
describe('WD1793 READ ADDRESS status and CRC bytes', () => {
  const CMD_READ_ADDRESS = 0xC0;

  /** The Beta Disk turns real address CRCs on; the shared default is zeros. */
  const wd1793 = () => new WD179x({ statusBit7: 'not-ready', formatSectorsPerTrack: 16, addressCrc: true });

  /** Feed bytes through the CCITT polynomial MSB first. Over an ID field
   *  followed by its own correct CRC the register ends at zero. */
  function ccittResidue(bytes: number[]): number {
    let crc = 0xFFFF;
    for (const b of bytes) {
      for (let i = 7; i >= 0; i--) {
        const fb = ((crc >> 15) ^ (b >> i)) & 1;
        crc = (crc << 1) & 0xFFFF;
        if (fb) crc ^= 0x1021;
      }
    }
    return crc;
  }

  function readId(wd: WD179x): number[] {
    wd.writeCommand(CMD_READ_ADDRESS);
    const id: number[] = [];
    for (let i = 0; i < 6; i++) id.push(wd.readData());
    return id;
  }

  it('returns the ID field followed by the CRC that checks it', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    const id = readId(wd);
    expect(id.slice(0, 4)).toEqual([0, 0, 1, 1]);
    expect(ccittResidue([0xA1, 0xA1, 0xA1, 0xFE, ...id])).toBe(0);
    expect(wd.readStatus() & ST_CRCERR).toBe(0);
  });

  it('reports CRC ERROR, and a CRC that does not check, for an ID stored with a bad CRC', () => {
    const wd = wd1793();
    const img = trdImage();
    img.tracks[0][0]!.sectors[0].st1 = 0x20; // DE without DD: ID field CRC error
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    const id = readId(wd);
    expect(ccittResidue([0xA1, 0xA1, 0xA1, 0xFE, ...id])).not.toBe(0);
    expect(wd.readStatus() & ST_CRCERR).toBe(ST_CRCERR);
  });

  it('keeps bit 5 clear after a READ SECTOR of a deleted-data sector left it set', () => {
    const wd = wd1793();
    const img = trdImage();
    img.tracks[0][0]!.sectors[0].st2 = 0x40; // DDAM on sector 1
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    for (let i = 0; i < 256; i++) wd.readData();
    expect(wd.readStatus() & ST_RECTYPE).toBe(ST_RECTYPE); // the read's own status
    readId(wd);
    expect(wd.readStatus() & 0xE0).toBe(0); // READY, no write protect, bit 5 = 0
  });

  it('keeps CRC ERROR from a data-CRC sector out of a later READ ADDRESS', () => {
    const wd = wd1793();
    const img = trdImage();
    img.tracks[0][0]!.sectors[0].st1 = 0x20;
    img.tracks[0][0]!.sectors[0].st2 = 0x20; // DE + DD: data field CRC error only
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    for (let i = 0; i < 256; i++) wd.readData();
    expect(wd.readStatus() & ST_CRCERR).toBe(ST_CRCERR);
    readId(wd); // sector 1's ID itself is good
    expect(wd.readStatus() & ST_CRCERR).toBe(0);
  });
});

/**
 * Beta 128 wiring: the 1793's READY input is fed from its own HLD (head load)
 * output, not from the drive (the 'head-load' option). The head loads on any
 * command, so status bit 7 reads READY after one whether or not a disk is in
 * the drive, and NOT READY only before the first command (and after the head
 * unloads).
 */
describe('WD1793 READY from HLD (Beta 128 wiring)', () => {
  const beta = () => new WD179x({ statusBit7: 'head-load', formatSectorsPerTrack: 16, addressCrc: true });

  it('reads READY after a command even with no disk in the drive', () => {
    const wd = beta();
    wd.selectDrive(0);
    wd.writeCommand(CMD_RESTORE);
    expect(wd.readStatus() & ST_BIT7).toBe(0);
  });

  it('ends a READ ADDRESS with no disk in RNF, with bit 7 clear', () => {
    const wd = beta();
    wd.selectDrive(1);
    wd.writeCommand(0xC0);
    const st = wd.readStatus();
    expect(st & ST_RNF).toBe(ST_RNF);
    expect(st & 0xE0).toBe(0);
  });

  it('reads NOT READY before any command has loaded the head', () => {
    const wd = beta();
    wd.insertDisk(trdImage(), 0);
    expect(wd.readStatus() & ST_BIT7).toBe(ST_BIT7);
  });

  it('drops READY once the head unloads after the idle timeout', () => {
    const wd = beta();
    wd.writeCommand(CMD_RESTORE);
    for (let f = 0; f < 200; f++) wd.tickFrame();
    expect(wd.readStatus() & ST_BIT7).toBe(ST_BIT7);
  });

  it('still has the 1793 side compare (it is a 1793, not a 1770)', () => {
    const wd = beta();
    const img = trdImage();
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ | 0x02 | 0x08); // C=1, S=1: IDs carry side 0, so RNF
    expect(wd.readStatus() & ST_RNF).toBe(ST_RNF);
  });
});

/**
 * The datasheet's Read Sector: a byte the host does not collect in time is lost
 * (status bit 2), the transfer carries on regardless, and BUSY drops at the end
 * of the sector. The option counts looks at the chip as the passing of time.
 */
describe('WD1793 LOST DATA on a read nobody collects', () => {
  const ST_LOST = 0x04;
  const reading = (cmd = CMD_READ, unreadDataPolls?: number) => {
    const wd = new WD179x({ statusBit7: 'not-ready', formatSectorsPerTrack: 16, unreadDataPolls });
    wd.insertDisk(trdImage(), 0);
    wd.selectDrive(0);
    wd.writeSectorReg(1);
    wd.writeCommand(cmd);
    return wd;
  };
  const poll = (wd: WD179x, n: number) => { for (let i = 0; i < n; i++) wd.readStatus(); };

  it('ends READ SECTOR and READ ADDRESS with LOST DATA and INTRQ', () => {
    for (const cmd of [CMD_READ, CMD_READ_MULTI, 0xC0]) {
      const wd = reading(cmd, 100);
      expect(wd.readStatus() & ST_BUSY).toBe(ST_BUSY);
      poll(wd, 100);
      expect(wd.readStatus() & (ST_BUSY | ST_LOST)).toBe(ST_LOST);
      expect(wd.intrq).toBe(true);
      expect(wd.drq).toBe(false);
    }
  });

  it('counts from the last byte taken, so a slow host still gets the whole sector', () => {
    const wd = reading(CMD_READ, 100);
    for (let i = 0; i < 256; i++) {
      poll(wd, 60);
      expect(wd.readData()).toBe(0xAB);
    }
    expect(wd.readStatus() & (ST_BUSY | ST_LOST)).toBe(0);
  });

  it('gives the next command the full wait again', () => {
    const wd = reading(CMD_READ, 100);
    poll(wd, 90);
    wd.writeCommand(0xD0);   // force interrupt
    wd.writeCommand(CMD_READ);
    poll(wd, 90);
    expect(wd.readStatus() & ST_BUSY).toBe(ST_BUSY);
  });

  it('waits for ever where the option is unset', () => {
    const wd = reading();
    poll(wd, 20000);
    expect(wd.readStatus() & ST_BUSY).toBe(ST_BUSY);
  });
});

// FD179x data sheet, Force Interrupt: with a command under execution "the Busy
// status bit is reset, and the rest of the status bits are unchanged"; with none,
// the status bits "are updated or cleared" and show the Type I meanings.
describe('WD1793 FORCE INTERRUPT status', () => {
  const ST_TRACK0 = 0x04;             // Type I meaning of bit 2

  it('reports Type I status when no command was running', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.writeCommand(0xD0);
    expect(wd.readStatus() & (ST_BUSY | ST_TRACK0)).toBe(ST_TRACK0);
  });

  it('does not turn a stopped read into Type I status', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);     // the head is on track 0
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    wd.readData();
    wd.writeCommand(0xD0);
    // Bit 2 is LOST DATA for a read, and none was lost.
    expect(wd.readStatus()).toBe(0);
    expect(wd.drq).toBe(false);
    expect(wd.intrq).toBe(true);
  });

  it('keeps the record type of the sector being read', () => {
    const img = trdImage();
    img.tracks[0][0]!.sectors[0].st2 = 0x40;   // a deleted-data mark
    const wd = wd1793();
    wd.insertDisk(img, 0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    wd.readData();
    wd.writeCommand(0xD0);
    expect(wd.readStatus()).toBe(ST_RECTYPE);
  });

  it('returns to Type I status on a second one, now that the chip is idle', () => {
    const wd = wd1793();
    wd.insertDisk(trdImage(), 0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    wd.writeCommand(0xD0);
    wd.writeCommand(0xD0);
    expect(wd.readStatus() & ST_TRACK0).toBe(ST_TRACK0);
  });
});

// FD179x data sheet, Read/Write Sector with m = 1: the chip goes on to the next
// sector number until it "exceeds the number of sectors on the track or until
// the Force Interrupt command is loaded", and RECORD NOT FOUND comes only after
// five revolutions of searching. A host that counts bytes stops it in between.
describe('WD1793 multi-sector command running off the track, with BUSY modelled', () => {
  const busy = () => { const wd = wd1793(); wd.pulseBusy = true; wd.insertDisk(trdImage(), 0); return wd; };

  it('is still searching, with no error, when the last byte has been read', () => {
    const wd = busy();
    wd.writeSectorReg(15);
    wd.writeCommand(CMD_READ_MULTI);
    for (let i = 0; i < 512; i++) wd.readData();
    expect(wd.readStatus() & (ST_BUSY | ST_RNF)).toBe(ST_BUSY);
    wd.writeCommand(0xD0);
    expect(wd.readStatus()).toBe(0);
  });

  it('does the same for a write', () => {
    const wd = busy();
    wd.writeSectorReg(16);
    wd.writeCommand(0xB0);
    for (let i = 0; i < 256; i++) wd.writeData(0x55);
    expect(wd.readStatus() & (ST_BUSY | ST_RNF)).toBe(ST_BUSY);
    wd.writeCommand(0xD0);
    expect(wd.readStatus()).toBe(0);
  });

  it('ends in RECORD NOT FOUND if nothing stops it', () => {
    const wd = busy();
    wd.writeSectorReg(16);
    wd.writeCommand(CMD_READ_MULTI);
    for (let i = 0; i < 256; i++) wd.readData();
    for (let i = 0; i < 20; i++) wd.readStatus();
    expect(wd.readStatus() & (ST_BUSY | ST_RNF)).toBe(ST_RNF);
  });
});

describe('WD1793 with READY tied high', () => {
  it('never reports NOT READY, even with the drive empty', () => {
    const wd = new WD179x({ statusBit7: 'ready', formatSectorsPerTrack: 10 });
    expect(wd.readStatus() & ST_BIT7).toBe(0);
    wd.writeCommand(CMD_RESTORE);
    expect(wd.readStatus() & ST_BIT7).toBe(0);
  });
});

// FD179x data sheet, Read Sector: the data address mark must follow the ID field
// within 30 (FM) or 43 (MFM) bytes, or the command ends in RECORD NOT FOUND.
// Write Sector lays a new mark, data field and CRC after the ID.
describe('WD1793 sectors with a missing or bad data field', () => {
  const NO_MARK = [0x01, 0x01], BAD_DATA = [0x20, 0x20], BAD_ID = [0x20, 0x00];
  const withFault = ([st1, st2]: number[]) => {
    const img = trdImage();
    Object.assign(img.tracks[0][0]!.sectors[0], { st1, st2 });
    const wd = wd1793();
    wd.insertDisk(img, 0);
    wd.writeSectorReg(1);
    return wd;
  };
  const write = (wd: WD179x) => { wd.writeCommand(CMD_WRITE); for (let i = 0; i < 256; i++) wd.writeData(0x77); };
  const read = (wd: WD179x) => {
    wd.writeCommand(CMD_READ);
    const first = wd.readData();
    for (let i = 1; i < 256; i++) wd.readData();
    return [first, wd.readStatus()];
  };

  it('ends a read of a sector with no data mark in RECORD NOT FOUND', () => {
    const wd = withFault(NO_MARK);
    wd.writeCommand(CMD_READ);
    expect(wd.readStatus() & (ST_BUSY | ST_RNF)).toBe(ST_RNF);
  });

  it.each([['no data mark', NO_MARK], ['a data CRC error', BAD_DATA]])('a write mends %s', (_, fault) => {
    const wd = withFault(fault);
    write(wd);
    expect(read(wd)).toEqual([0x77, 0]);
  });

  it('a write leaves a CRC error in the ID field', () => {
    const wd = withFault(BAD_ID);
    write(wd);
    expect(read(wd)).toEqual([0x77, ST_CRCERR]);
  });
});
