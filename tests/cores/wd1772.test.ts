import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WD179x } from '@/cores/wd179x.ts';
import type { DskImage, DskTrack, DskSector } from '@/media/floppy/disk-image.ts';

// ── WD1772 status bits (mirror the constants in wd179x.ts) ───────────────
const ST_BUSY      = 0x01;
const ST_DRQ       = 0x02;
const ST_TRACK0    = 0x04;
const ST_RNF       = 0x10;
const ST_WRITEPROT = 0x40;
const ST_MOTORON   = 0x80;

// ── Commands ─────────────────────────────────────────────────────────────
const CMD_RESTORE = 0x00;
const CMD_SEEK    = 0x10;
const CMD_READ    = 0x80;
const CMD_WRITE   = 0xA0;

function wd1772(): WD179x {
  return new WD179x({ statusBit7: 'motor-on', formatSectorsPerTrack: 10 });
}

function sector(c: number, h: number, r: number, fill: number): DskSector {
  const data = new Uint8Array(512);
  data.fill(fill);
  return { c, h, r, n: 2, st1: 0, st2: 0, data };
}

/** One-track, single-sided image with sectors 1 and 2 on cylinder 0. */
function makeImage(): DskImage {
  const sectors = [sector(0, 0, 1, 0xAB), sector(0, 0, 2, 0xCD)];
  const sectorMap = new Map<number, number>();
  sectors.forEach((s, i) => sectorMap.set(s.r, i));
  const track: DskTrack = { sectors, sectorMap, gap3: 82, filler: 0xE5 };
  return { format: 'standard', numTracks: 1, numSides: 1, tracks: [[track]], diskFormat: 'MGT +D', protection: '' };
}

describe('WD1772 Type I (Restore/Seek)', () => {
  let wd: WD179x;
  beforeEach(() => { wd = wd1772(); });

  it('SEEK loads the data register value into the track register', () => {
    wd.writeData(40);          // desired track in the data register
    wd.writeCommand(CMD_SEEK);
    expect(wd.trackReg).toBe(40);
    expect(wd.getUnitTrack(0)).toBe(40);
    expect(wd.readStatus() & ST_TRACK0).toBe(0); // not over track 0
  });

  it('RESTORE returns the head to track 0 and sets the TRACK0 flag', () => {
    wd.writeData(10);
    wd.writeCommand(CMD_SEEK);  // move away from 0 first
    expect(wd.trackReg).toBe(10);
    wd.writeCommand(CMD_RESTORE);
    expect(wd.trackReg).toBe(0);
    expect(wd.getUnitTrack(0)).toBe(0);
    expect(wd.readStatus() & ST_TRACK0).toBeTruthy();
  });

  it('SEEK keeps the full 8-bit data-register value (no 0-79 clamp)', () => {
    wd.writeData(200);
    wd.writeCommand(CMD_SEEK);
    expect(wd.trackReg).toBe(200);
    expect(wd.getUnitTrack(0)).toBe(200);
  });

  it('STEP OUT at track 0 stays at track 0 (TR00 inhibits the pulse, no wrap)', () => {
    // 0x60 = 0110 0000: hi nibble 0x6 selects STEP OUT; bit4 ('u', update
    // track register) is clear here, so only the physical position is
    // checked, not trackReg.
    wd.writeCommand(0x60); // Step-out, u=0
    expect(wd.getUnitTrack(0)).toBe(0);
    expect(wd.readStatus() & ST_TRACK0).toBeTruthy();
  });

  it('STEP OUT with the u flag set also holds trackReg at 0, not 255', () => {
    // 0x70 = 0111 0000: STEP OUT with bit4 ('u') set.
    wd.trackReg = 5; // stale value from some earlier command
    wd.writeCommand(0x70);
    expect(wd.getUnitTrack(0)).toBe(0);
    expect(wd.trackReg).toBe(0);
  });

  it('STEP OUT below track 1 stops at track 0 instead of continuing to wrap', () => {
    wd.writeData(1);
    wd.writeCommand(CMD_SEEK); // move to track 1 first
    wd.writeCommand(0x60);     // step out -> track 0
    expect(wd.getUnitTrack(0)).toBe(0);
    wd.writeCommand(0x60);     // step out again -> stays at track 0
    expect(wd.getUnitTrack(0)).toBe(0);
  });
});

describe('WD1772 READ SECTOR', () => {
  let wd: WD179x;
  beforeEach(() => {
    wd = wd1772();
    wd.insertDisk(makeImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
  });

  it('streams the sector bytes and clears BUSY at the end', () => {
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    const s = wd.readStatus();
    expect(s & ST_BUSY).toBeTruthy();
    expect(s & ST_DRQ).toBeTruthy();
    for (let i = 0; i < 512; i++) expect(wd.readData()).toBe(0xAB);
    expect(wd.readStatus() & ST_BUSY).toBe(0);
    expect(wd.readStatus() & ST_MOTORON).toBeTruthy();
  });

  it('reports RECORD NOT FOUND for a missing sector', () => {
    wd.writeSectorReg(99);
    wd.writeCommand(CMD_READ);
    expect(wd.readStatus() & ST_RNF).toBeTruthy();
    expect(wd.readStatus() & ST_BUSY).toBe(0);
  });

  it('reports RECORD NOT FOUND when no disk is present', () => {
    const empty = wd1772();
    empty.writeSectorReg(1);
    empty.writeCommand(CMD_READ);
    expect(empty.readStatus() & ST_RNF).toBeTruthy();
  });

  it('selects a stored weak-sector copy for each read', () => {
    const image = makeImage();
    const weak = image.tracks[0][0]!.sectors[0];
    weak.copies = [new Uint8Array(512).fill(0x11), new Uint8Array(512).fill(0x22)];
    wd.insertDisk(image, 0);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.99);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    expect(wd.readData()).toBe(0x22);
    random.mockRestore();
  });
});

describe('WD1772 WRITE SECTOR', () => {
  let wd: WD179x;
  let img: DskImage;
  beforeEach(() => {
    wd = wd1772();
    img = makeImage();
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(0);
  });

  it('writes the streamed bytes into the image sector', () => {
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    expect(wd.readStatus() & ST_DRQ).toBeTruthy();
    for (let i = 0; i < 512; i++) wd.writeData(i & 0xFF);
    const data = img.tracks[0]![0]!.sectors[0].data;
    expect(data[0]).toBe(0);
    expect(data[255]).toBe(255);
    expect(data[511]).toBe(511 & 0xFF);
    expect(wd.readStatus() & ST_BUSY).toBe(0);
  });

  it('refuses to write a write-protected disk and leaves data intact', () => {
    wd.writeProtect[0] = true;
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    expect(wd.readStatus() & ST_WRITEPROT).toBeTruthy();
    expect(wd.readStatus() & ST_BUSY).toBe(0);
    // Original fill untouched.
    expect(img.tracks[0]![0]!.sectors[0].data.every(b => b === 0xAB)).toBe(true);
  });

  it('a freshly inserted disk is not dirty; a write marks it dirty', () => {
    expect(wd.isDirty(0)).toBe(false);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    expect(wd.isDirty(0)).toBe(true);
  });

  it('a write-protected (rejected) write leaves the drive clean', () => {
    wd.writeProtect[0] = true;
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    expect(wd.isDirty(0)).toBe(false);
  });

  it('clearDirty and eject both reset the flag', () => {
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    wd.clearDirty(0);
    expect(wd.isDirty(0)).toBe(false);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_WRITE);
    wd.ejectDisk(0);
    expect(wd.isDirty(0)).toBe(false);
  });
});

describe('WD1772 INDEX pulse (Type I status bit 1)', () => {
  // G+DOS proves a disk is spinning by watching status bit 1 transition 0→1
  // after a Type I / Force Interrupt command. Without the pulse it reports
  // "CHECK DISC". (Regression test for that bug.)
  it('toggles bit 1 across repeated status reads when a disk is present', () => {
    const wd = wd1772();
    wd.insertDisk(makeImage(), 0);
    wd.selectDrive(0);
    wd.writeCommand(CMD_RESTORE); // Type I → motor on
    let sawSet = false, sawClear = false;
    for (let i = 0; i < 64; i++) {
      if (wd.readStatus() & 0x02) sawSet = true; else sawClear = true;
    }
    expect(sawSet).toBe(true);   // index pulse appears
    expect(sawClear).toBe(true); // and clears — i.e. a real 0→1 edge exists
  });

  it('also pulses after a FORCE INTERRUPT (0xD0), which G+DOS issues first', () => {
    const wd = wd1772();
    wd.insertDisk(makeImage(), 0);
    wd.selectDrive(0);
    wd.writeCommand(0xD0); // Force Interrupt → Type I status
    let sawSet = false, sawClear = false;
    for (let i = 0; i < 64; i++) {
      if (wd.readStatus() & 0x02) sawSet = true; else sawClear = true;
    }
    expect(sawSet).toBe(true);
    expect(sawClear).toBe(true);
  });

  it('never sets the index bit when the drive is empty (so CHECK DISC is correct then)', () => {
    const wd = wd1772();
    wd.selectDrive(0);
    wd.writeCommand(CMD_RESTORE);
    for (let i = 0; i < 64; i++) expect(wd.readStatus() & 0x02).toBe(0);
  });

  it('does not inject the index pulse during a Type II read (bit 1 = DRQ)', () => {
    const wd = wd1772();
    wd.insertDisk(makeImage(), 0);
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ); // Type II → bit 1 is DRQ, must stay set, not toggle
    expect(wd.readStatus() & 0x02).toBeTruthy();
    expect(wd.readStatus() & 0x02).toBeTruthy();
  });
});

describe('WD1772 drive/side selection', () => {
  it('reads from the side selected via the control register', () => {
    const wd = wd1772();
    // Two-sided image: side 0 sector filled 0x11, side 1 filled 0x22.
    const mk = (h: number, fill: number): DskTrack => {
      const s = [sector(0, h, 1, fill)];
      const m = new Map<number, number>([[1, 0]]);
      return { sectors: s, sectorMap: m, gap3: 82, filler: 0xE5 };
    };
    const img: DskImage = {
      format: 'standard', numTracks: 1, numSides: 2,
      tracks: [[mk(0, 0x11), mk(1, 0x22)]], diskFormat: 'MGT +D', protection: '',
    };
    wd.insertDisk(img, 0);
    wd.selectDrive(0);
    wd.setSide(1);
    wd.writeSectorReg(1);
    wd.writeCommand(CMD_READ);
    expect(wd.readData()).toBe(0x22);
  });
});

describe('WD1772 SEEK steps relative to the Track Register', () => {
  it('moves the head DR − TR tracks, keeping a STEP-without-u offset', () => {
    const wd = wd1772();
    wd.writeData(10);
    wd.writeCommand(CMD_SEEK);          // head 10, TR 10
    wd.writeCommand(0x40);              // STEP IN, u=0: head 11, TR still 10
    expect(wd.getUnitTrack(0)).toBe(11);
    expect(wd.trackReg).toBe(10);
    wd.writeData(20);
    wd.writeCommand(CMD_SEEK);          // 10 steps in from head 11
    expect(wd.trackReg).toBe(20);
    expect(wd.getUnitTrack(0)).toBe(21);
  });

  it('a seek whose TR is ahead of the head stops at the track-0 stop', () => {
    const wd = wd1772();
    wd.trackReg = 5;                    // head really at 0
    wd.writeData(0);
    wd.writeCommand(CMD_SEEK);          // 5 steps out from track 0
    expect(wd.getUnitTrack(0)).toBe(0);
    expect(wd.trackReg).toBe(0);
  });

  it('a seek sets the direction a following STEP uses', () => {
    const wd = wd1772();
    wd.writeData(10);
    wd.writeCommand(CMD_SEEK);          // stepping in
    wd.writeData(4);
    wd.writeCommand(CMD_SEEK);          // stepping out
    wd.writeCommand(0x20);              // STEP (same direction), u=0
    expect(wd.getUnitTrack(0)).toBe(3);
  });
});

describe('WD1772 has no side compare', () => {
  it('bits 1 and 3 of READ SECTOR (P/h on the 1772) do not reject a side-0 ID', () => {
    const wd = wd1772();
    wd.insertDisk(makeImage(), 0);      // sectors stored with h=0
    wd.selectDrive(0);
    wd.setSide(0);
    wd.writeSectorReg(1);
    wd.writeCommand(0x8A);              // on a 1793 this would compare for side 1
    expect(wd.readStatus() & ST_RNF).toBe(0);
    expect(wd.readData()).toBe(0xAB);
  });

  it('bits 1 and 3 of WRITE SECTOR do not reject a side-0 ID either', () => {
    const wd = wd1772();
    wd.insertDisk(makeImage(), 0);
    wd.selectDrive(0);
    wd.writeSectorReg(1);
    wd.writeCommand(0xAA);
    expect(wd.readStatus() & ST_RNF).toBe(0);
  });
});

// WD1770/1772 data sheet: status bit 7 reflects the MOTOR ON output, which
// goes off after nine idle revolutions (1.8 s at 300 rpm, 90 frames of 50 Hz).
describe('WD1772 MOTOR ON', () => {
  it('stays on for nine idle revolutions, and status bit 7 follows it off', () => {
    const wd = wd1772();
    wd.insertDisk(makeImage(), 0);
    wd.writeCommand(CMD_RESTORE);
    for (let f = 0; f < 89; f++) wd.tickFrame();
    expect(wd.readStatus() & ST_MOTORON).toBe(ST_MOTORON);
    for (let f = 0; f < 2; f++) wd.tickFrame();
    expect(wd.debugState().status & ST_MOTORON).toBe(0);
    expect(wd.readStatus() & ST_MOTORON).toBe(0);
  });
});

describe('WD1772 with no drive selected', () => {
  it('moves no head, sees no track 0 and reads and writes nothing', () => {
    const wd = wd1772();
    const image = makeImage();
    wd.insertDisk(image, 0);
    wd.writeData(5); wd.writeCommand(CMD_SEEK);
    wd.driveSelected = false;
    wd.writeCommand(CMD_RESTORE);
    expect(wd.readStatus() & (ST_TRACK0 | ST_RNF)).toBe(ST_RNF);   // seek error
    expect(wd.getUnitTrack(0)).toBe(5);
    wd.driveSelected = true;
    wd.writeCommand(CMD_RESTORE);
    wd.driveSelected = false;
    wd.writeSectorReg(1);
    for (const cmd of [CMD_READ, CMD_WRITE]) {
      wd.writeCommand(cmd);
      expect(wd.readStatus() & (ST_RNF | ST_DRQ | ST_BUSY)).toBe(ST_RNF);
    }
    expect(image.tracks[0][0]!.sectors[0].data[0]).toBe(0xAB);
  });
});

describe('WD1772 WRITE PROTECT input', () => {
  it('is active for an empty drive only when the drives report it so', () => {
    for (const emptyProtected of [false, true]) {
      const wd = wd1772();
      wd.emptyProtected = emptyProtected;
      wd.writeCommand(CMD_RESTORE);
      expect(wd.readStatus() & ST_WRITEPROT).toBe(emptyProtected ? ST_WRITEPROT : 0);
      wd.insertDisk(makeImage(), 0);
      wd.writeCommand(CMD_RESTORE);
      expect(wd.readStatus() & ST_WRITEPROT).toBe(0);
    }
  });
});
