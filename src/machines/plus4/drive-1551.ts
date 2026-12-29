/**
 * The Commodore 1551 disk drive (SFS 481): the 264 series' own drive, which
 * hangs off the expansion port and not the serial bus.
 *
 * It is the 1541's mechanism (`GcrDrive`) and disk format with different chips
 * round it, from Commodore's schematics 251860 (drive) and 251925 (paddle):
 *
 *  - A 6510T at 2 MHz. Its own port at `$00`/`$01` runs the mechanism: stepper
 *    phase (bits 0-1), motor (2), activity LED (3, lit when low), write-protect
 *    sensor (4, high when the disk can be written), speed zone (5-6), and in
 *    bit 7 the byte latch: high once the head has a byte the DOS has not dealt
 *    with. The DOS polls that bit; there is no 6522, and nothing reaches the
 *    CPU's overflow pin.
 *  - 2K of RAM, which A11 not being decoded puts at `$0000` and `$0800`.
 *  - A 6523 TIA in `$4000`-`$7FFF`. Port A is the eight data lines to the
 *    computer, port B the byte to and from the head, port C the control lines:
 *    STATUS (bits 0-1), DEV (2), ACK (3) and head read/write (4, low writes)
 *    out; the device jumper (5), sync (6, low in sync) and DAV (7) in. Any
 *    access to the chip's range also clears the byte latch, which the DOS does
 *    on purpose with a dummy `BIT $4000`.
 *  - The 16K DOS ROM (318008-01) at `$C000`.
 *  - A 555 on the IRQ line, running by itself at about 120 Hz: the job loop.
 *
 * The cable ends in a paddle that plugs into the expansion port, with a second
 * 6523 in it. The computer sees that chip and nothing of the drive: port A is
 * the data, port B bits 0-1 STATUS, port C bit 6 DAV out and bit 7 ACK in.
 * The paddle's PLA puts it at `$FEE0`-`$FEFF` for device 8 or `$FEC0`-`$FEDF`
 * for device 9, whichever the drive's DEV line says (high is 8), so there can
 * be two 1551s. The DOS sets DEV from the jumper when it starts, and again when
 * a program sends it the command `%8` or `%9`.
 *
 * All the lines between the two chips are pulled up, so an undriven one is high.
 * The KERNAL finds the drive by writing a value to the paddle's port A, reading
 * it back, and seeing STATUS bit 1 low, which it is not with no DOS running.
 */

import { GcrDrive } from '@/machines/shared/cbm/drive/gcr-drive.ts';
import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import { Mos6523, PORT_A, PORT_B, PORT_C } from './mos6523.ts';

export const DRIVE_1551_CLOCK_HZ = 2_000_000;
export const DRIVE_1551_ROM_SIZE = 0x4000;

/** The interrupt oscillator: a 555 with R1 120K, R2 100 ohms and C 0.1 uF. It
 *  is high for ln 2 x (R1 + R2) x C = 8.325 ms and low, which is the interrupt,
 *  for ln 2 x R2 x C = 6.93 us. In cycles of the 2 MHz clock: */
export const IRQ_PERIOD_CYCLES = 16_663;
export const IRQ_LOW_CYCLES = 14;

// Port C of the drive's TIA.
const PC_DEV = 0x04;
const PC_ACK = 0x08;
const PC_READ = 0x10;
const PC_JUMPER = 0x20;
const PC_SYNC = 0x40;
const PC_DAV = 0x80;
// Port C of the paddle's.
const PADDLE_DAV = 0x40;
const PADDLE_ACK = 0x80;

export class Drive1551 extends GcrDrive {
  readonly model = '1551' as const;
  readonly clockHz = DRIVE_1551_CLOCK_HZ;
  readonly romSize = DRIVE_1551_ROM_SIZE;
  rom: Uint8Array = new Uint8Array(DRIVE_1551_ROM_SIZE);

  /** The TIA in the drive, and the one in the paddle on the computer's side. */
  readonly tia = new Mos6523();
  readonly paddle = new Mos6523();

  /** The 6510T's port. */
  private portDir = 0;
  private portData = 0;

  constructor() {
    super();
    this.sensorFlipCycles *= 2;
  }

  protected override get quartersPerCycle(): number { return 2; }

  // ── Power ───────────────────────────────────────────────────────────────

  /** The paddle's 6523 has no reset line (its /RES pin is tied high), but a
   *  reset of the machine is a power cycle here, which clears it too. */
  override reset(): void {
    this.tia.reset();
    this.paddle.reset();
    this.tia.input.fill(0xFF);
    this.portDir = this.portData = 0;
    super.reset();
  }

  // ── The computer's side ─────────────────────────────────────────────────

  /** The device the paddle answers as, which picks its address. */
  get deviceNumber(): 8 | 9 { return this.tia.out(PORT_C) & PC_DEV ? 8 : 9; }

  /** The paddle's registers (the PLA leaves A3 and A4 out, so eight bytes
   *  repeat through its 32). */
  readPaddle(addr: number): number {
    this.wire();
    return this.paddle.read(addr);
  }

  writePaddle(addr: number, value: number): void { this.paddle.write(addr, value); }

  /** Put each end's outputs, and the board's own inputs, on the other's pins. */
  private wire(): void {
    const { tia, paddle } = this;
    const c = tia.out(PORT_C);
    const pc = paddle.out(PORT_C);
    tia.input[PORT_A] = paddle.out(PORT_A);
    paddle.input[PORT_A] = tia.out(PORT_A);
    paddle.input[PORT_B] = 0xFC | (c & 0x03);
    paddle.input[PORT_C] = c & PC_ACK ? 0xFF : 0xFF & ~PADDLE_ACK;
    let pins = 0xFF;
    if (!(pc & PADDLE_DAV)) pins &= ~PC_DAV;
    if (this.inSync) pins &= ~PC_SYNC;
    if (!(this.unit & 1)) pins &= ~PC_JUMPER;      // the jumper is closed for device 8
    tia.input[PORT_C] = pins;
  }

  // It is not on the serial bus.
  setHostLines(): void {}
  get clkAsserted(): boolean { return false; }
  get dataAsserted(): boolean { return false; }

  // ── Bus ─────────────────────────────────────────────────────────────────

  private portPins(): number {
    let v = 0x6F;
    if (this.sensorWritable()) v |= 0x10;
    if (this.byteReady) v |= 0x80;
    return v;
  }

  protected busRead(addr: number): number {
    addr &= 0xFFFF;
    if (addr < 2) {
      if (addr === 0) return this.portDir;
      return (this.portData & this.portDir) | (this.portPins() & ~this.portDir);
    }
    if (addr < 0x1000) return this.ram[addr & 0x7FF];
    if (addr >= 0xC000) return this.rom[addr & 0x3FFF];
    if (addr >= 0x4000 && addr < 0x8000) {
      this.wire();
      this.byteReady = false;
      return this.tia.read(addr);
    }
    return 0xFF;
  }

  protected busWrite(addr: number, value: number): void {
    addr &= 0xFFFF;
    if (addr < 2) {
      if (addr === 0) this.portDir = value; else this.portData = value;
      // The LED is lit by a low pin, the other way up from the other drives.
      this.followControl(this.portData ^ 0x08, this.portDir);
      return;
    }
    if (addr < 0x1000) { this.ram[addr & 0x7FF] = value; return; }
    if (addr >= 0x4000 && addr < 0x8000) {
      this.byteReady = false;
      this.tia.write(addr, value);
      if ((addr & 7) === PORT_B) this.activity++;
    }
  }

  // ── Mechanics ───────────────────────────────────────────────────────────

  protected get writeMode(): boolean { return (this.tia.out(PORT_C) & PC_READ) === 0; }
  protected get writeLatch(): number { return this.tia.out(PORT_B); }
  protected byteRead(value: number): void { this.tia.input[PORT_B] = value; }
  protected byteSignal(): void { this.byteReady = true; this.activity++; }

  // ── Running ─────────────────────────────────────────────────────────────

  /** The 555 holds the interrupt line low. Nothing starts or stops it, so its
   *  phase is the drive's own clock. */
  get irq(): boolean {
    return this.cpu.tStates % IRQ_PERIOD_CYCLES >= IRQ_PERIOD_CYCLES - IRQ_LOW_CYCLES;
  }

  runTo(target: number): void {
    if (!this.hasRom) return;
    const { cpu } = this;
    while (cpu.tStates < target) {
      cpu.setIRQ(this.irq);
      const before = cpu.tStates;
      cpu.step();
      this.advanceHead(cpu.tStates - before);
    }
  }

  // ── Debugger ────────────────────────────────────────────────────────────

  describeBus(): string {
    const c = this.tia.out(PORT_C), pc = this.paddle.out(PORT_C);
    const level = (v: number): string => (v ? 'high' : 'low');
    return `expansion port, paddle at ${this.deviceNumber === 8 ? '$FEE0' : '$FEC0'} (device ${this.deviceNumber}): STATUS ${c & 3}, DAV ${level(pc & PADDLE_DAV)}, ACK ${level(c & PC_ACK)}`;
  }

  describe(): string[] {
    const hx = (v: number): string => v.toString(16).toUpperCase().padStart(2, '0');
    const tia = (t: Mos6523): string =>
      `  ${['A', 'B', 'C'].map((p, i) => `PR${p} ${hx(t.pr[i])} DDR${p} ${hx(t.ddr[i])} pins ${hx(t.pins(i as 0 | 1 | 2))}`).join('   ')}`;
    this.wire();
    return [
      `CPU port ($00/$01)  DDR ${hx(this.portDir)}  data ${hx(this.portData)}   byte ${this.byteReady ? 'waiting' : 'none'}   speed zone ${this.zone}`,
      'TIA in the drive ($4000): A data, B head, C control',
      tia(this.tia),
      'TIA in the paddle: A data, B status, C DAV and ACK',
      tia(this.paddle),
    ];
  }

  // ── Snapshot ────────────────────────────────────────────────────────────

  /** The drive between instructions. The disk is saved separately. */
  saveState(w: StateSink): void {
    this.cpu.saveState(w);
    w.raw(this.ram);
    w.u8(this.portDir); w.u8(this.portData);
    this.tia.saveState(w);
    this.paddle.saveState(w);
    w.bool(this.byteReady);
    this.saveMechanics(w);
  }

  loadState(r: StateSource): void {
    this.cpu.loadState(r);
    r.rawInto(this.ram);
    this.portDir = r.u8(); this.portData = r.u8();
    this.tia.loadState(r);
    this.paddle.loadState(r);
    this.byteReady = r.bool();
    this.loadMechanics(r);
  }
}
