import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { SamMemory } from './memory.ts';

export const CLOCK = 6_000_000;
export const LINE = 384;
export const FRAME = 312 * LINE;
export const WIDTH = 624;
export const HEIGHT = 288;
const FIRST_LINE = 68;
const LINE_PULSE = 128; // provisional width in T-states
const FIRST_FETCH = FIRST_LINE * LINE + 128;
export const DISPLAY_START = FIRST_FETCH + 4;
const BLACK = 0xff000000;
// The row buffer holds CLUT indices 0–15, Mode 3 pairs 16–19 or blank.
const MODE3_PAIR = 16;
const BLANK = 20;

// The low intensity bit is shared by all three DACs. Pixels are RGBA bytes.
export function samColour(code: number): number {
  const low = (code >> 3) & 1;
  const red = low | (code & 2) | ((code >> 3) & 4);
  const green = low | ((code >> 1) & 2) | ((code >> 4) & 4);
  const blue = low | ((code & 1) << 1) | ((code >> 2) & 4);
  return (BLACK | Math.round(red * 255 / 7) | (Math.round(green * 255 / 7) << 8)
    | (Math.round(blue * 255 / 7) << 16)) >>> 0;
}

export class SamAsic {
  readonly pixels = new Uint8Array(WIDTH * HEIGHT * 4);
  private readonly dots = new Uint32Array(this.pixels.buffer);
  private readonly colours = new Uint32Array(BLANK + 1).fill(BLACK);
  readonly palette = this.colours.subarray(0, 16);
  border = 0;
  vmpr = 0;
  private frozenPen = 0;
  private compare = 0xff;
  private lineStart = FRAME;
  private lineEnd = -1;
  private readonly indices = new Uint8Array(512);
  private fetchedAttr = 0xff;
  private nextOutput = 0;
  private flash = false;

  constructor(private readonly memory: SamMemory) {}

  get mode(): number { return 1 + ((this.vmpr >>> 5) & 3); }
  get page(): number { return this.vmpr & (this.mode >= 3 ? 30 : 31); }
  get disabled(): boolean { return !!(this.vmpr & 0x40 && this.border & 0x80); }
  get borderIndex(): number { return (this.border & 7) | ((this.border >> 2) & 8); }

  reset(): void {
    this.vmpr = this.border = this.frozenPen = 0;
    // The CLUT and LINE latch survive a warm reset.
    this.beginFrame(0);
  }

  saveState(w: StateWriter): void {
    w.u8(this.border); w.u8(this.vmpr); w.u8(this.compare); w.bool(this.flash);
    for (const colour of this.palette) w.u32(colour);
    if (this.disabled) w.u16(this.frozenPen);
  }

  loadState(r: StateReader): void {
    this.border = r.u8(); this.vmpr = r.u8(); this.compare = r.u8();
    if (this.vmpr > 127) throw new Error('Invalid SAM video page');
    // At a frame boundary no LINE pulse or partially fetched group survives.
    this.beginFrame(r.bool() ? 16 : 0);
    for (let i = 0; i < 16; i++) this.palette[i] = r.u32();
    // Older v1 snapshots did not retain a disabled screen's pen position.
    this.frozenPen = this.disabled && r.remaining ? r.u16() : 0;
    this.flush(FRAME);
  }

  beginFrame(frame: number): void {
    this.nextOutput = 20 * LINE + 104;
    this.flash = !!(frame & 16);
    this.lineStart = this.compare < 192 ? (FIRST_LINE + this.compare) * LINE : FRAME;
    this.lineEnd = -1;
  }

  status(t: number): number {
    // Reading STATUS (including a debugger preview) never consumes a pulse.
    // An IN can sample the next frame before beginFrame runs, so check
    // both edges even when the previous pulse's end is still latched.
    const end = t >= this.lineStart ? this.lineStart + LINE_PULSE : this.lineEnd;
    const line = t < end && t >= end - LINE_PULSE;
    return 0x1f ^ (t < 128 ? 8 : 0) ^ (line ? 1 : 0);
  }

  setLine(value: number, t: number): void {
    // Preserve a pulse already triggered by the old compare.
    if (t >= this.lineStart) this.lineEnd = this.lineStart + LINE_PULSE;
    this.compare = value;
    const start = (FIRST_LINE + value) * LINE;
    this.lineStart = value < 192 && t <= start ? start : FRAME;
  }

  memoryWait(t: number): number {
    // Check ownership at the next four-T slot, including requests that
    // cross into or out of the picture. The ASIC takes the first slot of
    // each slow group. The second is always available to the CPU.
    const wait = (-t) & 3;
    const slot = t + wait;
    if (slot & 4) return wait;
    const x = slot % LINE;
    const picture = slot >= FIRST_FETCH && slot < (FIRST_LINE + 192) * LINE && x >= 128;
    // Mode 1 also steals alternate eight-cell blocks. Absolute WAIT phase
    // is provisional. This gives 24 T per immediate OUT during fetches.
    const slow = (picture && !this.disabled) || (this.mode === 1 && ((x + 8) & 64) !== 0);
    return slow ? wait + 4 : wait;
  }

  private bitmap(y: number, col: number): number {
    return this.mode === 1
      ? ((y & 192) << 5) | ((y & 7) << 8) | ((y & 56) << 2) | col
      : y * 32 + col;
  }

  private attribute(y: number, col: number): number {
    if (this.mode === 1) return 0x1800 + (y >> 3) * 32 + col;
    if (this.mode === 2) return 0x2000 + y * 32 + col;
    return (y & 127) * 128 + col * 4 + 2;
  }

  private bank(y: number): Uint8Array {
    const page = this.page + (this.mode >= 3 ? y >> 7 : 0);
    return this.memory.ram[page] ?? this.memory.floating;
  }

  // HPEN runs through the lower border. The pre-picture level and the
  // exact horizontal counter phase remain provisional.
  private vertical(t: number): number {
    const y = Math.floor(t / LINE) - FIRST_LINE;
    return y >= 0 ? y : 255;
  }

  private horizontal(t: number): number {
    return (t % LINE - 128) & 0xfc;
  }

  readPen(high: boolean, t: number): number {
    if (this.disabled) return high ? this.frozenPen >> 8 : this.frozenPen & 0xfc;
    if (high) return this.vertical(t);

    // LPEN D0 follows the CLUT address, even if two entries have identical
    // colours. Sample the first dot of the T until the dot phase is measured.
    // Use the output origin so the last four T wrap into the next interval.
    const picture = t - DISPLAY_START;
    const x = picture % LINE;
    let index = this.borderIndex;
    if (picture >= 0 && picture < 192 * LINE && x < 256) {
      this.flush(t);
      index = this.indices[x * 2]; // Mode 3 quartet selection leaves D0 alone
    }
    return this.horizontal(t) | (index & 1);
  }

  setVideo(vmpr: number, border: number, t: number): void {
    if (vmpr !== this.vmpr || ((this.border ^ border) & 0xa7)) this.flush(t);
    if (!this.disabled && (vmpr & 0x40) && (border & 0x80)) {
      const time = t % FRAME;
      this.frozenPen = (this.vertical(time) << 8) | this.horizontal(time);
    }
    this.vmpr = vmpr;
    this.border = border;
  }

  readAttr(t: number): number {
    const y = Math.floor(t / LINE) - FIRST_LINE;
    const col = ((t % LINE) - 128) >> 3;
    if (y < 0 || y >= 192 || col < 0 || this.disabled) return 0xff;
    // Writes and page switches flush up to (but excluding) their edge.
    // If that included this group's fetch, RAM may already have changed.
    if ((t & ~7) < this.nextOutput) return this.fetchedAttr;
    return this.bank(y)[this.attribute(y, col)];
  }

  beforeScreenWrite(page: number, addr: number, t: number): void {
    // In packed modes each byte has one fetch per frame. Preserve the
    // old value only if that fetch is due and hasn't been rendered yet.
    // VMPR changes already flush the previous mode and page.
    if (this.mode >= 3) {
      const offset = ((page & 1) << 14) | (addr & 0x3fff);
      if (offset >= 0x6000) return;
      const row = offset >> 7;
      const group = (offset & 127) >> 2;
      const fetch = FIRST_FETCH + row * LINE + group * 8;
      if (fetch < this.nextOutput || fetch >= t) return;
    }
    this.flush(t);
  }

  // A group fetched at T128 reaches the DAC at T132..139. At T136
  // the next group is already fetched while the first is still visible.
  // Keep the fetched indices for one row and apply the live palette only
  // to the dots leaving the ASIC before this bus event.
  flush(until: number): void {
    let t = this.nextOutput;
    while (t < until && t < 308 * LINE + 104) {
      const row = Math.floor((t - 104) / LINE) - 20;
      const phase = t - (row + 20) * LINE;
      const stop = Math.min(416, phase + until - t);
      const start = row * WIDTH + (phase - 104) * 2;
      const end = row * WIDTH + (stop - 104) * 2;
      const y = row - 48;
      const border = this.disabled ? BLACK : this.palette[this.borderIndex];
      if (y < 0 || y >= 192) {
        this.dots.fill(border, start, end);
      } else {
        if (phase < 132) this.dots.fill(border, start, Math.min(end, row * WIDTH + 56));
        if (stop > 388) this.dots.fill(border, Math.max(start, row * WIDTH + 568), end);
        this.picture(y, phase, stop);
      }
      t += stop - phase;
      if (stop === 416) t += LINE + 104 - 416;
    }
    this.nextOutput = t;
  }

  private picture(y: number, phase: number, stop: number): void {
    // Fetch at T128,136,...,376. A write exactly at a fetch is visible
    // to that fetch. No rounded-up output at a short debugger stop.
    const first = Math.max(0, (phase - 128 + 7) >> 3);
    const last = Math.min(32, (stop - 128 + 7) >> 3);
    // Only a stop inside a group can leave its ATTR byte readable
    // after RAM or VMPR changes. Whole rows need no extra fetches.
    if (first < last && stop < 384 && (stop & 7)) {
      this.fetchedAttr = this.disabled ? 0xff : this.bank(y)[this.attribute(y, last - 1)];
    }
    if (this.disabled) {
      // Don't expose stale indices from the previous row when SOFF clears.
      if (first < last) this.indices.fill(BLANK, first * 16, last * 16);
    } else {
      for (let col = first; col < last; col++) this.fetchGroup(y, col);
    }

    const base = (y + 48) * WIDTH + 56;
    const quartet = (this.memory.hmpr >> 3) & 12;
    const end = Math.min(512, (stop - 132) * 2);
    const start = Math.max(0, (phase - 132) * 2);
    if (this.disabled) {
      if (start < end) this.dots.fill(BLACK, base + start, base + end);
      return;
    }
    const colours = this.colours;
    colours[MODE3_PAIR] = colours[quartet];
    colours[MODE3_PAIR + 1] = colours[quartet + 1];
    colours[MODE3_PAIR + 2] = colours[quartet + 2];
    colours[MODE3_PAIR + 3] = colours[quartet + 3];
    for (let x = start; x < end; x++) this.dots[base + x] = colours[this.indices[x]];
  }

  private fetchGroup(y: number, col: number): void {
    const ram = this.bank(y);
    const indices = this.indices;
    let out = col * 16;
    if (this.mode < 3) {
      const attr = ram[this.attribute(y, col)];
      const bright = (attr >> 3) & 8;
      const ink = bright | (attr & 7);
      const paper = bright | ((attr >> 3) & 7);
      const bits = ram[this.bitmap(y, col)] ^ (this.flash && (attr & 128) ? 255 : 0);
      for (let mask = 128; mask; mask >>= 1) {
        const index = bits & mask ? ink : paper;
        indices[out++] = index;
        indices[out++] = index;
      }
      return;
    }

    const start = (y & 127) * 128 + col * 4;
    for (let i = start; i < start + 4; i++) {
      const b = ram[i];
      if (this.mode === 4) {
        indices[out++] = b >> 4;
        indices[out++] = b >> 4;
        indices[out++] = b & 15;
        indices[out++] = b & 15;
      } else {
        // Tag Mode 3 pairs so a later VMPR change cannot reinterpret
        // them, but HMPR can still select a different quartet.
        indices[out++] = MODE3_PAIR | (b >> 6);
        indices[out++] = MODE3_PAIR | ((b >> 4) & 3);
        indices[out++] = MODE3_PAIR | ((b >> 2) & 3);
        indices[out++] = MODE3_PAIR | (b & 3);
      }
    }
  }
}
