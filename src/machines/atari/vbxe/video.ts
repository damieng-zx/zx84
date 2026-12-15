import type { StateReader, StateWriter } from '../../shared/state-io.ts';
import { ATARI_SCREEN_WIDTH, ATARI_SCREEN_HEIGHT } from '../constants.ts';
import type { Gtia } from '../gtia.ts';
import { writeCutX } from '../line-writes.ts';
import { Xdl } from './xdl.ts';

const MASK = 0x7ffff;
const WIDTH = ATARI_SCREEN_WIDTH;

/** FX 1.26 pp. 15-26. Resolve the two overlay samples for each GTIA pixel
 * before scaling, retaining the winning GTIA layers even for equal colours. */
export class VbxeVideo {
  readonly xdl: Xdl;
  readonly palette = new Uint32Array(1024).fill(0xff000000);
  readonly pixels = new Uint8Array(WIDTH * 2 * ATARI_SCREEN_HEIGHT * 4);
  readonly out = new Uint32Array(this.pixels.buffer);
  collisions = 0;
  private left = 0;

  constructor(private readonly ram: Uint8Array, private readonly regs: Uint8Array) {
    this.xdl = new Xdl(ram);
  }

  // A CPU store completes at the end of its instruction. Queue changes
  // while the CPU runs this line, replay them as GTIA walks the pixels.
  // Only display changes are queued. CSEL auto-increment and MEMAC must
  // already be current on the next CPU access.
  private readonly changes = new Uint32Array(128);
  private readonly values = new Uint8Array(128);
  private readonly cuts = new Int16Array(128);
  private count = 0;
  private applied = 0;
  private stamped = 0;
  private readonly custom = new Uint8Array(256);

  setDefaultPalette(colors: Uint32Array): void {
    for (let i = 0; i < 256; i++) if (!this.custom[i]) this.palette[i] = colors[i];
  }

  change(index: number, value: number, defer: boolean): void {
    if (!defer) {
      this.apply(index, value);
      return;
    }
    this.changes[this.count] = index;
    this.values[this.count++] = value;
  }

  private apply(index: number, value: number): void {
    if (index < 32) {
      if (index === 10) this.collisions = 0;
      this.regs[index] = value;
      return;
    }
    const colour = (index - 32) >> 2;
    const shift = (index & 3) * 8;
    const component = (value & 254) | (value >> 7);
    this.palette[colour] = (this.palette[colour] & ~(255 << shift)) | (component << shift);
    if (colour < 256) this.custom[colour] = 1;
  }

  stamp(cycle: number): void {
    while (this.stamped < this.count) this.cuts[this.stamped++] = writeCutX(0x12, cycle);
  }

  private replay(x: number): void {
    while (this.applied < this.count && this.cuts[this.applied] <= x) {
      this.apply(this.changes[this.applied], this.values[this.applied]);
      this.applied++;
    }
  }

  finishLine(): void {
    if (this.count) this.replay(0x7fff);
    this.applied = this.count = this.stamped = 0;
  }

  reset(): void {
    this.finishLine();
    this.collisions = 0;
    this.xdl.begin(0, false);
  }

  beginLine(y: number): void {
    const r = this.regs;
    if (y === 0) this.xdl.begin(r[1] | r[2] << 8 | r[3] << 16, !!(r[0] & 1));
    else this.xdl.advance();
    this.xdl.line();
    const width = this.xdl.attributes & 3;
    this.left = width === 1 ? 8 : width === 2 ? 0 : 40;
  }

  /** Negative denotes a transparent text background. */
  private overlay(x: number): number {
    const d = this.xdl, v = this.ram;
    if (d.mode === 1) {
      x += d.textX;
      const cell = d.overlay + ((x >> 3) << 1);
      const attr = v[(cell + 1) & MASK];
      const glyph = v[d.font + (v[cell & MASK] << 3) + d.textY];
      if (glyph & (128 >> (x & 7))) return attr & 127;
      return attr & 128 ? attr : -1;
    }
    if (d.mode === 3) {
      const pair = v[(d.overlay + (x >> 1)) & MASK];
      return x & 1 ? pair & 15 : pair >> 4;
    }
    return v[(d.overlay + (x >> (d.mode === 4 ? 2 : 1))) & MASK];
  }

  pixel(index: number, x: number, color: number, layer: number, gtia: Gtia,
    hires: boolean, bits: Uint8Array, pf3 = false): void {
    if (this.applied < this.count) this.replay(x);
    const d = this.xdl, r = this.regs, v = this.ram;
    const within = x >= this.left && x < WIDTH - this.left;
    const local = x - this.left;
    const extended = r[0] & 2;
    let attr = d.attributes, priority = d.priority, hitCell = 0;
    let lit = hires && !!bits[x];
    let foreground = gtia.colpf[1];
    if (within && d.mapEnabled) {
      const offset = local + d.mapX;
      const cell = d.map + Math.floor(offset / d.cellWidth) * 4;
      attr = v[(cell + 3) & MASK];
      priority = r[21 + (attr & 3)];
      if (attr & 8) hitCell = 128;
      if (!(layer & 15)) {
        if (attr & 4) {
          if (hires) {
            const pair = 2 * bits[x & ~1] + bits[x | 1];
            layer = pair < 2 ? 16 << pair : 64;
            color = pair === 3 ? gtia.colpf[3] : v[(cell + pair) & MASK];
            lit = false;
          } else {
            lit = layer === 64 || layer === (x & 1 ? 16 : 32);
            layer = 64;
          }
          hires = !hires;
        } else if (!hires && layer !== 128) {
          if (layer === 16) color = v[cell & MASK];
          if (layer === 32) color = v[(cell + 1) & MASK];
          if (layer === 64 && !pf3) color = v[(cell + 2) & MASK];
        }
        if (hires && layer === 64) {
          const shift = d.cellWidth > 16 ? 2 : d.cellWidth > 8 ? 1 : 0;
          const pattern = v[cell & MASK] & (128 >> ((offset % d.cellWidth) >> shift));
          color = pattern ? gtia.colpf[3] : v[(cell + 2) & MASK];
          foreground = v[(cell + 1) & MASK];
          if (lit && !extended) color = (color & 240) | (foreground & 14);
        }
      }
    }
    if (lit && extended) color = foreground;
    const background = this.palette[((attr >> 6) << 8) | (color & (extended ? 255 : 254))];
    const dst = index * 2;
    if (!within || !d.mode) {
      this.out[dst] = this.out[dst + 1] = background;
      return;
    }
    for (let i = 0; i < 2; i++) {
      const ink = this.overlay(local * 2 + i);
      const transparent = !(r[0] & 4) && ((d.mode === 1 ? ink < 0 : ink === 0) ||
        ((r[0] & 8) && (ink & 15) === 15));
      const code = ink < 0 ? 128 : ink;
      if (!transparent && (r[9] & (1 << (code >> 5)))) this.collisions |= (layer & 127) | hitCell;
      this.out[dst + i] = !transparent && (priority & layer)
        ? this.palette[((attr & 48) << 4) | code] : background;
    }
  }

  saveState(w: StateWriter): void {
    w.u8(this.collisions); w.raw(this.custom);
    for (const rgb of this.palette) w.u32(rgb);
    this.xdl.saveState(w);
  }

  loadState(r: StateReader): void {
    this.finishLine();
    this.collisions = r.u8(); r.rawInto(this.custom);
    for (let i = 0; i < this.palette.length; i++) this.palette[i] = r.u32();
    this.xdl.loadState(r);
  }
}
