/**
 * ULAplus: the 64-colour palette extension to the Spectrum ULA (also called the
 * "256-colour ULA", after the 256 colours a palette entry can name). A
 * replacement-ULA / FPGA feature, fitted here as an option on any Spectrum.
 *
 * From the ULAplus specification 1.1 (zxdesign.itch.io/ulaplus; the Sinclair
 * Wiki's ULAplus page carries the same text):
 *
 *   Port 0xBF3B  register port, write-only. Bits 6-7 pick the group, bits 0-5
 *                the sub-group within it.
 *   Port 0xFF3B  data port, read/write.
 *
 *   Group 00  palette: the sub-group is the entry (0-63). A data write sets the
 *             entry, a read returns it.
 *   Group 01  mode: data bit 0 turns the palette on. (Bit 1, grayscale, was
 *             optional in 1.0/1.1 and deprecated in 1.1a: kept, not drawn.)
 *             Reading returns the last mode byte written.
 *   Groups 10 and 11 are reserved.
 *
 * An entry is one byte, G3R3B2: bits 7-5 green, 4-2 red, 1-0 blue. Blue's
 * missing third bit is the OR of its two bits (1.1's "blue multiplexing"), so
 * blue 00/01/10/11 becomes 000/011/101/111. A 3-bit level hml is widened to
 * eight bits by repeating it, hmlhmlhm.
 *
 * While the palette is on, an attribute's FLASH and BRIGHT bits pick one of four
 * 16-entry CLUTs (FLASH the high bit): ink = CLUT*16 + INK, paper = CLUT*16 + 8 +
 * PAPER, and nothing flashes. The border is CLUT 0's paper (entry 8 + border);
 * the Timex hi-res colours are entries 24-31. The ULA does that lookup (ula.ts).
 *
 * The specification does not say what a reset does. Here a reset turns the
 * palette off and keeps the entries; only a new machine (power-on) starts with
 * them all zero. The ports are decoded on all 16 address bits.
 */

export const ULAPLUS_REGISTER_PORT = 0xBF3B;
export const ULAPLUS_DATA_PORT = 0xFF3B;
export const ULAPLUS_ENTRIES = 64;

/** Register groups (bits 6-7 of the register byte). */
const GROUP_PALETTE = 0;
const GROUP_MODE = 1;

/** A 3-bit level widened to eight bits by repetition (hml -> hmlhmlhm). */
const level8 = (l3: number): number => (l3 << 5) | (l3 << 2) | (l3 >> 1);

/** The 8-bit red, green and blue a palette byte shows. */
export function ulaPlusRgb(entry: number): [number, number, number] {
  const g = (entry >> 5) & 7;
  const r = (entry >> 2) & 7;
  const b2 = entry & 3;
  const b = (b2 << 1) | ((b2 >> 1) | (b2 & 1));
  return [level8(r), level8(g), level8(b)];
}

/** Every palette byte as an ABGR word (the ULA's pixel format), built once. */
const ABGR = new Uint32Array(256);
for (let e = 0; e < 256; e++) {
  const [r, g, b] = ulaPlusRgb(e);
  ABGR[e] = (0xFF000000 | (b << 16) | (g << 8) | r) >>> 0;
}

/** A palette byte as an ABGR word. */
export function ulaPlusAbgr(entry: number): number {
  return ABGR[entry & 0xFF];
}

export class UlaPlus {
  /** Whether the board has one. Unfitted, its ports are not decoded. */
  fitted = false;
  /** The last byte written to the register port. */
  register = 0;
  /** The last byte written in the mode group: bit 0 = palette on. */
  mode = 0;
  /** The 64 palette entries as written (G3R3B2). */
  readonly entries = new Uint8Array(ULAPLUS_ENTRIES);
  /** The same entries as ABGR words, kept in step with every write. The ULA
   *  holds this array itself while the palette is on, so a write shows at once. */
  readonly rgba = new Uint32Array(ULAPLUS_ENTRIES).fill(ABGR[0]);

  /** Whether the palette, not the ULA's 16 colours, is drawing the screen. */
  get paletteOn(): boolean { return this.fitted && (this.mode & 1) !== 0; }

  /** Register group 0-3 (bits 6-7 of the register byte). */
  get group(): number { return this.register >> 6; }

  /** OUT to 0xBF3B. */
  selectRegister(value: number): void {
    this.register = value & 0xFF;
  }

  /** Whether writing `value` to the data port now would change the colours on
   *  screen, so the beam must be brought up to date first. */
  changesPicture(value: number): boolean {
    const group = this.group;
    if (group === GROUP_PALETTE) return this.paletteOn && this.entries[this.register & 0x3F] !== (value & 0xFF);
    if (group === GROUP_MODE) return ((this.mode ^ value) & 1) !== 0;
    return false;
  }

  /** OUT to 0xFF3B. A write to a reserved group is ignored. */
  writeData(value: number): void {
    const v = value & 0xFF;
    const group = this.group;
    if (group === GROUP_PALETTE) this.setEntry(this.register & 0x3F, v);
    else if (group === GROUP_MODE) this.mode = v;
  }

  /** IN from 0xFF3B: the selected entry, or the mode byte. The reserved groups
   *  hold nothing, and read 0xFF. */
  readData(): number {
    const group = this.group;
    if (group === GROUP_PALETTE) return this.entries[this.register & 0x3F];
    if (group === GROUP_MODE) return this.mode;
    return 0xFF;
  }

  setEntry(index: number, value: number): void {
    this.entries[index] = value & 0xFF;
    this.rgba[index] = ABGR[value & 0xFF];
  }

  /** Reset: the palette goes off; the entries stay (see the header). */
  reset(): void {
    this.register = 0;
    this.mode = 0;
  }

  /** Power-on: as a reset, with every entry zero. */
  powerOn(): void {
    this.reset();
    for (let i = 0; i < ULAPLUS_ENTRIES; i++) this.setEntry(i, 0);
  }

  /** Take on the state a snapshot recorded. */
  restore(register: number, paletteOn: boolean, entries: Uint8Array): void {
    this.register = register & 0xFF;
    this.mode = paletteOn ? 1 : 0;
    for (let i = 0; i < ULAPLUS_ENTRIES; i++) this.setEntry(i, entries[i] ?? 0);
  }
}
