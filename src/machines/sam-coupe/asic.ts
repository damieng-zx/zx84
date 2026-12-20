import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import type { SamMemory } from './memory.ts';

export const CLOCK = 6_000_000;
export const LINE = 384;
export const FRAME = 312 * LINE;
export const WIDTH = 624;
export const HEIGHT = 288;
const FIRST_LINE = 68;
const FIRST_FETCH = FIRST_LINE * LINE + 128;
const BLACK = 0xff000000;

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
  readonly palette = new Uint32Array(16).fill(BLACK);
  border = 0;
  vmpr = 0;
  private compare = 0xff;
  private lineStart = FRAME;
  private lineEnd = -1;
  private nextFetch = 0;
  private flash = false;

  constructor(private readonly memory: SamMemory) {}

  get mode(): number { return 1 + ((this.vmpr >>> 5) & 3); }
  get page(): number { return this.vmpr & (this.mode >= 3 ? 30 : 31); }
  get disabled(): boolean { return !!(this.vmpr & 0x40 && this.border & 0x80); }
  get borderIndex(): number { return (this.border & 7) | ((this.border >> 2) & 8); }

  reset(): void {
    this.vmpr = this.border = 0;
    // The CLUT and LINE latch survive a warm reset.
    this.beginFrame(0);
  }

  saveState(w: StateWriter): void {
    w.u8(this.border); w.u8(this.vmpr); w.u8(this.compare); w.bool(this.flash);
    for (const colour of this.palette) w.u32(colour);
  }

  loadState(r: StateReader): void {
    this.border = r.u8(); this.vmpr = r.u8(); this.compare = r.u8();
    if (this.vmpr > 127) throw new Error('Invalid SAM video page');
    // At a frame boundary no LINE pulse or partially fetched group survives.
    this.beginFrame(r.bool() ? 16 : 0);
    for (let i = 0; i < 16; i++) this.palette[i] = r.u32();
    this.flush(FRAME);
  }

  beginFrame(frame: number): void {
    this.nextFetch = 20 * LINE + 104;
    this.flash = !!(frame & 16);
    this.lineStart = this.compare < 192 ? (FIRST_LINE + this.compare) * LINE : FRAME;
    this.lineEnd = -1;
  }

  status(t: number): number {
    // Keep an asserted pulse alive even if the handler reprograms LINE.
    if (t >= this.lineStart) {
      this.lineEnd = this.lineStart + 128;
      this.lineStart = FRAME;
    }
    return 0x1f ^ (t < 128 ? 8 : 0) ^ (t < this.lineEnd ? 1 : 0);
  }

  setLine(value: number, t: number): void {
    this.status(t);
    this.compare = value;
    const start = (FIRST_LINE + value) * LINE;
    this.lineStart = value < 192 && t <= start ? start : FRAME;
  }

  memoryWait(t: number): number {
    const x = t % LINE;
    const picture = t >= FIRST_FETCH && t < (FIRST_LINE + 192) * LINE && x >= 128;
    // Provisional request phase. Mode 1 also steals alternate 8-cell blocks.
    const slow = (picture && !this.disabled) || (this.mode === 1 && ((x + 8) & 64) !== 0);
    return (-t) & (slow ? 7 : 3);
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

  readAttr(t: number): number {
    const y = Math.floor(t / LINE) - FIRST_LINE;
    const col = ((t % LINE) - 128) >> 3;
    return y < 0 || y >= 192 || col < 0 || this.disabled
      ? 0xff : this.bank(y)[this.attribute(y, col)];
  }

  // Process groups in fetch order. A write flushes only the groups already
  // fetched. The fourth T after each fetch starts its 16 dots on the CRT.
  flush(until: number): void {
    let t = this.nextFetch;
    while (t < until && t < 308 * LINE + 104) {
      const row = Math.floor((t - 104) / LINE) - 20;
      const phase = t - (row + 20) * LINE;
      const y = row - 48;
      const active = y >= 0 && y < 192;
      if (active && phase >= 128 && phase < 384) {
        const col = (phase - 128) >> 3;
        const out = row * WIDTH + 56 + col * 16;
        if (this.disabled) this.dots.fill(BLACK, out, out + 16);
        else this.drawGroup(y, col, out);
        t += 8;
      } else {
        // The picture spans T132..388. Its fetches occupy T128..384.
        // The right border wraps into the next 384-T interval.
        const end = active && phase < 128 ? 128 : 416;
        const stop = Math.min(end, phase + until - t);
        const left = active && phase >= 384 ? Math.max(388, phase) : phase;
        const right = active && stop === 128 ? 132 : stop;
        const base = row * WIDTH - 208;
        this.dots.fill(this.disabled ? BLACK : this.palette[this.borderIndex], base + left * 2, base + right * 2);
        t += stop - phase;
        if (stop === 416) t += LINE + 104 - 416;
      }
    }
    this.nextFetch = t;
  }

  private drawGroup(y: number, col: number, out: number): void {
    const ram = this.bank(y);
    const pal = this.palette;
    const dots = this.dots;
    if (this.mode < 3) {
      const attr = ram[this.attribute(y, col)];
      const bright = (attr >> 3) & 8;
      const ink = pal[bright | (attr & 7)];
      const paper = pal[bright | ((attr >> 3) & 7)];
      const bits = ram[this.bitmap(y, col)] ^ (this.flash && (attr & 128) ? 255 : 0);
      for (let mask = 128; mask; mask >>= 1) {
        const colour = bits & mask ? ink : paper;
        dots[out++] = colour;
        dots[out++] = colour;
      }
      return;
    }

    const start = (y & 127) * 128 + col * 4;
    const quartet = (this.memory.hmpr >> 3) & 12;
    for (let i = start; i < start + 4; i++) {
      const b = ram[i];
      if (this.mode === 4) {
        dots[out++] = pal[b >> 4];
        dots[out++] = pal[b >> 4];
        dots[out++] = pal[b & 15];
        dots[out++] = pal[b & 15];
      } else {
        dots[out++] = pal[quartet | (b >> 6)];
        dots[out++] = pal[quartet | ((b >> 4) & 3)];
        dots[out++] = pal[quartet | ((b >> 2) & 3)];
        dots[out++] = pal[quartet | (b & 3)];
      }
    }
  }
}
