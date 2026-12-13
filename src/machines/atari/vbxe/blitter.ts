import type { StateReader, StateWriter } from '../../shared/state-io.ts';

const MASK = 0x7ffff;

/**
 * FX 1.26 Programmer's Manual pp. 30-37, 45-46. A list is a stream of
 * packed 21-byte BCBs in VRAM. Fetch the next block only after the last
 * destination write (a blit can construct the following block).
 */
export class VbxeBlitter {
  busy = 0; // 1 fetching, 2 drawing
  irq = false;
  collision = 0;
  private readonly block = new Uint8Array(21);
  private address = 0;
  private fetched = 0;
  private clocks = 0;
  private x = 0;
  private y = 0;
  private source = 0;
  private dest = 0;
  private sx = 0;
  private sy = 0;
  private dx = 0;
  private dy = 0;
  private width = 0;
  private height = 0;
  private zoomX = 1;
  private zoomY = 1;
  private repeat = 0;
  private mode = 0;
  private sample = 0;

  constructor(private readonly ram: Uint8Array, private readonly regs: Uint8Array) {}

  reset(): void {
    this.busy = this.collision = 0;
    this.irq = false;
  }

  start(value: number): void {
    if (!(value & 1)) {
      this.busy = 0;
      return;
    }
    if (this.busy) return;
    const r = this.regs;
    this.address = (r[16] | r[17] << 8 | r[18] << 16) & MASK;
    this.clocks = this.fetched = this.collision = 0;
    this.busy = 1;
  }

  private decode(): void {
    const b = this.block;
    this.source = (b[0] | b[1] << 8 | b[2] << 16) & MASK;
    this.dest = (b[6] | b[7] << 8 | b[8] << 16) & MASK;
    // Vertical steps are signed 13-bit line pitches. X steps are signed bytes.
    this.sy = (b[3] | b[4] << 8) << 19 >> 19;
    this.dy = (b[9] | b[10] << 8) << 19 >> 19;
    this.sx = b[5] << 24 >> 24;
    this.dx = b[11] << 24 >> 24;
    this.zoomX = (b[18] & 7) + 1;
    this.zoomY = (b[18] >> 4 & 7) + 1;
    this.width = (1 + b[12] + ((b[13] & 1) << 8)) * this.zoomX;
    this.height = (1 + b[14]) * this.zoomY;
    this.repeat = b[19] & 128 ? (b[19] & 63) + 1 : 512;
    this.mode = b[20] & 7;
  }

  /** Eight VRAM clocks per CPU cycle, before display fetch contention.
   * Even a cyclic list consumes clocks and can be stopped by the CPU. */
  advance(cycles: number): void {
    this.clocks += cycles * 8;
    const b = this.block;
    while (this.clocks > 0 && this.busy) {
      if (this.busy === 1) {
        b[this.fetched++] = this.ram[this.address];
        this.address = (this.address + 1) & MASK;
        this.clocks--;
        if (this.fetched === b.length) {
          this.decode();
          this.x = this.y = 0;
          this.busy = 2;
        }
        continue;
      }
      const read = this.x % this.zoomX === 0 && b[15] !== 0;
      if (read) {
        const row = Math.floor(this.y / this.zoomY);
        const col = (this.x / this.zoomX) % this.repeat;
        this.sample = this.ram[(this.source + row * this.sy + col * this.sx) & MASK];
      }
      const value = (this.sample & b[15]) ^ b[16];
      // A transparent zero skips the destination cycle(s), except for
      // AND which must write zero. Every output consumes at least a clock.
      const destination = !this.mode || (this.mode === 4 && !value) ? 1
        : !value ? 0 : this.mode === 1 && !b[17] ? 1 : 2;
      const cost = Math.max(1, Number(read) + destination);
      if (this.clocks < cost) return;
      this.clocks -= cost;
      const at = (this.dest + this.dy * this.y + this.dx * this.x) & MASK;
      this.write(at, value, b[17]);
      if (++this.x < this.width) continue;
      this.x = 0;
      if (++this.y < this.height) continue;
      if (b[20] & 8) {
        this.busy = 1;
        this.fetched = 0;
      } else {
        this.busy = 0;
        if (this.regs[20] & 1) this.irq = true;
      }
    }
  }

  private write(at: number, value: number, mask: number): void {
    if (this.mode === 0) {
      this.ram[at] = value;
      return;
    }
    if (!value && this.mode !== 4) return;
    const old = this.ram[at];
    if (this.mode === 6) {
      // Hires has two independent transparent pixels and two-colour groups.
      const hi = value & 0xf0, lo = value & 15;
      if (!this.collision && hi && (old & 0xf0) && (mask & (1 << (old >> 5)))) {
        this.collision = old & 0xf0;
      }
      if (!this.collision && lo && (old & 15) && (mask & (1 << ((old & 15) >> 1)))) {
        this.collision = old & 15;
      }
      this.ram[at] = (hi || (old & 0xf0)) | (lo || (old & 15));
      return;
    }
    if (!this.collision && value && old && (mask & (1 << (old >> 5)))) this.collision = old;
    switch (this.mode) {
      case 1: this.ram[at] = value; break;
      case 2: this.ram[at] = old + value; break;
      case 3: this.ram[at] = old | value; break;
      case 4: this.ram[at] = old & value; break;
      case 5: this.ram[at] = old ^ value; break;
    }
  }

  saveState(w: StateWriter): void {
    w.u8(this.busy); w.bool(this.irq); w.u8(this.collision);
    w.raw(this.block); w.u32(this.address); w.u8(this.fetched);
    w.u32(this.clocks); w.u16(this.x); w.u16(this.y); w.u8(this.sample);
  }

  loadState(r: StateReader): void {
    this.busy = r.u8(); this.irq = r.bool(); this.collision = r.u8();
    r.rawInto(this.block); this.address = r.u32(); this.fetched = r.u8();
    this.clocks = r.u32(); this.x = r.u16(); this.y = r.u16(); this.sample = r.u8();
    this.decode();
    if (this.busy > 2 || this.address > MASK || this.fetched > 21 ||
        (this.busy === 1 && (this.fetched >= 21 || this.clocks !== 0)) ||
        (this.busy === 2 && (this.x >= this.width || this.y >= this.height || this.clocks > 2))) {
      throw new Error('Invalid VBXE blitter state');
    }
  }
}
