/**
 * The Commodore serial (IEC) bus and the disk drives on it, as any Commodore
 * with a serial port (the C64, the VIC-20) sees them.
 *
 * Three open-collector lines, ATN, CLK and DATA: a line is low while the
 * computer or any drive pulls it. The computer owns how it drives its side
 * (CIA 2 port A on the 64, the two VIAs on the VIC-20) and hands the bus a
 * function that reads that side back; the bus tells the drives, and answers
 * which lines the drives pull.
 *
 * Up to four drives, devices 8 to 11, each a 1541, 1541-II, 1571 or 1581. A drive's
 * place on the bus is its device number (`drive-bus.ts` keeps the list, their
 * clocks and their snapshots). A Plus/4 or C16 can also have a 1551 as
 * device 8 or 9: it is kept in the same list, one drive to a number, and run in
 * step with the others, but it is on the expansion port, where the machine
 * reaches it, and leaves the serial lines alone.
 *
 * The C128 adds a fast serial (burst) bus: the computer's CIA 1 and a 1571's
 * CIA are wired SP to SP and CNT to CNT (the bus's DATA and SRQ lines), and
 * whichever end its direction pin makes the sender shifts bytes out for the
 * other to shift in (`attachFastSerial`). Each bit is handed across as its
 * sender shifts it, to the receiver at the moment it is delivered: both ends
 * are brought up to the same time at every bus access, so a bit is seen by
 * the receiver no later than the access that follows it.
 */

import type { Mos6526 } from '@/cores/mos6526.ts';
import { CbmDriveBus } from './drive-bus.ts';
import { Drive1541 } from './drive/drive-1541.ts';
import { Drive1571 } from './drive/drive-1571.ts';
import { Drive1581 } from './drive/drive-1581.ts';
import { CBM_1551_DRIVES, driveFitsAt, type CbmDriveModel, type CbmDriveUnit } from './drive/drive-unit.ts';

/** The bits of the computer's side of the bus, as its `hostLines` reports
 *  them: a set bit is a line the computer holds low. */
export const IEC_ATN = 0x01;
export const IEC_CLK = 0x02;
export const IEC_DATA = 0x04;

/**
 * Cycles from a write to a CIA port until the drives can read it on the bus.
 * The 6526's data sheet gives its port pins up to 960 ns to follow a write, so
 * they are not there to be read until the next cycle. Loaders that send two
 * bits at a time with no handshake (Mega Starforce Remix's) are timed so
 * closely that a drive that saw the write at once would now and then answer a
 * bit pair too early, and one that saw it two cycles on, too late.
 */
const CIA_OUTPUT_DELAY = 1;

export class CbmSerialBus extends CbmDriveBus {
  /** The computer's fast serial end: its CIA, its clock in Hz, and whether its
   *  direction pin (the MMU's FSDIR) has it sending. Null on a machine without
   *  one. */
  private fastHost: { cia: Mos6526; hz: number } | null = null;
  fastHostTransmits = false;
  /** Each drive's hand-off function, made once so it can be told apart. */
  private readonly fastWires = new Map<CbmDriveUnit, (bit: number) => void>();

  /** `hostLines` reads which lines the computer holds low now
   *  (`IEC_ATN | IEC_CLK | IEC_DATA`). `make1551` builds a 1551, on a machine
   *  with the expansion port for one. */
  constructor(private readonly hostLines: () => number, private readonly make1551?: () => CbmDriveUnit) {
    super('1541');
  }

  canFit(model: CbmDriveModel, place: number): boolean {
    return driveFitsAt(model, place, this.make1551 !== undefined);
  }

  protected buildDrive(model: CbmDriveModel): CbmDriveUnit {
    if (model === '1551') return this.make1551!();
    if (model === '1581') return new Drive1581();
    if (model === '1571') return new Drive1571();
    return new Drive1541(model === '1541-II' ? model : '1541');
  }

  /** Past the last 1551 when a drive at `at` would otherwise push that one down
   *  to device 10. */
  override insertPlace(at: number): number {
    const last = this.driveModels.lastIndexOf('1551');
    return last >= at && last + 1 >= CBM_1551_DRIVES ? last + 1 : at;
  }

  /** Wire the computer's CIA (running at `hostHz`) to the fast serial pins of
   *  the drives on the bus, and the drives fitted later. */
  attachFastSerial(cia: Mos6526, hostHz: number): void {
    this.fastHost = { cia, hz: hostHz };
    cia.onShiftOut = (bit, t) => this.hostShiftedOut(bit, t);
    this.wireFastDrives();
  }

  private wireFastDrives(): void {
    if (!this.fastHost) return;
    for (const d of this._drives) {
      const cia = d.fastCia;
      if (!cia) continue;
      let wire = this.fastWires.get(d);
      if (!wire) {
        wire = (bit: number): void => this.driveShiftedOut(d, bit);
        this.fastWires.set(d, wire);
      }
      cia.onShiftOut = wire;
    }
  }

  /** The computer's CIA shifted a bit out at its cycle `t`: the drives that are
   *  listening shift it in. */
  private hostShiftedOut(bit: number, t: number): void {
    const host = this.fastHost;
    if (!host || !this.fastHostTransmits) return;
    for (const d of this._drives) {
      const cia = d.fastCia;
      if (!cia || d.fastTransmitting) continue;
      this.runDrive(d, t, host.hz);
      cia.cntEdge(cia.now, bit !== 0);
    }
  }

  /** A drive's CIA shifted a bit out: the computer, if it is listening, shifts
   *  it in. */
  private driveShiftedOut(d: CbmDriveUnit, bit: number): void {
    const host = this.fastHost;
    if (!host || this.fastHostTransmits || !d.fastTransmitting) return;
    host.cia.cntEdge(host.cia.now, bit !== 0);
  }

  /** A drive pulls CLK low. */
  get clkLow(): boolean { return this._drives.some(d => d.clkAsserted); }
  /** A drive pulls DATA low. */
  get dataLow(): boolean { return this._drives.some(d => d.dataAsserted); }

  update(): void {
    const lines = this.hostLines();
    const atn = (lines & IEC_ATN) !== 0, clk = (lines & IEC_CLK) !== 0, data = (lines & IEC_DATA) !== 0;
    for (const d of this._drives) d.setHostLines(atn, clk, data);
    this.wireFastDrives();
  }

  /** Bring the drives up to where they see a write the computer's CIA makes on
   *  its cycle `t`; the caller then makes it and calls `update`. */
  syncToWrite(t: number, hostHz: number): void { this.syncTo(t + CIA_OUTPUT_DELAY, hostHz); }
}
