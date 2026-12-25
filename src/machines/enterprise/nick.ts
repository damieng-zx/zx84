/**
 * Nick — the Enterprise's video chip.
 *
 * Nick has no fixed screen. It walks a *line parameter table* (LPT) in video
 * RAM: a list of 16-byte line parameter blocks (LPBs), each of which sets the
 * mode, margins, data pointers and an eight-colour palette for a run of 1 to
 * 256 lines. The programmer supplies the whole frame this way, the vertical
 * blanking and sync included; Nick only fixes the horizontal timing.
 *
 * LPB layout:
 *   +0      256 - number of lines in this block
 *   +1      b7 VINT (interrupt output), b6-5 colour mode (2/4/16/256),
 *           b4 VRES, b3-1 video mode, b0 RELOAD (restart the table after this)
 *   +2      b5-0 left margin (slot), b6 LSBALT, b7 MSBALT
 *   +3      b5-0 right margin (slot), b6 ALTIND1, b7 ALTIND0
 *   +4/5    LD1 — pixel/attribute/character data
 *   +6/7    LD2 — character font base or attribute-mode bitmap
 *   +8..15  palette entries 0-7 (entries 8-15 come from FIXBIAS, port 0x80)
 *
 * A line is 57 slots, each long enough for two bytes from video RAM. Slots
 * 0-7 read the LPB, slots 54-56 refresh the RAM, and the 46 between them can
 * show a picture.
 *
 * Sources: "Nick Chip Programmers Guide" (Enterprise Technical Documentation,
 * ep128.hu), called the Guide below; and "Nick and Dave", a technical
 * description with notes from users of the real machine (English translation),
 * called the Notes.
 */

import { EP_FRAME_WIDTH, NICK_FIRST_VISIBLE_SLOT, NICK_VISIBLE_SLOTS } from './constants.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

/** Video modes (LPB +1 bits 3-1). */
const MODE_VSYNC = 0;
const MODE_PIXEL = 1;
const MODE_ATTR = 2;
const MODE_CH256 = 3;
const MODE_CH128 = 4;
const MODE_CH64 = 5;
const MODE_LPIXEL = 7;

/** The slots that can fetch display bytes (Guide, 5): the LPB takes the eight
 *  before them and RAM refresh the three after. */
const FIRST_DISPLAY_SLOT = 8;
const END_DISPLAY_SLOT = 54;

/** Port 0x83 (LPH) control bits, both 1 in normal use (Guide, 13). */
const LPH_CLOCK = 0x40;
const LPH_NO_LOAD = 0x80;

/** LPB +1 bits not decoded into fields. */
const MB_RELOAD = 0x01;
const MB_VRES = 0x10;
const MB_VINT = 0x80;

/** First byte of a saved state, and the length of the states written before
 *  they had one. */
const STATE_VERSION = 1;
const UNVERSIONED_STATE_LENGTH = 46;

/**
 * Nick's eight-bit colour, as ABGR. Red is bits 0, 3 and 6 with weights 4, 2
 * and 1 out of 7, green bits 1, 4 and 7 likewise, and blue bits 2 and 5 with
 * weights 2 and 1 out of 3 (Guide, 12).
 */
export const NICK_COLOURS: Uint32Array = Uint32Array.from({ length: 256 }, (_, c) => {
  const bit = (n: number): number => (c >> n) & 1;
  const red = Math.round((bit(0) * 4 + bit(3) * 2 + bit(6)) * 255 / 7);
  const green = Math.round((bit(1) * 4 + bit(4) * 2 + bit(7)) * 255 / 7);
  const blue = (bit(2) * 2 + bit(5)) * 85;
  return (0xFF000000 | (blue << 16) | (green << 8) | red) >>> 0;
});

/** The blanking level. */
const BLACK = NICK_COLOURS[0];

/** Colour modes (LPB +1 bits 6-5). */
const COLOURS_2 = 0;
const COLOURS_4 = 1;
const COLOURS_16 = 2;

/**
 * The first of the two palette entries a two-colour byte uses, from the bits
 * that pick it (Guide, 7 and 8). Bit 7 of a display byte or character code
 * moves on from entries 0 and 1 to 2 and 3; bit 0 of a display byte, or bit 6
 * of a character code, moves on by four.
 */
function pairBase(bits: number): number {
  return ((bits & 0x80) >> 6) | (bits & 0x41 ? 4 : 0);
}

/** Set `width` pixels to one colour. */
function fillPixels(row: Uint32Array, x: number, width: number, colour: number): void {
  for (const end = x + width; x < end; x++) row[x] = colour;
}

export class Nick {
  /** Port 0x80: FIXBIAS. Bits 4-0 are the top five bits of palette entries
   *  8-15; the rest (external colour priority, speaker off) drive pins that
   *  nothing here is connected to. */
  fixBias = 0;
  /** Port 0x81: border colour. */
  border = 0;
  /** Ports 0x82/0x83: line parameter table base address (16-byte aligned). */
  lptBase = 0;
  /** Port 0x83 as last written. */
  port3 = 0xF0;
  /** Address of the line parameter block being shown. */
  lptAddr = 0;
  /** VINT, as read from the block for this line. */
  interruptFlag = false;
  videoMode = MODE_LPIXEL;
  private colourMode = 0;
  /** Which bits pick a pair of palette entries (see `pairBase`): of each
   *  display byte in the pixel modes, of each character code in the character
   *  modes. 0 where the ALT flags are clear or have no effect. */
  private pairMask = 0;
  ld1 = 0;
  ld2 = 0;
  /** Palette entries as Nick colour bytes; 8-15 from FIXBIAS. */
  private readonly palette = new Uint8Array(16);
  /** The last byte Nick put on its bus — what a read of 0x80-0x8F returns. */
  dataBus = 0xFF;

  /** Lines of the current block still to run, this one included; at 0 the
   *  next line starts the block at `lptAddr`. */
  private linesLeft = 0;
  /** LPB bytes 1 to 3 as last read. */
  private modeByte = 0;
  private leftByte = 0;
  private rightByte = 0;
  /** A forced reload of the table address waiting for the end of the line,
   *  and the address it loads. */
  private restartPending = false;
  private restartAddr = 0;

  /** Raised when VINT changes; the machine hands it to Dave's INT1 input. */
  onInterrupt: ((active: boolean) => void) | null = null;

  constructor(private readonly vram: Uint8Array) {
    this.reset();
  }

  /**
   * Nick comes up scanning whatever is in the RAM until software gives it a
   * table (Guide, 3). The address it starts from is not documented; 0 is
   * assumed, with port 0x83 as in normal running.
   */
  reset(): void {
    this.border = 0;
    this.lptBase = 0;
    this.port3 = 0xF0;
    this.lptAddr = 0;
    this.linesLeft = 0;
    this.restartPending = false;
    this.restartAddr = 0;
    this.ld1 = 0;
    this.ld2 = 0;
    this.dataBus = 0xFF;
    this.palette.fill(0);
    this.setFixBias(0);
    this.setBlockBytes(MODE_LPIXEL << 1, 0, 0);
    this.interruptFlag = false;
  }

  /** Ports 0x80-0x83, repeated up to 0x8F. */
  writePort(port: number, value: number): void {
    const wasHeld = !(this.port3 & LPH_NO_LOAD);
    switch (port & 3) {
      case 0:
        this.setFixBias(value);
        return;
      case 1:
        this.border = value;
        return;
      case 2:
        this.lptBase = (this.lptBase & 0xF000) | (value << 4);
        break;
      case 3:
        this.port3 = value;
        this.lptBase = ((value & 0x0F) << 12) | (this.lptBase & 0x0FF0);
        break;
    }
    // While LPH bit 7 is low the table address follows the base (Guide, 13).
    // This line's block has been read already, so the next line is the first
    // to use it. The value held when bit 7 goes high again is the one kept:
    // later writes wait for a RELOAD block.
    if (!(this.port3 & LPH_NO_LOAD) && (!wasHeld || this.restartAddr !== this.lptBase)) {
      this.restartPending = true;
      this.restartAddr = this.lptBase;
    }
  }

  /** Nick's registers cannot be read: a read finds the state of its bus. */
  readPort(): number { return this.dataBus; }

  private setFixBias(value: number): void {
    this.fixBias = value;
    for (let i = 0; i < 8; i++) this.palette[8 + i] = ((value & 0x1F) << 3) | i;
  }

  /** Take in LPB bytes 1 (mode), 2 (left margin) and 3 (right margin). */
  private setBlockBytes(mode: number, left: number, right: number): void {
    this.modeByte = mode;
    this.leftByte = left;
    this.rightByte = right;
    this.videoMode = (mode >> 1) & 7;
    this.colourMode = (mode >> 5) & 3;
    this.pairMask = this.colourMode === COLOURS_2 ? this.decodePairMask(left, right) : 0;
  }

  /**
   * MSBALT and LSBALT work in the two-colour pixel modes (Guide, 7), ALTIND1
   * and ALTIND0 in the two-colour character modes (Guide, 8). The attribute
   * mode is given neither: its attribute byte names both colours.
   */
  private decodePairMask(left: number, right: number): number {
    switch (this.videoMode) {
      case MODE_PIXEL:
      case MODE_LPIXEL:
        return (left & 0x80) | ((left & 0x40) >> 6);         // MSBALT: bit 7; LSBALT: bit 0
      case MODE_CH256:
      case MODE_CH128:
      case MODE_CH64:
        return ((right & 0x40) << 1) | ((right & 0x80) >> 1); // ALTIND1: bit 7; ALTIND0: bit 6
      default:
        return 0;
    }
  }

  saveState(w: StateWriter): void {
    w.u8(STATE_VERSION);
    w.u8(this.fixBias); w.u8(this.border); w.u16(this.lptBase); w.u8(this.port3);
    w.u16(this.lptAddr); w.u16(this.linesLeft);
    w.bool(this.restartPending); w.u16(this.restartAddr);
    w.u8(this.modeByte); w.u8(this.leftByte); w.u8(this.rightByte);
    w.u16(this.ld1); w.u16(this.ld2);
    for (let i = 0; i < 8; i++) w.u8(this.palette[i]);
    w.u8(this.dataBus);
  }

  /** Dave's state holds its own copy of the interrupt input, so loading does
   *  not raise `onInterrupt`. */
  loadState(r: StateReader): void {
    if (r.remaining === UNVERSIONED_STATE_LENGTH) {
      this.loadUnversionedState(r);
      return;
    }
    const version = r.u8();
    if (version !== STATE_VERSION) throw new Error(`Unknown Nick state version ${version}`);
    this.setFixBias(r.u8()); this.border = r.u8(); this.lptBase = r.u16() & 0xFFF0; this.port3 = r.u8();
    this.lptAddr = r.u16() & 0xFFF0; this.linesLeft = r.u16();
    this.restartPending = r.bool(); this.restartAddr = r.u16() & 0xFFF0;
    this.setBlockBytes(r.u8(), r.u8(), r.u8());
    this.interruptFlag = (this.modeByte & MB_VINT) !== 0;
    this.ld1 = r.u16(); this.ld2 = r.u16();
    for (let i = 0; i < 8; i++) this.palette[i] = r.u8();
    this.dataBus = r.u8();
  }

  /** The 46-byte layout, which kept the LPB's fields apart. */
  private loadUnversionedState(r: StateReader): void {
    this.setFixBias(r.u8()); this.border = r.u8(); this.lptBase = r.u16() & 0xFFF0; this.port3 = r.u8();
    this.restartPending = (r.u8() & 0xC0) !== 0;
    this.restartAddr = this.lptBase;
    this.lptAddr = r.u16() & 0xFFF0;
    this.linesLeft = Math.max(0, r.i32());
    r.u16();                                              // lines in the block
    let mode = 0;
    if (r.bool()) mode |= MB_VINT;
    if (r.bool()) mode |= MB_VRES;
    if (r.bool()) mode |= MB_RELOAD;
    mode |= (r.u8() & 3) << 5;
    mode |= (r.u8() & 7) << 1;
    let left = r.u8() & 0x3F;
    let right = r.u8() & 0x3F;
    if (r.bool()) left |= 0x40;                           // LSBALT
    if (r.bool()) left |= 0x80;                           // MSBALT
    if (r.bool()) right |= 0x80;                          // ALTIND0
    if (r.bool()) right |= 0x40;                          // ALTIND1
    this.setBlockBytes(mode, left, right);
    this.interruptFlag = (mode & MB_VINT) !== 0;
    this.ld1 = r.u16(); this.ld2 = r.u16();
    for (let i = 0; i < 8; i++) this.palette[i] = r.u8();
    for (let i = 8; i < 16; i++) r.u8();                  // 8-15 follow FIXBIAS
    this.dataBus = r.u8();
  }

  /** Lines of the current block still to run (the debugger). */
  get blockLinesLeft(): number { return this.linesLeft; }

  /** True while the current block is a VSYNC block. */
  get inVsync(): boolean { return this.videoMode === MODE_VSYNC; }

  /**
   * The start of a line, before the CPU runs it: slots 0-7, which read the
   * LPB.
   *
   * The block is read again on every one of its lines (Notes, port 0xB4: VINT
   * is the bit read from the block on that line), so a change to its mode,
   * margins or palette shows on the next line. Only the line count and, where
   * they run on from line to line, the data pointers are kept from the
   * block's first line.
   */
  beginLine(): void {
    const v = this.vram;
    const a = this.lptAddr;                               // 16-byte aligned: a + 15 cannot wrap
    const firstLine = this.linesLeft === 0;
    if (firstLine) this.linesLeft = 256 - v[a];           // 0 means 256 lines
    this.setBlockBytes(v[a + 1], v[a + 2], v[a + 3]);

    // LD1 goes back to its start on every line unless VRES is set, which
    // repeats pixels, attributes or character codes down the block (Guide,
    // 7-9). VRES has no documented effect in the character modes, where it
    // should be 0; it is taken to work the same way there.
    if (firstLine || !(this.modeByte & MB_VRES)) this.ld1 = v[a + 4] | (v[a + 5] << 8);

    // LD2 is only loaded once. The attribute mode's bitmap runs on through it
    // whatever VRES says (Guide, 9). In the character modes it is the font
    // address above the character code, and each line of the block uses the
    // next set of font bytes (Guide, 8).
    if (firstLine) {
      this.ld2 = v[a + 6] | (v[a + 7] << 8);
    } else if (this.videoMode >= MODE_CH256 && this.videoMode <= MODE_CH64) {
      this.ld2 = (this.ld2 + 1) & 0xFFFF;
    }

    for (let i = 0; i < 8; i++) this.palette[i] = v[a + 8 + i];
    this.dataBus = v[a + 15];

    const vint = (this.modeByte & MB_VINT) !== 0;
    if (vint !== this.interruptFlag) {
      this.interruptFlag = vint;
      this.onInterrupt?.(vint);
    }
  }

  /** The end of a line: draw it into `row` from `rowOffset` (768 pixels, or
   *  null when it is off screen and only Nick's state moves on), then move
   *  through the line parameter table. */
  endLine(row: Uint32Array | null, rowOffset: number): void {
    if (this.videoMode === MODE_VSYNC) {
      // The output stays at the blanking level for the whole line; the
      // margins only time the sync pulse (Guide, 10).
      if (row) row.fill(BLACK, rowOffset, rowOffset + EP_FRAME_WIDTH);
    } else {
      this.drawLine(row, rowOffset);
    }
    this.nextLine();
  }

  /**
   * Border colour outside the margins, display from the left one up to the
   * right one; none at all if the right is not beyond the left (Guide, 5).
   *
   * The frame is a slot wider at each side than the 46 that can fetch display
   * bytes. A margin beyond those 46 keeps the border out of the extra slot
   * but brings in no data. What it shows then is not documented: black is
   * assumed, and LD1 and LD2 do not step.
   */
  private drawLine(row: Uint32Array | null, rowOffset: number): void {
    const left = this.leftByte & 0x3F;
    const right = this.rightByte & 0x3F;
    const slot0 = rowOffset - NICK_FIRST_VISIBLE_SLOT * 16;   // where slot 0 would be
    if (row) {
      row.fill(NICK_COLOURS[this.border], rowOffset, rowOffset + EP_FRAME_WIDTH);
      const from = Math.max(left, NICK_FIRST_VISIBLE_SLOT);
      const to = Math.min(right, NICK_FIRST_VISIBLE_SLOT + NICK_VISIBLE_SLOTS);
      if (from < to) row.fill(BLACK, slot0 + from * 16, slot0 + to * 16);
    }
    const end = Math.min(right, END_DISPLAY_SLOT);
    for (let slot = Math.max(left, FIRST_DISPLAY_SLOT); slot < end; slot++) {
      this.renderSlot(row, slot0 + slot * 16);
    }
  }

  /** Count the line off, and pick the block the next one reads. */
  private nextLine(): void {
    if (this.linesLeft > 0) this.linesLeft--;
    if (this.restartPending || !(this.port3 & LPH_NO_LOAD)) {
      // While it is held at the base, every line starts the first block again.
      this.lptAddr = this.restartAddr;
      this.linesLeft = 0;
      this.restartPending = false;
    } else if (this.linesLeft === 0 && (this.port3 & LPH_CLOCK)) {
      // With LPH bit 6 low the table address is not clocked (Guide, 13),
      // which is taken to mean the same block runs again.
      this.lptAddr = this.modeByte & MB_RELOAD ? this.lptBase : (this.lptAddr + 16) & 0xFFFF;
    }
  }

  /**
   * One display slot: fetch its bytes, move LD1 and LD2 on, leave the last
   * byte fetched on the bus and, unless `row` is null, draw 16 output pixels
   * at `x` in it.
   */
  private renderSlot(row: Uint32Array | null, x: number): void {
    switch (this.videoMode) {
      case MODE_PIXEL: {                                  // two bytes a slot (Guide, 7)
        const first = this.fetchLd1();
        const second = this.fetchLd1();
        if (row) {
          this.drawPixelByte(row, x, 1, first);
          this.drawPixelByte(row, x + 8, 1, second);
        }
        return;
      }
      case MODE_LPIXEL: {                                 // one, at half the resolution
        const byte = this.fetchLd1();
        if (row) this.drawPixelByte(row, x, 2, byte);
        return;
      }
      case MODE_ATTR: {
        // Background entry in the attribute's high four bits, foreground in
        // the low four (Guide, 9). The order of the two fetches is not
        // documented: attribute first is assumed, as the character modes must
        // read their code first. Colour modes other than 2 are documented
        // only as unpredictable; they are assumed to change nothing.
        const attribute = this.fetchLd1();
        const bitmap = this.fetch(this.ld2);
        this.ld2 = (this.ld2 + 1) & 0xFFFF;
        if (row) this.drawTwoColours(row, x, 2, bitmap, attribute >> 4, attribute & 0x0F);
        return;
      }
      case MODE_CH256: this.renderCharacter(row, x, 8); return;
      case MODE_CH128: this.renderCharacter(row, x, 7); return;
      case MODE_CH64: this.renderCharacter(row, x, 6); return;
      default:
        // Mode 6 is unused (Guide, 4). It is assumed to read a byte a slot
        // from LD1 and show nothing: `drawLine` has blacked the slot already.
        this.fetchLd1();
    }
  }

  /**
   * A character slot (Guide, 8): the code from LD1, then its font byte, whose
   * address is LD2 above the low `codeBits` bits of the code. ALTIND1 and
   * ALTIND0 look at the whole code, so in CH256, and for bit 6 in CH128, a bit
   * can pick both the character and its colours.
   */
  private renderCharacter(row: Uint32Array | null, x: number, codeBits: number): void {
    const code = this.fetchLd1();
    const byte = this.fetch(((this.ld2 << codeBits) | (code & ((1 << codeBits) - 1))) & 0xFFFF);
    if (row) this.drawByte(row, x, 2, byte, pairBase(code & this.pairMask));
  }

  private fetch(address: number): number {
    return (this.dataBus = this.vram[address]);
  }

  private fetchLd1(): number {
    const byte = this.fetch(this.ld1);
    this.ld1 = (this.ld1 + 1) & 0xFFFF;
    return byte;
  }

  /** A byte of the pixel modes. The bits MSBALT and LSBALT take for choosing
   *  colours are drawn as 0 whichever way they were set (Guide, 7). */
  private drawPixelByte(row: Uint32Array, x: number, dot: number, byte: number): void {
    const taken = byte & this.pairMask;
    this.drawByte(row, x, dot, byte ^ taken, pairBase(taken));
  }

  /**
   * Turn a display byte into 8 * `dot` output pixels as the colour mode says
   * (Guide, 6). `base` is the entry for a 0 bit in two colours, and is not
   * used in the others.
   *
   * The bits of one pixel are not next to each other in the byte. The Guide
   * gives them most significant first: in 4 colours b3,b7 for the leftmost
   * pixel, then b2,b6, b1,b5 and b0,b4; in 16 colours b1,b5,b3,b7, then
   * b0,b4,b2,b6.
   */
  private drawByte(row: Uint32Array, x: number, dot: number, byte: number, base: number): void {
    switch (this.colourMode) {
      case COLOURS_2:
        this.drawTwoColours(row, x, dot, byte, base, base + 1);
        return;
      case COLOURS_4:
        for (let shift = 3; shift >= 0; shift--, x += 2 * dot) {
          const b = byte >> shift;
          const entry = ((b & 0x01) << 1) | ((b & 0x10) >> 4);
          fillPixels(row, x, 2 * dot, NICK_COLOURS[this.palette[entry]]);
        }
        return;
      case COLOURS_16:
        for (let shift = 1; shift >= 0; shift--, x += 4 * dot) {
          const b = byte >> shift;
          const entry = ((b & 0x01) << 3) | ((b & 0x10) >> 2) | ((b & 0x04) >> 1) | ((b & 0x40) >> 6);
          fillPixels(row, x, 4 * dot, NICK_COLOURS[this.palette[entry]]);
        }
        return;
      default:                                            // 256: the byte is the colour
        fillPixels(row, x, 8 * dot, NICK_COLOURS[byte]);
    }
  }

  /** Eight pixels, each `dot` wide, bit 7 leftmost: palette entry `ink` for a
   *  1 and `paper` for a 0. */
  private drawTwoColours(row: Uint32Array, x: number, dot: number, byte: number, paper: number, ink: number): void {
    const paperColour = NICK_COLOURS[this.palette[paper]];
    const inkColour = NICK_COLOURS[this.palette[ink]];
    for (let bit = 0x80; bit !== 0; bit >>= 1, x += dot) {
      fillPixels(row, x, dot, byte & bit ? inkColour : paperColour);
    }
  }
}

/** Width of one rendered line, in pixels. */
export const NICK_LINE_WIDTH = EP_FRAME_WIDTH;

/**
 * The text on a character-mode screen, read from the line parameter table.
 *
 * EXOS gives each text row its own LPB in a CH-mode (one block of nine lines
 * per row), so a row's characters are the LD1 bytes between its margins —
 * the codes are ASCII. Blocks in other modes are skipped. Returns the rows
 * top to bottom, or an empty list when the table holds no text.
 */
export function nickScreenText(vram: Uint8Array, lptBase: number): string[] {
  const rows: string[] = [];
  let a = lptBase & 0xFFF0;
  for (let n = 0; n < 128; n++) {
    const mode = vram[(a + 1) & 0xFFFF];
    const videoMode = (mode >> 1) & 7;
    if (videoMode >= MODE_CH256 && videoMode <= MODE_CH64) {
      const lm = vram[(a + 2) & 0xFFFF] & 0x3F;
      const rm = vram[(a + 3) & 0xFFFF] & 0x3F;
      const ld1 = vram[(a + 4) & 0xFFFF] | (vram[(a + 5) & 0xFFFF] << 8);
      let s = '';
      for (let i = 0; i < rm - lm && i < 64; i++) {
        const c = vram[(ld1 + i) & 0xFFFF] & 0x7F;
        s += c >= 0x20 && c < 0x7F ? String.fromCharCode(c) : ' ';
      }
      rows.push(s.replace(/\s+$/, ''));
    }
    if (mode & 0x01) break;
    a = (a + 16) & 0xFFFF;
  }
  return rows;
}
