/**
 * The CD 90-640 disk controller, for both machines: a WD1770, a control register
 * and a 1,984-byte ROM. Its ROM finds out for itself which machine it is in.
 *
 * In the machine's I/O page, 10-13 are the WD1770 (command and status, track,
 * sector, data) and 18 is the control register:
 *
 *   bit 0  side
 *   bit 1  first drive, bit 2 second drive
 *   bit 7  1 = single density (128-byte sectors), 0 = double (256)
 *
 * The ROM reads bit 7 back. That the other bits read back too, and that a reset
 * clears them all, is from MAME. DOS counts each side of a disk as a drive: the
 * first drive has 0 and 1, the second 2 and 3.
 *
 * Nothing here can interrupt the CPU: the ROM watches BUSY and DRQ. The WD1770 runs
 * the motors itself. The ROM times a turn of the disk by the index pulse, and
 * refuses to work unless it takes 196 to 204 ms, so the chip runs on the CPU's
 * clock, at a cycle to the microsecond.
 *
 * Settled from the ROM itself (CRC 5114C0A5); see docs/plans/thomson.md.
 */

import { WD1772 } from '@/cores/wd1772.ts';
import type { AuxRomRequest } from '@/machines/machine.ts';
import { crc32 } from '@/machines/shared/state-io.ts';

export const DISK_ROM_SIZE = 0x7C0;
export const DISK_ROM_CRC = 0x5114C0A5;
/** Where the host keeps the ROM once the user has loaded it. */
export const DISK_ROM_KEY = 'thomson-cd90-640-rom';
/** The physical drives it can take. */
export const DISK_DRIVES = 2;

const SIDE = 0x01, DRIVE_0 = 0x02, DRIVE_1 = 0x04, SINGLE_DENSITY = 0x80;
const CHIP_AT = 0x10, CONTROL_AT = 0x18;

export function isDiskRom(data: Uint8Array): boolean {
  return data.length === DISK_ROM_SIZE && crc32(data) === DISK_ROM_CRC;
}

export function diskRomRequest(apply: (data: Uint8Array) => void): AuxRomRequest {
  return {
    expectedBytes: DISK_ROM_SIZE,
    cacheKey: DISK_ROM_KEY, source: 'thomson/cd90-640.rom',
    fetchingMsg: 'Fetching the CD 90-640 disk controller ROM…',
    loadedMsg: (n) => `CD 90-640 disk controller ROM loaded (${n} bytes)`,
    failMsg: 'No CD 90-640 disk controller ROM: load cd90-640.rom to fit the drives',
    failId: 'cd90-640', apply, awaitLoad: true,
  };
}

export class DiskInterface {
  readonly fdc = new WD1772({ variant: '1770', wholeTurnFormat: true });
  rom: Uint8Array | null = null;
  /** The drives are wanted. They are there once the controller has its ROM. */
  wanted = false;
  /** What was last written to the control register. */
  control = 0;
  /** Accesses to the chip since the frame began. */
  accesses = 0;

  get present(): boolean { return this.wanted && this.rom !== null; }

  /** The physical drive selected, or -1. */
  get drive(): number { return this.control & DRIVE_0 ? 0 : this.control & DRIVE_1 ? 1 : -1; }
  get side(): number { return this.control & SIDE; }

  /** The reset line, with the CPU's cycle counter back at 0. */
  reset(): void {
    this.fdc.reset();
    this.accesses = 0;
    this.setControl(0);
  }

  setControl(value: number): void {
    this.control = value;
    this.fdc.selectDrive(this.drive);
    this.fdc.singleDensity = (value & SINGLE_DENSITY) !== 0;
  }

  /** `at` is the offset in the I/O page, `t` the CPU's cycle. */
  read(at: number, t: number): number {
    if (at === CONTROL_AT) return this.control;
    if ((at & 0x3C) !== CHIP_AT) return 0xFF;
    this.accesses++;
    this.fdc.advanceTo(t);
    return this.fdc.read(at & 3, this.side);
  }

  peek(at: number): number {
    if (at === CONTROL_AT) return this.control;
    return (at & 0x3C) === CHIP_AT ? this.fdc.peek(at & 3) : 0xFF;
  }

  write(at: number, value: number, t: number): void {
    if (at !== CONTROL_AT && (at & 0x3C) !== CHIP_AT) return;
    this.fdc.advanceTo(t);
    if (at === CONTROL_AT) { this.setControl(value); return; }
    this.accesses++;
    this.fdc.write(at & 3, this.side, value);
  }
}
