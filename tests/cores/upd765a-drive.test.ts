/**
 * uPD765A drive behaviour a machine opts into: READY that follows the motor, and
 * a head that moves in 80-track steps over a disc recorded with 40.
 *
 * Status register 3 bit 5 is the drive's READY line (NEC data sheet). A 40-track
 * disc has its tracks twice as far apart, so an 80-track drive finds track n
 * under position 2n, and still partly under 2n + 1.
 */
import { describe, expect, it } from 'vitest';
import type { DskImage, DskTrack } from '@/media/floppy/disk-image.ts';
import { UPD765A } from '@/cores/upd765a.ts';

const READY = 0x20;

/** A disc whose every track holds one sector, saying which track it is. */
function disc(tracks: number, empty = 0): DskImage {
  const track = (c: number): DskTrack => ({
    sectors: [{ c, h: 0, r: 1, n: 2, st1: 0, st2: 0, data: new Uint8Array(512).fill(c) }],
    sectorMap: new Map([[1, 0]]), gap3: 82, filler: 0xE5,
  });
  const none: DskTrack = { sectors: [], sectorMap: new Map(), gap3: 82, filler: 0xE5 };
  return {
    format: 'standard', numTracks: tracks + empty, numSides: 1, diskFormat: '', protection: '',
    tracks: Array.from({ length: tracks + empty }, (_, c) => [c < tracks ? track(c) : none]),
  };
}

const command = (fdc: UPD765A, ...bytes: number[]): void => { for (const byte of bytes) fdc.writeData(byte); };

function st3(fdc: UPD765A): number {
  command(fdc, 0x04, 0);
  return fdc.readData();
}

/** The cylinder in the first ID under the head at `position`, by Read ID. */
function idAt(fdc: UPD765A, position: number): number {
  command(fdc, 0x0F, 0, position, 0x08);
  fdc.readData(); fdc.readData();
  command(fdc, 0x4A, 0);
  const result = Array.from({ length: 7 }, () => fdc.readData());
  return result[3];
}

function drive(image: DskImage, fine: boolean): UPD765A {
  const fdc = new UPD765A();
  fdc.motorOn = true;
  fdc.fineSteps[0] = fine;
  fdc.insertDisk(image, 0);
  return fdc;
}

describe('uPD765A READY', () => {
  it('follows the motor only where the machine says so', () => {
    const fdc = new UPD765A();
    fdc.insertDisk(disc(40), 0);
    fdc.motorOn = false;
    expect(st3(fdc) & READY).toBe(READY);
    fdc.readyNeedsMotor = true;
    expect(st3(fdc) & READY).toBe(0);
    fdc.motorOn = true;
    expect(st3(fdc) & READY).toBe(READY);
  });
});

describe('uPD765A 80-track drive', () => {
  it('finds each track of a 40-track disc under two positions', () => {
    const fdc = drive(disc(40), true);
    expect([0, 1, 2, 3, 78, 79].map(position => idAt(fdc, position))).toEqual([0, 0, 1, 1, 39, 39]);
  });

  it('reads an 80-track disc, and any disc in a 40-track drive, as it stands', () => {
    expect([1, 78].map(position => idAt(drive(disc(80), true), position))).toEqual([1, 78]);
    expect([1, 39].map(position => idAt(drive(disc(40), false), position))).toEqual([1, 39]);
  });

  it('goes by the tracks recorded, not the room in the image', () => {
    expect(idAt(drive(disc(40, 40), true), 2)).toBe(1);
  });

  it('formats a 40-track disc into an 80-track one', () => {
    const fdc = drive(disc(40), true);
    // Position 2 was over track 1. Afterwards it is a track of its own, and
    // position 3 still holds what track 1 left there.
    command(fdc, 0x0F, 0, 2, 0x08);
    fdc.readData(); fdc.readData();
    command(fdc, 0x4D, 0, 2, 1, 0x52, 0xE5);
    command(fdc, 2, 0, 1, 2);
    for (let i = 0; i < 7; i++) fdc.readData();
    expect([1, 2, 3, 4].map(position => idAt(fdc, position))).toEqual([0, 2, 1, 2]);
  });
});
