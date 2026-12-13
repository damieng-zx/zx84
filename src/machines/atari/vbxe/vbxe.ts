import type { StateReader, StateWriter } from '../../shared/state-io.ts';
import { VbxeBlitter } from './blitter.ts';
import { VbxeVideo } from './video.ts';

/** VideoBoard XE FX 1.26a (no RAMBO). Register offsets are relative to Dx40.
 * See the FX Programmer's Manual pp. 27-29 and 38-46. */
export class Vbxe {
  readonly ram = new Uint8Array(512 * 1024);
  readonly regs = new Uint8Array(32);
  readonly blitter = new VbxeBlitter(this.ram, this.regs);
  readonly video = new VbxeVideo(this.ram, this.regs);

  constructor(readonly base: number, palette: Uint32Array) {
    this.video.palette.set(palette);
    this.reset();
  }

  reset(): void {
    this.video.reset();
    this.regs.fill(0);
    this.regs.fill(0xff, 21, 25);
    this.blitter.reset();
  }

  /** A wins overlaps for each bus master independently. The motherboard
   * resolves ROM, I/O and internal extended RAM before consulting EXTSEL. */
  offset(addr: number, antic: boolean): number {
    const control = this.regs[30], bank = this.regs[31];
    if ((bank & 128) && (control & (antic ? 4 : 8))) {
      const offset = addr - ((control & 0xf0) << 8);
      const size = 4096 << (control & 3);
      if (offset >= 0 && offset < size) return (((bank & 127) << 12) & -size) + offset;
    }
    const b = this.regs[29];
    if ((b & (antic ? 64 : 128)) && (addr & 0xc000) === 0x4000) {
      return ((b & 31) << 14) | (addr & 0x3fff);
    }
    return -1;
  }

  read(addr: number): number {
    const i = addr - this.base;
    switch (i) {
      case 0: return 0x10;
      case 1: return 0x26;
      case 10: return this.video.collisions;
      case 16: return this.blitter.collision;
      case 19: return this.blitter.busy;
      case 20: return Number(this.blitter.irq);
      case 30: case 31: return this.regs[i];
      default: return 0xff;
    }
  }

  write(addr: number, value: number, defer = false): void {
    const i = addr - this.base;
    if (i < 0 || i >= 32) return;
    const r = this.regs;
    if (i === 0 || i === 9 || i === 10 || (i >= 21 && i <= 24)) {
      this.video.change(i, value, defer);
      return;
    }
    r[i] = value;
    switch (i) {
      case 6: case 7: case 8: {
        // Each DAC changes immediately. Only blue advances the colour.
        const index = (r[5] & 3) * 256 + r[4];
        this.video.change(32 + index * 4 + i - 6, value, defer);
        if (i === 8) r[4]++;
        break;
      }
      case 19: this.blitter.start(value); break;
      case 20: this.blitter.irq = false; break;
    }
  }

  saveState(w: StateWriter): void {
    w.u16(this.base); w.raw(this.regs); w.raw(this.ram);
    this.blitter.saveState(w);
    this.video.saveState(w);
  }

  /** Caller consumes the base before fitting the board. */
  loadState(r: StateReader): void {
    r.rawInto(this.regs); r.rawInto(this.ram);
    this.blitter.loadState(r);
    this.video.loadState(r);
  }

  dump(): string {
    const hex = (n: number) => n.toString(16).toUpperCase().padStart(2, '0');
    const r = this.regs;
    return [
      'VBXE FX 1.26a at $' + hex(this.base),
      'VIDEO_CONTROL ' + hex(r[0]) + '  XDL $' + hex(r[3] & 7) + hex(r[2]) + hex(r[1]),
      'MEMAC A ' + hex(r[30]) + ' bank ' + hex(r[31]) + '  B ' + hex(r[29]),
      'Blitter ' + this.blitter.busy + '  IRQ ' + Number(this.blitter.irq) +
        '  collision ' + hex(this.blitter.collision) + '  raster ' + hex(this.video.collisions),
    ].join('\n');
  }
}
