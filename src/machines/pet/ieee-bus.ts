/**
 * The PET's IEEE-488 bus and the disk drives on it.
 *
 * Sixteen lines, all open collector and all low when they are true: eight of
 * data (DIO1-8), three that hand each byte across (DAV, "the data is valid";
 * NRFD, "not ready for data"; NDAC, "data not accepted") and five that manage
 * the bus, of which the PET and its drives use two: ATN, which says that the
 * bytes on the bus are commands, and EOI, which marks the last byte of a file.
 *
 * A listener holds NDAC low until it has taken a byte, and NRFD while it is not
 * ready for the next, so a bus of several devices goes at the pace of the
 * slowest. All of it is done by software at both ends, so the PET and its drives
 * must agree on the time at every access: the machine brings the drives up to
 * its cycle (`syncTo`) before it looks at a line or moves one.
 *
 * Who pulls what is passed about as one number: the control lines in the low
 * byte (`IEEE_*`) and the data lines in the next, a set bit being a line held low.
 */

import { CbmDriveBus } from '@/machines/shared/cbm/drive-bus.ts';
import type { CbmDriveModel, CbmDriveUnit } from '@/machines/shared/cbm/drive/drive-unit.ts';
import { Drive2031 } from './drive-2031.ts';
import { IEEE_DATA_SHIFT } from './ieee-lines.ts';

export class IeeeBus extends CbmDriveBus {
  /** `hostLines` reads which lines the computer holds low now. */
  constructor(private readonly hostLines: () => number) { super('2031'); }

  /** Any device number will do; the bus takes the one drive built here. */
  canFit(model: CbmDriveModel, _place: number): boolean { return model === '2031'; }

  protected buildDrive(_model: CbmDriveModel): CbmDriveUnit { return new Drive2031(); }

  update(): void {
    const lines = this.hostLines();
    for (const d of this._drives) (d as Drive2031).setHostPulls(lines);
  }

  /** The lines the drives hold low between them. */
  get drivePulls(): number {
    let v = 0;
    for (const d of this._drives) v |= (d as Drive2031).pulls;
    return v;
  }

  /** The lines that are low now, whoever holds them. */
  get low(): number { return this.hostLines() | this.drivePulls; }

  /** The data lines as levels, the way a port reads them. */
  get data(): number { return ~(this.low >> IEEE_DATA_SHIFT) & 0xFF; }
}
