/**
 * The Acorn Electron's ULA (Ferranti 12C021): the single custom chip that holds
 * most of the BBC Micro's support circuitry. It generates the video, arbitrates
 * RAM between the display and the CPU, pages the ROMs, scans the keyboard
 * through ROM pages 8/9, produces the 1-bit sound, and talks to the cassette.
 *
 * Registers (16 bytes at 0xFE00, repeating through 0xFEFF):
 *
 *   &FE00  read: interrupt status; write: interrupt enable mask
 *   &FE02/3  screen start address (low / high)
 *   &FE04  cassette data shift register
 *   &FE05  write: ROM page (low nibble) + clear interrupts (bits 4-6)
 *   &FE06  sound / tape counter divider
 *   &FE07  misc: bits 1-2 comms mode, 3-5 display mode, 6 motor, 7 caps LED
 *   &FE08-F  palette
 *
 * Interrupt status bits: 1 power-on reset, 2 display end, 3 RTC (50 Hz), 4
 * receive data full, 5 transmit data empty, 6 high-tone detect; bit 0 is the
 * resulting IRQ. The comms mode in FE07 selects cassette input (00), sound
 * generation (01) or cassette output (10).
 *
 * Reference: "The Advanced User Guide for the Acorn Electron" (Dickens and
 * Holmes), chapter 14, for the registers, the palette figures 14.7a-c and the
 * screen start figure 14.2; "Electron Technical Information" (mdfs.net) for the
 * frame's line numbering, the display address overflow, mode 7 and the power-on flag;
 * BeebWiki's MODE pages for the screen sizes and the gapped text modes.
 */

import { AsyncSerialReceiver, FORMAT_8N1 } from '@/utils/async-serial-rx.ts';
import type { CassetteDrive } from '@/machines/shared/cassette-drive.ts';
import {
  ELECTRON_ACTIVE_WIDTH, ELECTRON_BORDER_LEFT, ELECTRON_CPU_CLOCK, ELECTRON_SCREEN_WIDTH,
  ELECTRON_TAPE_BAUD,
} from './constants.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

export const INT_POWER_ON_RESET = 0x02;
export const INT_DISPLAY_END = 0x04;
export const INT_RTC = 0x08;
export const INT_RECEIVE_FULL = 0x10;
export const INT_TRANSMIT_EMPTY = 0x20;
export const INT_HIGH_TONE = 0x40;

/** Comms mode, FE07 bits 1-2. */
export const COMMS_TAPE_IN = 0;
export const COMMS_SOUND = 1;
export const COMMS_TAPE_OUT = 2;

/** Per display mode (0-7; mode 7 is shown as mode 4): where the screen memory
 *  starts (it always ends at &7FFF), the text rows, and the lines in each. */
const MODE_START: readonly number[] = [0x3000, 0x3000, 0x3000, 0x4000, 0x5800, 0x5800, 0x6000, 0x5800];
const MODE_ROWS: readonly number[] = [32, 32, 32, 25, 32, 32, 25, 32];
export const MODE_MAX_RA: readonly number[] = [8, 8, 8, 10, 8, 8, 10, 8];
/** Bytes of screen memory, which is also what the display address drops by when
 *  it passes &7FFF. */
export const MODE_SIZE: readonly number[] = MODE_START.map(start => 0x8000 - start);
/** Picture lines before the display-end interrupt. */
export const MODE_DISPEND: readonly number[] = MODE_ROWS.map((rows, mode) => rows * MODE_MAX_RA[mode]);
/** Bits per pixel. */
export const MODE_BPP: readonly number[] = [1, 2, 4, 1, 1, 2, 1, 1];

/** Lines of a character cell that come from memory: the rest of a ten-line row is black. */
const CELL_LINES = 8;
/** The interrupts &FE00 can enable. */
const INT_ENABLES = INT_DISPLAY_END | INT_RTC | INT_RECEIVE_FULL | INT_TRANSMIT_EMPTY | INT_HIGH_TONE;

/** Palette wiring. Each pair of registers, &FE08/9 first, sets four pens. */
const PAIR_PENS: readonly (readonly number[])[] = [
  [0, 2, 8, 10],
  [4, 6, 12, 14],
  [5, 7, 13, 15],
  [1, 3, 9, 11],
];
/** The bit of a pair, taken as the even register's byte then the odd one's
 *  (bits 15-8 and 7-0), that turns on a gun of each of its four pens. */
const RED_BITS: readonly number[] = [0, 1, 2, 3];
const GREEN_BITS: readonly number[] = [4, 5, 10, 11];
const BLUE_BITS: readonly number[] = [12, 13, 14, 15];

/** The pens a screen byte's eight pixel slots show, at [byte * 8 + slot]. A
 *  pixel's colour comes from bits 7, 5, 3 and 1 of the byte, moved up one place
 *  for each pixel to the left of it; 4-colour modes use only bits 7 and 3, and
 *  2-colour modes bit 7. A 4- or 2-pixel byte fills two or four slots a pixel. */
function buildBytePens(bpp: number): Uint8Array {
  const pens = new Uint8Array(256 * 8);
  const used = bpp === 4 ? 0xF : bpp === 2 ? 0xA : 0x8;
  for (let byte = 0; byte < 256; byte++) {
    for (let slot = 0; slot < 8; slot++) {
      const bits = byte << Math.floor(slot / bpp);
      const pen = ((bits >> 4) & 8) | ((bits >> 3) & 4) | ((bits >> 2) & 2) | ((bits >> 1) & 1);
      pens[byte * 8 + slot] = pen & used;
    }
  }
  return pens;
}
const PENS_BY_BPP = { 1: buildBytePens(1), 2: buildBytePens(2), 4: buildBytePens(4) } as Record<number, Uint8Array>;
const MODE_BYTE_PENS: readonly Uint8Array[] = MODE_BPP.map(bpp => PENS_BY_BPP[bpp]);

/** Colour index (r | g<<1 | b<<2) of each palette pen to RGBA. 'pal' is fully
 *  saturated; 'measured' uses the muted levels a real PAL receiver gave. */
const PAL_PALETTE32 = Uint32Array.from([
  0xFF000000, 0xFF0000FF, 0xFF00FF00, 0xFF00FFFF,
  0xFFFF0000, 0xFFFF00FF, 0xFFFFFF00, 0xFFFFFFFF,
]);
const MEASURED_PALETTE32 = Uint32Array.from([
  0xFF000000, 0xFF0000C0, 0xFF00C000, 0xFF00C0C0,
  0xFFC00000, 0xFFC000C0, 0xFFC0C000, 0xFFE0E0E0,
]);

const BLACK = 0xFF000000;
/** Lines of the picture (the rest of the frame is the black border). */
const ELECTRON_PICTURE_LINES = 256;

export class ElectronUla {
  intStatus = INT_POWER_ON_RESET;
  intControl = 0;
  /** Latched screen start (FE02/FE03) and the running display address counters. */
  screenStart = 0x3000;
  screenAddr = 0x3000;
  screenRa = 0;
  dispMode = 0;
  commsMode = COMMS_TAPE_IN;
  cassMotor = false;
  capsLock = false;
  /** Last byte received from / written to the cassette data register. */
  tapeByte = 0;
  /** Counter divider (FE06). */
  divider = 0;
  /** Palette registers as the ULA holds them (the written value inverted). */
  readonly palette = new Uint8Array(8);
  /** Colour index (r | g<<1 | b<<2) of each of the 16 pens. */
  readonly pens = new Uint8Array(16);
  /** Palette family from the display setting. */
  paletteMode: 'pal' | 'measured' = 'pal';

  /** The eight colours as they are drawn. */
  get hardwareColors(): Uint32Array { return this.paletteMode === 'measured' ? MEASURED_PALETTE32 : PAL_PALETTE32; }

  /** Speaker level while in sound mode. */
  soundLevel = 0;
  private soundCount = 0;

  private now = 0;
  private readonly rx = new AsyncSerialReceiver();
  private highTone = false;
  private txHold = -1;
  private txHoldAt = 0;
  private txEnd = 0;
  private readonly bitCycles = ELECTRON_CPU_CLOCK / ELECTRON_TAPE_BAUD;

  /** Buffer pixels of the line in progress that are already drawn. */
  private drawnX = 0;
  /** Where each picture line of the frame started, and its line of the character row. */
  private readonly lineAddr = new Uint16Array(ELECTRON_PICTURE_LINES);
  private readonly lineRa = new Uint8Array(ELECTRON_PICTURE_LINES);
  /** RGBA of the 16 pens while a line is drawn. */
  private readonly ink = new Uint32Array(16);

  /** Called with the new value when the caps-lock LED bit changes. */
  onCapsLock: (on: boolean) => void = () => {};

  constructor(private readonly drive: CassetteDrive) {
    this.rx.bitCycles = this.bitCycles;
    this.rx.format = FORMAT_8N1;
    this.rx.onFrame = (f) => {
      // A frame with a bad stop bit is line noise, not a byte.
      if (f.framingError) return;
      this.tapeByte = f.value;
      this.intStatus |= INT_RECEIVE_FULL;
      this.updateInterrupts();
    };
  }

  /** Power-on reset. The power-on-reset flag is what lets the OS tell a cold
   *  start from the BREAK key (see `breakReset`). */
  reset(): void {
    this.intStatus = INT_POWER_ON_RESET;
    this.breakReset();
    this.intControl = 0;
    this.screenStart = 0x3000;
    this.palette.fill(0);
    this.pens.fill(0);
  }

  /** BREAK: the ULA keeps its status (and so doesn't flag a cold start) but the
   *  video/cassette/sound modes return to their defaults. */
  breakReset(): void {
    this.screenAddr = this.screenStart;
    this.screenRa = 0;
    this.dispMode = 0;
    this.commsMode = COMMS_TAPE_IN;
    this.cassMotor = false;
    if (this.capsLock) this.onCapsLock(false);
    this.capsLock = false;
    this.tapeByte = 0;
    this.divider = 0;
    this.soundLevel = 0;
    this.soundCount = 0;
    this.highTone = false;
    this.txHold = -1;
    this.txEnd = 0;
    this.rx.reset();
    this.updateInterrupts();
  }

  get irq(): boolean { return (this.intStatus & 1) !== 0; }

  /** Bit 0 of the status follows the IRQ line: any condition both present and enabled. */
  private updateInterrupts(): void {
    if (this.intStatus & this.intControl & INT_ENABLES) this.intStatus |= 1;
    else this.intStatus &= ~1;
  }

  /** Raise an interrupt condition (the machine's line events use this). */
  raise(bits: number): void {
    this.intStatus |= bits;
    this.updateInterrupts();
  }

  // ── Registers ────────────────────────────────────────────────────────────

  /** Read a register. Only the interrupt status and the cassette data can be read. */
  read(offset: number): number {
    switch (offset & 0x0F) {
      case 0x00: {
        const status = this.intStatus | 0x80;
        this.intStatus &= ~INT_POWER_ON_RESET;
        return status;
      }
      case 0x04:
        this.intStatus &= ~INT_RECEIVE_FULL;
        this.updateInterrupts();
        return this.tapeByte;
      default:
        return 0xFF;
    }
  }

  /** Write a register. The ROM page (FE05 low nibble) is the memory's, so the
   *  machine applies that itself; this handles the interrupt clears. */
  write(offset: number, value: number): void {
    const reg = offset & 0x0F;
    if (reg >= 0x08) { this.writePalette(reg - 0x08, value); return; }
    switch (reg) {
      case 0x00:
        this.intControl = value & INT_ENABLES;
        this.updateInterrupts();
        break;
      case 0x02:                                      // bits 7-5 are A8-A6
        this.screenStart = (this.screenStart & 0x7E00) | ((value & 0xE0) << 1);
        break;
      case 0x03:                                      // bits 5-0 are A14-A9
        this.screenStart = (this.screenStart & 0x01FF) | ((value & 0x3F) << 9);
        break;
      case 0x04:
        this.writeTapeData(value);
        break;
      case 0x05:
        if (value & 0x10) this.intStatus &= ~INT_DISPLAY_END;
        if (value & 0x20) this.intStatus &= ~INT_RTC;
        if (value & 0x40) this.intStatus &= ~INT_HIGH_TONE;
        this.updateInterrupts();
        break;
      case 0x06:
        this.divider = value;
        break;
      case 0x07:
        this.writeMisc(value);
        break;
    }
  }

  private writeTapeData(value: number): void {
    this.intStatus &= ~INT_TRANSMIT_EMPTY;
    this.updateInterrupts();
    this.tapeByte = value;
    if (this.commsMode === COMMS_TAPE_OUT) {
      this.txHold = value;
      this.txHoldAt = this.now;
    }
  }

  private writeMisc(value: number): void {
    const mode = (value >> 1) & 3;
    const motor = (value & 0x40) !== 0;
    const caps = (value & 0x80) !== 0;
    this.dispMode = (value >> 3) & 7;
    if (mode !== this.commsMode) {
      this.commsMode = mode;
      this.rx.reset();
      this.highTone = false;
      this.txHold = -1;
      if (mode === COMMS_SOUND) {
        this.soundLevel = 1;
        this.soundCount = 32 * (this.divider + 1);
      } else {
        this.soundLevel = 0;
      }
      if (mode === COMMS_TAPE_OUT) {
        // Entering cassette output flags the (empty) transmit register, and
        // some titles (Southern Belle) rely on the receive-full flag too.
        this.intStatus |= INT_TRANSMIT_EMPTY | INT_RECEIVE_FULL;
        this.updateInterrupts();
      }
    }
    if (motor !== this.cassMotor) {
      this.cassMotor = motor;
      this.drive.setMotor(motor, this.now);
    }
    if (caps !== this.capsLock) {
      this.capsLock = caps;
      this.onCapsLock(caps);
    }
  }

  /** Palette register write (&FE08 + index): update `palette` and `pens`. A 1
   *  written turns a gun off. */
  private writePalette(index: number, value: number): void {
    this.palette[index] = ~value;
    const bits = (this.palette[index & 6] << 8) | this.palette[index | 1];
    const pens = PAIR_PENS[index >> 1];
    for (let i = 0; i < 4; i++) {
      this.pens[pens[i]] = ((bits >> RED_BITS[i]) & 1)
        | (((bits >> GREEN_BITS[i]) & 1) << 1)
        | (((bits >> BLUE_BITS[i]) & 1) << 2);
    }
  }

  // ── Time ─────────────────────────────────────────────────────────────────

  /** Advance the cassette, sound and serial engines by `elapsed` cycles to `now`. */
  tick(elapsed: number, now: number): void {
    this.now = now;
    if (this.commsMode === COMMS_SOUND) {
      this.soundCount -= elapsed;
      while (this.soundCount <= 0) {
        this.soundLevel ^= 1;
        this.soundCount += 32 * (this.divider + 1);
      }
    } else if (this.cassMotor) {
      if (this.commsMode === COMMS_TAPE_IN) this.tickReceive(now);
      else if (this.commsMode === COMMS_TAPE_OUT && this.txHold >= 0) this.tickTransmit(now);
    }
  }

  private tickReceive(now: number): void {
    const fsk = this.drive.fsk;
    this.rx.step(now, fsk.level, fsk.levelSince, fsk.startLevel);
    // High tone: the carrier has been steady long enough to be the leader.
    if (fsk.carrier) {
      if (!this.highTone) {
        this.highTone = true;
        this.raise(INT_HIGH_TONE);
      }
    } else {
      this.highTone = false;
    }
  }

  private tickTransmit(now: number): void {
    // An idle shifter takes the byte a bit time after the write, a busy one the
    // moment it finishes its frame; the register is free again once it has.
    const start = this.txEnd <= this.txHoldAt ? this.txHoldAt + this.bitCycles : this.txEnd;
    if (now < start) return;
    const value = this.txHold;
    this.txHold = -1;
    this.txEnd = start + 10 * this.bitCycles;
    this.drive.recorder.byte(value, start);
    this.intStatus |= INT_TRANSMIT_EMPTY;
    this.updateInterrupts();
  }

  // ── Display ──────────────────────────────────────────────────────────────

  /** The RGBA palette in use. */
  get colours(): Uint32Array {
    return this.paletteMode === 'measured' ? MEASURED_PALETTE32 : PAL_PALETTE32;
  }

  /** Latch the screen start at the top of the frame. The address counter has 15
   *  bits, so a start of 0 is an overflowed one: the mode's own start. */
  startFrame(): void {
    this.screenAddr = this.screenStart || 0x8000 - MODE_SIZE[this.dispMode];
    this.screenRa = 0;
    this.drawnX = 0;
  }

  /** Scanline `y` (0 = first line of the 256-line picture) has finished: draw
   *  what of it is not drawn yet into `out` (row `rowOffset`) from `ram`, then
   *  advance the address counters. */
  renderLine(y: number, ram: Uint8Array, out: Uint32Array, rowOffset: number): void {
    this.drawTo(y, ram, out, rowOffset, ELECTRON_ACTIVE_WIDTH);
    this.advanceLine(y);
  }

  /** Draw line `y` up to buffer pixel `x` (the beam's place, in multiples of 8)
   *  with the mode, palette and memory as they are now. */
  drawTo(y: number, ram: Uint8Array, out: Uint32Array, rowOffset: number, x: number): void {
    const to = Math.min(x, ELECTRON_ACTIVE_WIDTH);
    if (to <= this.drawnX) return;
    this.resolveInk();
    this.drawSpan(y, this.screenAddr, this.screenRa, ram, out, rowOffset, this.drawnX, to);
    this.drawnX = to;
  }

  /** Move the address counters on past line `y`, which has been (or will be)
   *  drawn, remembering where it started. */
  advanceLine(y: number): void {
    const mode = this.dispMode;
    this.lineAddr[y] = this.screenAddr;
    this.lineRa[y] = this.screenRa;
    this.drawnX = 0;
    // (A row already past the last line of a mode just changed to ends too.)
    if (this.screenRa + 1 < MODE_MAX_RA[mode]) {
      this.screenAddr++;
      this.screenRa++;
      return;
    }
    // The next character row follows this one's 80 or 40 cells of 8 bytes.
    const next = this.screenAddr - this.screenRa + (mode < 4 ? 80 : 40) * 8;
    this.screenAddr = next >= 0x8000 ? next - MODE_SIZE[mode] : next;
    this.screenRa = 0;
  }

  /** Draw the whole picture at once, as the mode and palette are now, from the
   *  line starts `advanceLine` saw (Low accuracy). */
  renderFrame(ram: Uint8Array, out: Uint32Array, firstRow: number): void {
    this.resolveInk();
    for (let y = 0; y < ELECTRON_PICTURE_LINES; y++) {
      this.drawSpan(y, this.lineAddr[y], this.lineRa[y], ram, out, firstRow + y, 0, ELECTRON_ACTIVE_WIDTH);
    }
  }

  private resolveInk(): void {
    const colours = this.colours;
    for (let pen = 0; pen < 16; pen++) this.ink[pen] = colours[this.pens[pen]];
  }

  /** Draw buffer pixels `from` to `to` (multiples of 8) of picture line `y`, line
   *  `ra` of a character row whose first byte on this line is at `addr`. */
  private drawSpan(
    y: number, addr: number, ra: number, ram: Uint8Array, out: Uint32Array, rowOffset: number, from: number, to: number,
  ): void {
    const mode = this.dispMode;
    let at = rowOffset * ELECTRON_SCREEN_WIDTH + ELECTRON_BORDER_LEFT + from;
    if (ra >= CELL_LINES || y >= MODE_DISPEND[mode]) {
      out.fill(BLACK, at, at + to - from);
      return;
    }
    const ink = this.ink;
    const bytePens = MODE_BYTE_PENS[mode];
    const size = MODE_SIZE[mode];
    // A byte is 8 buffer pixels wide in modes 0-3 and 16 in modes 4-6.
    const wide = mode < 4 ? 0 : 1;
    for (let x = from; x < to; x += 8) {
      let a = addr + ((x >> (3 + wide)) << 3);
      if (a >= 0x8000) a -= size;
      const base = ram[a] << 3;
      const first = wide ? x & 8 : 0;
      for (let i = 0; i < 8; i++) out[at++] = ink[bytePens[base + ((first + i) >> wide)]];
    }
  }

  /** Fill the whole frame with black (power-on). */
  clear(out: Uint32Array): void { out.fill(BLACK); }

  // ── Snapshot state ────────────────────────────────────────────────────────

  /** Write the registers, the display address counters, the sound counter
   *  and the cassette shifters (the receiver's frame in progress, the byte
   *  held for transmission). The palette mode is a display setting. */
  saveState(w: StateWriter): void {
    w.u8(this.intStatus); w.u8(this.intControl);
    w.u16(this.screenStart); w.u16(this.screenAddr); w.u8(this.screenRa);
    w.u8(this.dispMode); w.u8(this.commsMode); w.bool(this.cassMotor); w.bool(this.capsLock);
    w.u8(this.tapeByte); w.u8(this.divider);
    w.raw(this.palette); w.raw(this.pens);
    w.u8(this.soundLevel); w.f64(this.soundCount);
    w.f64(this.now); w.bool(this.highTone);
    w.i32(this.txHold); w.f64(this.txHoldAt); w.f64(this.txEnd);
    this.rx.saveState(w);
  }

  /** Restore what `saveState` wrote, without the side effects of the register
   *  writes (the cassette relay and caps-lock LED are restored with their owners). */
  loadState(r: StateReader): void {
    this.intStatus = r.u8(); this.intControl = r.u8();
    this.screenStart = r.u16(); this.screenAddr = r.u16(); this.screenRa = r.u8();
    this.dispMode = r.u8() & 7; this.commsMode = r.u8(); this.cassMotor = r.bool(); this.capsLock = r.bool();
    this.tapeByte = r.u8(); this.divider = r.u8();
    r.rawInto(this.palette); r.rawInto(this.pens);
    this.soundLevel = r.u8(); this.soundCount = r.f64();
    this.now = r.f64(); this.highTone = r.bool();
    this.txHold = r.i32(); this.txHoldAt = r.f64(); this.txEnd = r.f64();
    this.rx.loadState(r);
  }
}
