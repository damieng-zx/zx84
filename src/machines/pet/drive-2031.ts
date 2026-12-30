/**
 * The Commodore 2031 disk drive: a 1541 for the PET.
 *
 * It is the 1541's computer, mechanism and disk format (`Drive1541`: a 6502 at
 * 1 MHz, 2K of RAM, two 6522s and 16K of DOS) with an IEEE-488 connector in
 * place of the serial one, so all that differs is what the first VIA, at `$1800`,
 * is wired to. The DOS ROM (901484-03 and -05) uses it like this:
 *
 *  - Port A is the eight data lines. The bus is low for a 1; the DOS turns the
 *    byte over itself.
 *  - Port B bit 0 (ATNA) out, 1 NRFD, 2 NDAC, 3 EOI, 4 (TE) which way round the
 *    bus transceivers are, 6 DAV, and 7 ATN in, through an inverter.
 *  - CA1 is ATN, inverted too: asserting it is a rising edge.
 *
 * With TE high the drive is the talker, and its transceivers put data, DAV and
 * EOI on the bus; with it low they put NRFD and NDAC on it. When it starts up the
 * DOS has bits 0 and 1 as inputs, where the device number jumpers are.
 *
 * As on the 1541, the hardware answers ATN before the DOS can: while ATN is
 * asserted and ATNA is low, NRFD and NDAC are held low, and a drive that was
 * talking is off the data lines. IEEE-488 allows 200 ns for that, and the PET
 * depends on it: a bus on which both are high when it sends a command has
 * nothing on it. Which lines the gate holds is worked out from the two ROMs and
 * the standard, not read off a schematic.
 */

import { Drive1541 } from '@/machines/shared/cbm/drive/drive-1541.ts';
import type { CbmDriveModel, CbmDriveUnit } from '@/machines/shared/cbm/drive/drive-unit.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { IEEE_ATN, IEEE_DATA_SHIFT, IEEE_DAV, IEEE_EOI, IEEE_NDAC, IEEE_NRFD } from './ieee-lines.ts';

// VIA 1 port B.
const PB_ATNA = 0x01;
const PB_NRFD = 0x02;
const PB_NDAC = 0x04;
const PB_EOI = 0x08;
const PB_TE = 0x10;
const PB_DAV = 0x40;
const PB_ATN = 0x80;

export class Drive2031 extends Drive1541 {
  override readonly model: CbmDriveModel = '2031';
  /** The lines the computer holds low. */
  private hostPulls = 0;

  protected override get minRomSize(): number { return this.romSize; }

  override reset(): void {
    this.hostPulls = 0;
    super.reset();
  }

  // ── The bus ─────────────────────────────────────────────────────────────

  /** Tell the drive which lines the computer holds low (`IEEE_*`, and the data
   *  lines above them). */
  setHostPulls(lines: number): void {
    this.hostPulls = lines;
    const atn = (lines & IEEE_ATN) !== 0;
    if (atn !== this.atn) {
      this.atn = atn;
      this.via1.setCA1(atn);
    }
  }

  /** The lines this drive holds low. */
  get pulls(): number {
    const { orb, ddrb, ora, ddra } = this.via1;
    const low = ~orb & ddrb;                    // outputs at 0
    if (this.atn && (low & PB_ATNA) !== 0) return IEEE_NRFD | IEEE_NDAC;
    if ((orb & ddrb & PB_TE) !== 0) {
      return ((low & PB_DAV) !== 0 ? IEEE_DAV : 0) | ((low & PB_EOI) !== 0 ? IEEE_EOI : 0)
        | ((~ora & ddra & 0xFF) << IEEE_DATA_SHIFT);
    }
    return ((low & PB_NRFD) !== 0 ? IEEE_NRFD : 0) | ((low & PB_NDAC) !== 0 ? IEEE_NDAC : 0);
  }

  /** Every line that is low, whoever holds it. */
  private get low(): number {
    let v = this.hostPulls | this.pulls;
    for (const d of this.peers as readonly CbmDriveUnit[] as readonly Drive2031[]) v |= d.pulls;
    return v;
  }

  // It is not on the serial bus.
  override setHostLines(): void {}
  override get clkAsserted(): boolean { return false; }
  override get dataAsserted(): boolean { return false; }

  protected override via1Pins(): number {
    const low = this.low;
    let v = 0xFF;
    if ((low & IEEE_NRFD) !== 0) v &= ~PB_NRFD;
    if ((low & IEEE_NDAC) !== 0) v &= ~PB_NDAC;
    if ((low & IEEE_EOI) !== 0) v &= ~PB_EOI;
    if ((low & IEEE_DAV) !== 0) v &= ~PB_DAV;
    if (!this.atn) v &= ~PB_ATN;
    // Until the DOS makes ATNA an output, the jumpers are on bits 0 and 1.
    if ((this.via1.ddrb & PB_ATNA) === 0) v = (v & ~0x03) | (this.unit & 3);
    return v;
  }

  protected override busRead(addr: number): number {
    if ((addr & 0xFC00) === 0x1800) this.via1.portAInput = ~(this.low >> IEEE_DATA_SHIFT) & 0xFF;
    return super.busRead(addr);
  }

  // ── Debugger ────────────────────────────────────────────────────────────

  describeBus(): string {
    const v = this.pulls;
    const names = [[IEEE_DAV, 'DAV'], [IEEE_NRFD, 'NRFD'], [IEEE_NDAC, 'NDAC'], [IEEE_EOI, 'EOI']] as const;
    const held = names.filter(([bit]) => (v & bit) !== 0).map(([, name]) => name);
    const talking = (this.via1.orb & this.via1.ddrb & PB_TE) !== 0;
    return `IEEE-488, ${talking ? 'talking' : 'listening'}: drive pulls ${held.join(', ') || 'no control line'} low`;
  }

  override describe(): string[] {
    const lines = super.describe();
    lines[0] = 'VIA 1 IEEE-488 bus: data, handshake, ATN ($1800)';
    return lines;
  }

  // ── Snapshot ────────────────────────────────────────────────────────────

  override saveState(w: StateSink): void {
    super.saveState(w);
    w.u16(this.hostPulls);
  }

  override loadState(r: StateSource): void {
    super.loadState(r);
    this.hostPulls = r.u16();
  }
}
