import type { StateReader, StateWriter } from '../../shared/state-io.ts';

const MASK = 0x7ffff;

/** FX 1.26 pp. 8-14. The two control bytes select a variable-length set
 * of operands. Changes persist until another instruction overrides them. */
export class Xdl {
  private pc = 0;
  private repeat = 0;
  private end = true;
  mode = 0; // off, text, standard, high resolution, low resolution
  overlay = 0;
  stride = 0;
  font = 0;
  textX = 0;
  textY = 0;
  mapEnabled = false;
  map = 0;
  mapStride = 0;
  cellWidth = 8;
  cellHeight = 8;
  mapX = 0;
  mapY = 0;
  attributes = 0x11;
  priority = 255;

  constructor(private readonly ram: Uint8Array) {}

  begin(address: number, enabled: boolean): void {
    this.pc = address & MASK;
    this.end = !enabled;
    this.mode = this.repeat = this.textX = this.textY = this.font = 0;
    this.overlay = this.stride = this.map = this.mapStride = 0;
    this.mapX = this.mapY = 0;
    this.mapEnabled = false;
    this.cellWidth = this.cellHeight = 8;
    this.attributes = 0x11;
    this.priority = 255;
  }

  private byte(): number {
    const value = this.ram[this.pc];
    this.pc = (this.pc + 1) & MASK;
    return value;
  }

  private word(): number { return this.byte() | (this.byte() << 8); }
  private address(): number { return this.word() | ((this.byte() & 7) << 16); }

  line(): void {
    if (this.repeat) {
      this.repeat--;
      return;
    }
    if (this.end) {
      this.mode = 0;
      this.mapEnabled = false;
      return;
    }
    const control = this.word();
    switch (control & 7) {
      case 0: break;
      case 1: this.mode = 1; break;
      case 2: this.mode = control & 0x1000 ? 3 : control & 0x2000 ? 4 : 2; break;
      default: this.mode = 0;
    }
    if (control & 24) this.mapEnabled = (control & 24) === 8;
    if (control & 32) this.repeat = this.byte();
    if (control & 64) {
      this.overlay = this.address();
      this.stride = this.word() & 4095;
    }
    if (control & 128) {
      this.textX = this.byte() & 7;
      this.textY = this.byte() & 7;
    }
    if (control & 256) this.font = this.byte() << 11;
    if (control & 512) {
      this.map = this.address();
      this.mapStride = this.word() & 4095;
    }
    if (control & 1024) {
      this.mapX = this.byte() & 31;
      this.mapY = this.byte() & 31;
      this.cellWidth = Math.max(8, (this.byte() & 31) + 1);
      this.cellHeight = (this.byte() & 31) + 1;
    }
    if (control & 2048) {
      this.attributes = this.byte();
      this.priority = this.byte();
    }
    this.end = !!(control & 0x8000);
  }

  advance(): void {
    if (this.mode === 1) this.textY = (this.textY + 1) & 7;
    if (this.mode && (this.mode !== 1 || !this.textY)) this.overlay = (this.overlay + this.stride) & MASK;
    if (this.mapEnabled && ++this.mapY >= this.cellHeight) {
      this.mapY = 0;
      this.map = (this.map + this.mapStride) & MASK;
    }
  }

  saveState(w: StateWriter): void {
    w.u32(this.pc); w.u8(this.repeat); w.bool(this.end); w.u8(this.mode);
    w.u32(this.overlay); w.u16(this.stride); w.u32(this.font);
    w.u8(this.textX); w.u8(this.textY);
    w.bool(this.mapEnabled); w.u32(this.map); w.u16(this.mapStride);
    w.u8(this.cellWidth); w.u8(this.cellHeight); w.u8(this.mapX); w.u8(this.mapY);
    w.u8(this.attributes); w.u8(this.priority);
  }

  loadState(r: StateReader): void {
    this.pc = r.u32() & MASK; this.repeat = r.u8(); this.end = r.bool(); this.mode = r.u8();
    this.overlay = r.u32() & MASK; this.stride = r.u16(); this.font = r.u32() & MASK;
    this.textX = r.u8(); this.textY = r.u8();
    this.mapEnabled = r.bool(); this.map = r.u32() & MASK; this.mapStride = r.u16();
    this.cellWidth = r.u8(); this.cellHeight = r.u8(); this.mapX = r.u8(); this.mapY = r.u8();
    this.attributes = r.u8(); this.priority = r.u8();
    if (!this.cellWidth || !this.cellHeight || this.mode > 4) throw new Error('Invalid VBXE XDL state');
  }
}
