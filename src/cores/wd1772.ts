import type { StateSink, StateSource } from '@/utils/state-stream.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { WD179x } from './wd179x.ts';

// 8 MHz WD/VL1772 or WD1770. Deadlines are absolute microseconds.
// Sector images carry IDs and bytes, not actual gap lengths or index position.
const REV = 200_000;
const BYTE_MFM = 32, BYTE_FM = 64;
// The sector ID precedes the payload. Use the documented write-gate interval as
// the minimum separation on sector-only images: 22 bytes in double density and 11
// in single, which is the same time.
const ID_GAP = 22 * BYTE_MFM;
/** Step rates by the command's low two bits. */
const STEPS_1772 = [6000, 12000, 2000, 3000], STEPS_1770 = [6000, 12000, 20000, 30000];
/** The closing gap has to be fed too: a CRC mark takes the time of two bytes. */
const CRC_MARK = 0xF7;
const BUSY = 1, DRQ = 2, LOST = 4, RNF = 16, PROTECT = 64, MOTOR = 128;

export interface Wd1772Options {
  /** The WD1770 steps more slowly: 20 and 30 ms where the 1772 has 2 and 3. */
  readonly variant?: '1770' | '1772';
  /** WRITE TRACK starts at the index hole and ends when it comes round again, and
   *  not with the tenth sector. */
  readonly wholeTurnFormat?: boolean;
}

/**
 * One motor and controller. The WD179x handles IDs, head positioning, CRC,
 * sector chaining and formatting. A separate data latch clocks that engine
 * independently of CPU polls. No interrupt callbacks are needed for polling.
 *
 * Most hosts have one drive on the chip, which is drive 0 here. One with more
 * selects them itself (`selectDrive`); the chip's motor output turns them all.
 */
export class WD1772 {
  private readonly chip: WD179x;
  private readonly steps: readonly number[];
  /** The settling time a Type II or III command can ask for: 30 ms on the 1770. */
  private readonly settle: number;
  private readonly wholeTurnFormat: boolean;
  private command = 0;
  private status = 0;
  private data = 0;
  private side = 0;
  private lost = 0;
  private first = false;
  private phase: 'idle' | 'start' | 'sector' | 'byte' | 'finish' = 'idle';
  private next = Infinity;
  private motorStart = 0;
  private motorEnd = 0;
  private now = 0;
  private irq = false;
  private indexIrq = Infinity;

  constructor(options: Wd1772Options = {}) {
    this.steps = options.variant === '1770' ? STEPS_1770 : STEPS_1772;
    this.settle = options.variant === '1770' ? 30_000 : 15_000;
    this.wholeTurnFormat = options.wholeTurnFormat ?? false;
    this.chip = new WD179x({
      statusBit7: 'motor-on', sideCompare: false, addressCrc: true,
      formatSectorsPerTrack: 10, deferWriteMark: true,
      trackBytes: this.wholeTurnFormat ? REV / BYTE_MFM : undefined,
    });
  }

  // ── Drives ────────────────────────────────────────────────────────────

  /** The drive the host selects, or -1 for none. */
  get drive(): number { return this.chip.driveSelected ? this.chip.currentDrive : -1; }
  selectDrive(unit: number): void {
    this.chip.driveSelected = unit >= 0;
    if (unit >= 0) this.chip.selectDrive(unit);
  }
  /** Which drives are there. */
  get connected(): boolean[] { return this.chip.connected; }
  /** The density input: high for single density. */
  get singleDensity(): boolean { return this.chip.singleDensity; }
  set singleDensity(on: boolean) { this.chip.setDensity(on); }
  private get byteTime(): number { return this.singleDensity ? BYTE_FM : BYTE_MFM; }
  private get wired(): boolean { return this.chip.driveSelected && this.chip.connected[this.chip.currentDrive]; }

  getDiskImage(unit: number): DskImage | null { return this.chip.getDiskImage(unit); }
  getUnitTrack(unit: number): number { return this.chip.getUnitTrack(unit); }
  isDirty(unit: number): boolean { return this.chip.isDirty(unit); }
  clearDirty(unit: number): void { this.chip.clearDirty(unit); }
  isProtected(unit: number): boolean { return this.chip.writeProtect[unit]; }
  setProtected(unit: number, on: boolean): void {
    if (on && this.busy && this.writing && unit === this.chip.currentDrive) {
      this.chip.writeCommand(0xd0);
      this.finish(PROTECT);
    }
    this.chip.writeProtect[unit] = on;
  }
  /** The drive a format has finished in, once; or -1. */
  takeFormattedUnit(): number {
    const unit = this.chip.formattedUnit;
    this.chip.formattedUnit = -1;
    return unit;
  }

  // ── The selected drive ────────────────────────────────────────────────

  get image(): DskImage | null { return this.chip.getDiskImage(this.chip.currentDrive); }
  get track(): number { return this.chip.currentTrack; }
  get sector(): number { return this.chip.readSectorReg(); }
  get dirty(): boolean { return this.isDirty(this.chip.currentDrive); }
  get writeProtected(): boolean { return this.isProtected(this.chip.currentDrive); }
  set writeProtected(on: boolean) { this.setProtected(this.chip.currentDrive, on); }
  /** The time it has been run up to. */
  get time(): number { return this.now; }
  get motorOn(): boolean { return this.now < this.motorEnd; }
  get busy(): boolean { return this.phase !== 'idle'; }
  /** A Type II or III command is under way. */
  get transferring(): boolean { return this.busy && this.command >= 0x80; }
  get writing(): boolean { return (this.command & 0xe0) === 0xa0 || this.command >= 0xf0; }
  get interruptRequest(): boolean { return this.irq; }

  takeFormatted(): boolean { return this.takeFormattedUnit() >= 0; }

  reset(): void {
    this.chip.formattedUnit = -1;
    this.chip.reset();
    this.command = this.data = this.lost = this.side = 0;
    this.status = 0;
    this.phase = 'idle';
    this.now = this.motorEnd = this.motorStart = 0;
    this.next = this.indexIrq = Infinity;
    this.irq = false;
  }

  saveState(w: StateSink): void {
    w.u8(this.command); w.u8(this.status); w.u8(this.data); w.u8(this.side);
    w.u8(this.lost); w.bool(this.first); w.str(this.phase);
    w.f64(this.next); w.f64(this.motorStart); w.f64(this.motorEnd); w.f64(this.now);
    w.bool(this.irq); w.f64(this.indexIrq); w.bool(this.writeProtected);
    this.chip.saveState(w);
  }

  /** Mount the image first so the transfer buffer can reattach to its sector. */
  loadState(r: StateSource): void {
    this.command = r.u8(); this.status = r.u8(); this.data = r.u8(); this.side = r.u8();
    this.lost = r.u8(); this.first = r.bool();
    const phase = r.str();
    if (phase !== 'idle' && phase !== 'start' && phase !== 'sector' && phase !== 'byte' && phase !== 'finish') {
      throw new Error('Invalid WD1772 phase');
    }
    this.phase = phase;
    this.next = r.f64(); this.motorStart = r.f64(); this.motorEnd = r.f64(); this.now = r.f64();
    this.irq = r.bool(); this.indexIrq = r.f64();
    const protect = r.bool();
    if (this.side > 1 || !Number.isSafeInteger(this.now) || this.now < 0 ||
        !Number.isSafeInteger(this.motorStart) || this.motorStart < 0 ||
        !(this.motorEnd >= 0) || !(this.indexIrq >= 0) ||
        (this.busy ? !Number.isSafeInteger(this.next) || this.next < this.now : this.next !== Infinity)) {
      throw new Error('Invalid WD1772 timing');
    }
    this.chip.loadState(r);
    this.chip.writeProtect[this.chip.currentDrive] = protect;
  }

  mount(image: DskImage | null, dirty = false, unit = 0): void {
    // Cancel transfers before detaching the old buffer. Keep the physical head.
    if (this.busy && unit === this.chip.currentDrive) this.issue(0xd0);
    this.chip.formattedUnit = -1;
    if (image) this.chip.insertDisk(image, unit, dirty);
    else this.chip.ejectDisk(unit);
  }

  advanceTo(us: number): void {
    while (this.next <= us) {
      this.now = this.next;
      if (this.phase === 'start') this.start();
      else if (this.phase === 'sector') this.startTransfer();
      else if (this.phase === 'byte') this.clockByte();
      else this.finish(this.status & ~BUSY);
    }
    this.now = us;
    if (us >= this.indexIrq && this.image) {
      this.irq = true;
      this.indexIrq = Infinity;
    }
  }

  // Sector images approximate the ID fields as equally spaced in track order.
  private idDelay(at: number): number | undefined {
    const track = this.image?.tracks[this.track]?.[this.side];
    const index = track?.sectorMap.get(this.sector);
    if (!track || index === undefined) return;
    const offset = Math.floor(index * REV / track.sectors.length);
    return (offset + REV - (at - this.motorStart) % REV) % REV;
  }

  private issue(cmd: number): void {
    const force = (cmd & 0xf0) === 0xd0;
    if (this.busy && !force) return;
    this.command = cmd;
    this.irq = false;
    this.indexIrq = Infinity;
    this.lost = 0;
    const cold = !this.motorOn;
    if (cold) this.motorStart = this.now;
    this.motorEnd = Infinity;
    if (force) {
      this.chip.writeCommand(cmd);
      this.finish(this.chip.readStatus());
      this.irq = !!(cmd & 8);
      if (cmd & 4) this.indexIrq = this.now + REV - (this.now - this.motorStart) % REV;
      return;
    }

    let delay = cold && !(cmd & 8) ? 6 * REV : 0;
    if (cmd < 0x80) {
      const steps = cmd < 0x10 ? this.track : cmd < 0x20
        ? Math.abs(this.data - this.chip.readTrack()) : 1;
      delay += Math.max(1, steps) * this.steps[cmd & 3];
      if (cmd & 4) delay += 30_000;
    } else {
      if (cmd & 4) delay += this.settle;
      // A protected disk ends a write before the chip looks for the sector.
      if (cmd < 0xc0 && !(this.writing && this.chip.protectLine)) {
        const rotation = this.idDelay(this.now + delay);
        if (rotation !== undefined) {
          delay += rotation;
          // Writes request their first byte at the ID, reads only when
          // data arrives. Subsequent bytes retain the 32 µs cadence.
          if (cmd < 0xa0) delay += ID_GAP;
        }
      }
      if (cmd < 0xf0) delay += this.byteTime;
    }
    this.status = BUSY;
    this.phase = 'start';
    this.next = this.now + delay;
  }

  private start(): void {
    if (this.command >= 0xf0 && !this.image) {
      this.finish(RNF);
      return;
    }
    this.chip.setSide(this.side);
    this.chip.writeCommand(this.command);
    const flags = this.chip.readStatus();
    if (!(flags & BUSY)) {
      if (flags & RNF) {
        this.phase = 'finish';
        this.status = BUSY | RNF | (flags & 8);
        this.next += 5 * REV;
      } else this.finish(flags);
      return;
    }
    this.startTransfer();
  }

  private startTransfer(): void {
    this.phase = 'byte';
    this.first = true;
    this.offer();
  }

  private offer(): void {
    // A read advances the disk into the latch, even if the CPU never reads it.
    if (!this.writing) this.data = this.chip.readData();
    this.status = BUSY | DRQ | this.lost;
    this.next += this.first && this.writing ? (this.command >= 0xf0 ? 3 * this.byteTime : ID_GAP) : this.byteTime;
  }

  private clockByte(): void {
    if (this.status & DRQ) {
      this.lost = LOST;
      if (this.writing) {
        if (this.first) {
          this.chip.writeCommand(0xd0);
          this.finish(LOST);
          return;
        }
        this.chip.writeData(0);
      }
    }
    const flags = this.chip.readStatus();
    if (!(flags & BUSY)) {
      this.finish(flags | this.lost);
      return;
    }
    // The backing controller chains R+1 as the last byte arrives. Wait
    // for its ID, then give the CPU a fresh 22-byte first-DRQ window.
    if (this.writing && this.chip.waitingForWriteGate) {
      this.phase = 'sector';
      this.status = BUSY | this.lost;
      this.next += (this.idDelay(this.now) ?? 0) + this.byteTime;
      return;
    }
    if (this.wholeTurnFormat && this.command >= 0xf0) {
      // The first byte goes down, and the next is asked for, at the index hole.
      if (this.first) {
        this.first = false;
        this.status = BUSY | this.lost;
        this.next = this.now + REV - (this.now - this.motorStart) % REV;
        return;
      }
      if (this.data === CRC_MARK) this.next += this.byteTime;
    }
    this.first = false;
    this.offer();
  }

  private finish(flags: number): void {
    this.phase = 'idle';
    this.status = flags & ~MOTOR;
    this.next = Infinity;
    this.irq = true;
    if (this.motorOn) this.motorEnd = this.now + 10 * REV;
  }

  read(reg: number, side: number): number {
    this.side = side;
    if (reg === 0) this.irq = false;
    const value = this.peek(reg);
    if (reg === 3 && !this.writing && this.phase === 'byte') this.status &= ~DRQ;
    return value;
  }

  /** What `read` would give, with no side effects. */
  peek(reg: number): number {
    switch (reg) {
      case 0: {
        let flags = this.phase === 'finish' ? BUSY : this.status;
        if (this.command < 0x80 || (this.command & 0xf0) === 0xd0) {
          flags = (flags & ~(PROTECT | 6)) | (this.writeProtected ? PROTECT : 0) | (this.wired && this.track === 0 ? 4 : 0);
          if (this.motorOn && this.wired && this.image && (this.now - this.motorStart) % REV < 4000) flags |= 2;
        }
        return flags | (this.motorOn ? MOTOR : 0);
      }
      case 1: return this.chip.readTrack();
      case 2: return this.sector;
      default: return this.data;
    }
  }

  write(reg: number, side: number, value: number): void {
    this.side = side;
    if (reg === 0) this.issue(value);
    else if (reg === 1 && !this.busy) this.chip.writeTrack(value);
    else if (reg === 2 && !this.busy) this.chip.writeSectorReg(value);
    else if (reg === 3) {
      if (!this.busy || (this.writing && (this.status & DRQ))) {
        this.data = value;
        this.chip.writeData(value);
        if (this.phase === 'byte') this.status &= ~DRQ;
      }
    }
  }
}
