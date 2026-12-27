/**
 * The Commodore 1541 disk drive: a computer of its own.
 *
 * Inside the case sit a 6502 at 1 MHz, 2K of RAM, the 16K DOS ROM and two 6522
 * VIAs. VIA 1 is the serial (IEC) bus interface; VIA 2 is the disk controller.
 * There is no floppy controller chip: the DOS finds sync, reads and writes the
 * GCR bytes itself, with only a little hardware to help:
 *
 *  - Rotation. The disk turns at 300 rpm while the motor (VIA 2 port B bit 2)
 *    is on, and the bits of the track under the head pass at one of four
 *    rates, chosen by port B bits 5-6 (the speed zone). A bit cell is 3.25 to
 *    4 CPU cycles, so a byte is 26 to 32.
 *  - Head. The stepper (port B bits 0-1) moves the head one half-track each
 *    time the 2-bit phase counts up or down by one.
 *  - Sync. Ten or more 1 bits in a row are sync: port B bit 7 reads low and
 *    the bit counter is held at zero, so the first bit after it starts a byte.
 *  - Byte ready. Every eight bits outside sync a byte is complete: it is
 *    latched onto port A, CA1 sees a falling edge and, if CA2 is held high
 *    (SOE), the CPU's overflow flag is set. The DOS polls it with `BVC *`.
 *  - Write. With CB2 held low the same eight-bit cycle runs the other way:
 *    each byte written to port A is shifted out to the head, one bit per cell,
 *    on the next byte boundary.
 *  - Serial bus. Port B bits 0/2/7 read DATA, CLK and ATN, inverted (a set bit
 *    is a line held low); bits 1 and 3 pull DATA and CLK low; bit 4 (ATNA)
 *    against ATN decides whether the hardware itself holds DATA low, which is
 *    how a drive acknowledges ATN within a microsecond, before the DOS has
 *    run a single instruction.
 *
 * The drive is brought up to the computer's time on demand (`runTo`), at
 * every access the computer makes to the bus and at the end of each frame.
 * It serves any Commodore with a serial bus (the C64, the VIC-20).
 *
 * The 1541-II of 1988 is this drive too. It has an outside power supply, a
 * smaller board and DIP switches for the device number, none of which a program
 * can see; what differs is the DOS ROM (251968-03, with fixes, SAVE"@:" among
 * them), which touches no port the older DOS does not.
 */

import { FLAG_V } from '@/cores/m6502.ts';
import { M6522 } from '@/cores/m6522.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { peerClk, peerData, type CbmDriveModel } from './drive-unit.ts';
import { GcrDrive } from './gcr-drive.ts';

export const DRIVE_CLOCK_HZ = 1_000_000;
export const DRIVE_ROM_SIZE = 0x4000;

export class Drive1541 extends GcrDrive {
  readonly model: CbmDriveModel;
  readonly clockHz: number = DRIVE_CLOCK_HZ;
  readonly romSize: number = DRIVE_ROM_SIZE;
  /** The DOS ROM (the 16K image: 325302-01 at $C000, 901229-xx at $E000; or a
   *  1541-II's 251968-03, which is both); the 1571, which builds on this class,
   *  has twice the size. */
  rom: Uint8Array = new Uint8Array(DRIVE_ROM_SIZE);
  readonly via1 = new M6522();
  readonly via2 = new M6522();

  // The serial bus lines as the computer holds them (true = pulled low).
  protected atn = false;
  protected hostClk = false;
  protected hostData = false;

  constructor(model: '1541' | '1541-II' = '1541') {
    super();
    this.model = model;
  }

  // ── Power ───────────────────────────────────────────────────────────────

  /** The least a ROM image may be and still start (a 1541 takes the 8K of the
   *  later single-ROM images). */
  protected override get minRomSize(): number { return 0x2000; }

  override reset(): void {
    this.via1.reset();
    this.via2.reset();
    this.atn = this.hostClk = this.hostData = false;
    super.reset();
  }

  // ── Debugger ────────────────────────────────────────────────────────────

  describe(): string[] {
    const hx = (v: number, w = 2): string => v.toString(16).toUpperCase().padStart(w, '0');
    const via = (v: M6522): string[] => [
      `  ORA ${hx(v.ora)} DDRA ${hx(v.ddra)}   ORB ${hx(v.orb)} DDRB ${hx(v.ddrb)}   ACR ${hx(v.acr)}  PCR ${hx(v.pcr)}`,
      `  T1 ${hx(v.t1Counter, 4)} (latch ${hx(v.t1Latch, 4)}${v.t1Running ? ', running' : ''})   T2 ${hx(v.t2Counter, 4)}${v.t2Running ? ' (running)' : ''}   SR ${hx(v.sr)}`,
      `  IFR ${hx(v.ifr)}  IER ${hx(v.ier)}  ${v.irq ? 'IRQ asserted' : ''}`.trimEnd(),
    ];
    return [
      'VIA 1 serial bus / ATN, clock, data ($1800)',
      ...via(this.via1),
      'VIA 2 disk controller ($1C00)',
      ...via(this.via2),
    ];
  }

  // ── Serial bus ──────────────────────────────────────────────────────────

  /** Tell the drive what the computer is holding low on the bus. ATN reaches VIA 1's
   *  CA1 inverted, so asserting it is a rising edge. */
  setHostLines(atn: boolean, clk: boolean, data: boolean): void {
    this.hostClk = clk;
    this.hostData = data;
    if (atn !== this.atn) {
      this.atn = atn;
      this.via1.setCA1(atn);
    }
  }

  /** VIA 1 port B bits the DOS drives: DATA out 1, CLK out 3, ATNA 4. */
  protected get iecOut(): number { return this.via1.orb & this.via1.ddrb; }

  /** The drive pulls CLK low. */
  get clkAsserted(): boolean { return (this.iecOut & 0x08) !== 0; }

  /** The drive pulls DATA low: the DOS has set DATA OUT, or the hardware
   *  acknowledges ATN by itself — an open-collector gate that pulls DATA while
   *  ATN is held and ATNA (VIA 1 PB4) is low. The DOS drives ATNA low in its
   *  idle loop and high when it is ready to talk, so the acknowledge lasts
   *  until the firmware has seen ATN. When the DOS leaves PB4 an input (as a
   *  loader that takes the drive over may, the Lucasfilm fast loader does),
   *  the undriven pin floats high and the gate does not pull. */
  get dataAsserted(): boolean {
    const out = this.iecOut;
    const atnaPin = (this.via1.ddrb & 0x10) !== 0 ? (out & 0x10) !== 0 : true;
    return (out & 0x02) !== 0 || (this.atn && !atnaPin);
  }

  // ── Bus ─────────────────────────────────────────────────────────────────

  protected via1Pins(): number {
    let v = (this.unit & 3) << 5;               // PB5/PB6: the device number, 8 + unit
    if (this.hostData || this.dataAsserted || peerData(this.peers)) v |= 0x01;
    if (this.hostClk || this.clkAsserted || peerClk(this.peers)) v |= 0x04;
    if (this.atn) v |= 0x80;
    return v;
  }

  protected via2Pins(): number {
    let v = 0x6F;
    if (!this.inSync) v |= 0x80;                // SYNC reads low while in sync
    if (this.sensorWritable()) v |= 0x10;
    return v;
  }

  protected busRead(addr: number): number {
    addr &= 0xFFFF;
    if (addr & 0x8000) return this.rom[addr & 0x3FFF];
    if (addr < 0x1800) return this.ram[addr & 0x7FF];
    if (addr < 0x1C00) {
      this.via1.portBInput = this.via1Pins();
      return this.via1.read(addr & 0x0F);
    }
    if (addr < 0x2000) {
      this.via2.portBInput = this.via2Pins();
      if ((addr & 0x0F) <= 1 || (addr & 0x0F) === 0x0F) this.byteReady = false;     // ORB, ORA
      return this.via2.read(addr & 0x0F);
    }
    return 0xFF;
  }

  protected busWrite(addr: number, value: number): void {
    addr &= 0xFFFF;
    if (addr < 0x1800) { this.ram[addr & 0x7FF] = value; return; }
    if (addr < 0x1C00) { this.via1.write(addr & 0x0F, value); return; }
    if (addr < 0x2000) {
      const reg = addr & 0x0F;
      this.via2.write(reg, value);
      if (reg <= 1 || reg === 15) this.byteReady = false;
      if (reg === 0 || reg === 2) this.updateMechanics();
      if (reg === 1 || reg === 15) this.activity++;
    }
  }

  // ── Mechanics ───────────────────────────────────────────────────────────

  /** Follow VIA 2 port B: stepper phase, motor, LED and speed zone. */
  protected updateMechanics(): void {
    this.followControl(this.via2.orb & this.via2.ddrb, this.via2.ddrb);
  }

  /** CB2 held low is write mode. */
  protected get writeMode(): boolean { return (this.via2.pcr & 0xE0) === 0xC0; }

  /** VIA 2 port A is the byte to and from the head. */
  protected get writeLatch(): number { return this.via2.ora; }
  protected byteRead(value: number): void { this.via2.portAInput = value; }

  /** A byte boundary: CA1 falls, and with CA2 held high the overflow flag is set. */
  protected byteSignal(): void {
    this.byteReady = true;
    this.activity++;
    this.via2.setCA1(true);
    this.via2.setCA1(false);
    if (((this.via2.pcr >> 1) & 7) === 7) this.cpu.p |= FLAG_V;
  }

  // ── Running ─────────────────────────────────────────────────────────────

  /** Run the drive until its clock reaches `target` cycles. */
  runTo(target: number): void {
    if (!this.hasRom) return;
    const { cpu, via1, via2 } = this;
    while (cpu.tStates < target) {
      cpu.setIRQ(via1.irq || via2.irq);
      const before = cpu.tStates;
      cpu.step();
      const n = cpu.tStates - before;
      via1.addCycles(n);
      via2.addCycles(n);
      this.advanceHead(n);
    }
  }

  // ── Snapshot ────────────────────────────────────────────────────────────

  /** The drive between instructions. The disk is saved separately. */
  saveState(w: StateSink): void {
    this.cpu.saveState(w);
    w.raw(this.ram);
    this.via1.saveState(w);
    this.via2.saveState(w);
    w.bool(this.atn); w.bool(this.hostClk); w.bool(this.hostData);
    this.saveMechanics(w);
  }

  loadState(r: StateSource): void {
    this.cpu.loadState(r);
    r.rawInto(this.ram);
    this.via1.loadState(r);
    this.via2.loadState(r);
    this.atn = r.bool(); this.hostClk = r.bool(); this.hostData = r.bool();
    this.loadMechanics(r);
  }
}
