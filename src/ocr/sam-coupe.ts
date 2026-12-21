import type { OcrGridName } from './ocr.ts';

// Read the completed active raster. MGT's narrow font uses the middle
// six bits of each row of the same live RAM glyphs as the 8-dot font.
interface Glyph { char: string; inverted: boolean }
interface Match { col: number; char: string; ink: number; paper: number }

function alphabet(font: Uint8Array, width: number): Map<string, Glyph> {
  const map = new Map<string, Glyph>();
  const mask = (1 << width) - 1;
  for (let code = 33; code <= 126; code++) {
    let normal = '', inverse = '';
    for (let row = 0; row < 8; row++) {
      const bits = (font[(code - 32) * 8 + row] >> (width === 6 ? 1 : 0)) & mask;
      normal += String.fromCharCode(bits);
      inverse += String.fromCharCode(mask ^ bits);
    }
    const char = String.fromCharCode(code);
    map.set(normal, { char, inverted: false });
    map.set(inverse, { char, inverted: true });
  }
  return map;
}

function cssColour(pixel: number): string {
  return 'rgb(' + (pixel & 255) + ',' + (pixel >> 8 & 255) + ',' + (pixel >> 16 & 255) + ')';
}

function escape(c: string): string {
  return c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '&' ? '&amp;' : c;
}

export function samScreen(pixels: Uint8Array, font: Uint8Array, mode: number, overlay = false, linePitch = 9) {
  const raster = new Uint32Array(pixels.buffer, pixels.byteOffset, pixels.byteLength / 4);
  const clean = overlay ? raster.slice() : null;
  const width = mode === 3 ? 6 : 8;
  const scale = mode === 3 ? 1 : 2;
  const pitch = width * scale;
  const cols = Math.floor(512 / pitch);
  // CSIZE changes line spacing independently of the display mode. The
  // ROM doubles each glyph row once the pitch reaches 16 scanlines.
  const height = mode === 1 ? 8 : linePitch >= 8 && linePitch <= 32 ? linePitch : 9;
  const rowScale = height >= 16 ? 2 : 1;
  const bottomOffset = 192 % height;
  const rows = Math.floor(192 / height);
  const grid: OcrGridName = `${cols}x${rows}`;
  const glyphs = alphabet(font, width);
  const origin = 48 * 624 + 56;

  function scan(y: number): Match[] {
    const found: Match[] = [];
    cells: for (let col = 0; col < cols; col++) {
      const start = origin + y * 624 + col * pitch;
      const a = raster[start];
      let b = -1, key = '';
      for (let row = 0; row < 8; row++) {
        let bits = 0;
        const base = start + row * rowScale * 624;
        for (let x = 0; x < pitch; x += scale) {
          const colour = raster[base + x];
          if (scale === 2 && colour !== raster[base + x + 1]) continue cells;
          if (rowScale === 2 && (colour !== raster[base + x + 624] ||
              (scale === 2 && colour !== raster[base + x + 625]))) continue cells;
          if (colour !== a) {
            if (b < 0) b = colour;
            else if (colour !== b) continue cells;
          }
          bits = bits * 2 + Number(colour !== a);
        }
        key += String.fromCharCode(bits);
      }
      if (b < 0) continue;
      const hit = glyphs.get(key);
      if (hit) found.push({ col, char: hit.char, ink: hit.inverted ? a : b, paper: hit.inverted ? b : a });
    }
    // A line drawn through a cell can look exactly like an underscore.
    // Preserve the drawing if the stroke runs into an unmatched neighbour.
    if (found.length === 1 && found[0].char === '_') {
      const { col, ink } = found[0];
      const left = origin + (y + 7 * rowScale) * 624 + col * pitch;
      if ((col > 0 && raster[left - 1] === ink) ||
          (col + 1 < cols && raster[left + pitch] === ink)) return [];
    }
    return found;
  }

  const lines: string[] = [], markup: string[] = [];
  for (let r = 0; r < rows; r++) {
    let y = r * height;
    let hits = scan(y);
    // The main listing grows from the top, the editor from the bottom.
    if (bottomOffset) {
      const lower = scan(y + bottomOffset);
      if (lower.length > hits.length) { hits = lower; y += bottomOffset; }
    }
    const text = Array<string>(cols).fill(' ');
    const html = overlay ? [...text] : [];
    for (const { col, char, ink, paper } of hits) {
      text[col] = char;
      if (!clean) continue;
      const start = origin + y * 624 + col * pitch;
      for (let i = start; i < start + 8 * rowScale * 624; i += 624) clean.fill(paper, i, i + pitch);
      html[col] = '<span style="color:' + cssColour(ink) + '">' + escape(char) + '</span>';
    }
    lines.push(text.join('').trimEnd());
    if (overlay) markup.push(html.join(''));
  }
  return { text: lines.join('\n').trimEnd(), html: markup.join('\n'), grid,
    clean: clean ? new Uint8Array(clean.buffer) : null };
}
