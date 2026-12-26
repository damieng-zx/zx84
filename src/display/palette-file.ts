/**
 * Reading palettes from .pal files.
 *
 * The .pal name covers several formats. Read here are the two in common use, the
 * text one from Paint Shop Pro (JASC-PAL) and Microsoft's RIFF one, and the
 * bare 256 RGB triplets that Atari and console emulators use, which are also
 * what an .act file is. VICE's .vpl, a line of hex bytes to a colour, is how
 * Commodore palettes are passed round.
 */

/** Far more than any real file; a guard against being handed the wrong one. */
const MAX_BYTES = 64 * 1024;
const MIN_COLORS = 2;
const MAX_COLORS = 256;
const RAW_BYTES = 256 * 3;
/** An .act may add how many colours are in use, and which is see-through. */
const ACT_BYTES = RAW_BYTES + 4;

/** What the file picker offers. */
export const PALETTE_EXTENSIONS = ['.pal', '.act', '.vpl'];

const ascii = (data: Uint8Array, at: number, len: number): string =>
  String.fromCharCode(...data.subarray(at, at + len));

function readJasc(data: Uint8Array): number[] {
  const lines = new TextDecoder().decode(data).split(/\r\n|\r|\n/).map(l => l.trim()).filter(l => l !== '');
  const count = Number(lines[2]);
  const rows = lines.slice(3, 3 + count);
  if (!Number.isInteger(count) || rows.length !== count) throw new Error('the palette is cut short');
  return rows.map((row) => {
    // A fourth number, where there is one, is opacity.
    const [r, g, b] = row.split(/\s+/).map(Number);
    if (![r, g, b].every(v => Number.isInteger(v) && v >= 0 && v <= 255)) throw new Error(`"${row.slice(0, 20)}" is not a colour`);
    return (r << 16) | (g << 8) | b;
  });
}

function readRiff(data: Uint8Array): number[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let at = 12; at + 8 <= data.length;) {
    const size = view.getUint32(at + 4, true);
    if (ascii(data, at, 4) === 'data') {
      const count = at + 12 <= data.length ? view.getUint16(at + 10, true) : 0;
      const first = at + 12;
      if (first + count * 4 > data.length) throw new Error('the palette is cut short');
      return Array.from({ length: count }, (_, i) => view.getUint32(first + i * 4, false) >>> 8);
    }
    at += 8 + size + (size & 1);
  }
  throw new Error('there is no palette in the file');
}

/** Red, green and blue in hex, then a dither value this has no use for. */
const VPL_ROW = /^([0-9a-f]{2})\s+([0-9a-f]{2})\s+([0-9a-f]{2})(\s+[0-9a-f]{1,2})?$/i;

/** Null for anything that is not one: the format has no signature. */
function readVpl(data: Uint8Array): number[] | null {
  const rows = new TextDecoder().decode(data).split(/\r\n|\r|\n/)
    .map(l => l.replace(/#.*/, '').trim()).filter(l => l !== '')
    .map(l => VPL_ROW.exec(l));
  return rows.length > 0 && rows.every(m => m !== null) ? rows.map(m => parseInt(m![1] + m![2] + m![3], 16)) : null;
}

function readRaw(data: Uint8Array): number[] {
  const used = data.length === ACT_BYTES ? (data[RAW_BYTES] << 8) | data[RAW_BYTES + 1] : 256;
  const count = used >= MIN_COLORS && used <= MAX_COLORS ? used : MAX_COLORS;
  return Array.from({ length: count }, (_, i) => (data[i * 3] << 16) | (data[i * 3 + 1] << 8) | data[i * 3 + 2]);
}

/** The colours in a palette file as 0xRRGGBB, or an Error that says what is wrong with it. */
export function decodePaletteFile(data: Uint8Array): number[] {
  let colors: number[] | null = null;
  if (data.length <= MAX_BYTES) {
    if (ascii(data, 0, 8) === 'JASC-PAL') colors = readJasc(data);
    else if (ascii(data, 0, 4) === 'RIFF' && ascii(data, 8, 4) === 'PAL ') colors = readRiff(data);
    else colors = readVpl(data) ?? (data.length === RAW_BYTES || data.length === ACT_BYTES ? readRaw(data) : null);
  }
  if (!colors) throw new Error('not a palette file ZX84 can read');
  if (colors.length < MIN_COLORS || colors.length > MAX_COLORS) {
    throw new Error(`it has ${colors.length} colours, and ${MIN_COLORS} to ${MAX_COLORS} are needed`);
  }
  return colors;
}
