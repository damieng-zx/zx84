/**
 * BBC hardware tests: SAA5050 teletext generation, the sheila IO decode, the
 * IC32 addressable latch, the keyboard links and the video ULA registers.
 *
 * Expectations for the SAA5050 come from the teletext control-code rules (ETS
 * 300 706 section 12.2, table 26) and the mosaic cell geometry, not from the
 * implementation.
 */

import { describe, it, expect } from 'vitest';
import { Saa5050, createSaa5050Cells } from '@/cores/saa5050.ts';
import { SAA5050_FONT, SAA5050_GLYPH_ROWS } from '@/cores/saa5050-font.ts';
import { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import { writeIc32 } from '@/machines/bbc/bbc-io.ts';
import {
  BBC_ACTIVE_WIDTH, BBC_BORDER_LEFT, BBC_BORDER_TOP, BBC_SCREEN_WIDTH,
} from '@/machines/bbc/constants.ts';
import type { IScreenRenderer } from '@/display/renderer.ts';
import type { SettingsView } from '@/machines/machine.ts';

function makeBbc(): BbcMachine {
  return new BbcMachine('bbc-b', null);
}

function saaRow(...bytes: number[]) {
  const saa = new Saa5050();
  const cells = createSaa5050Cells(bytes.length);
  saa.renderRow(Uint8Array.from(bytes), bytes.length, cells);
  return cells;
}

/** Decode consecutive rows of one field; returns copies of each row's cells. */
function saaRows(...rows: number[][]) {
  const saa = new Saa5050();
  return rows.map((bytes) => {
    const cells = createSaa5050Cells(bytes.length);
    saa.renderRow(Uint8Array.from(bytes), bytes.length, cells);
    return cells;
  });
}

const blank = (cell: { pixels: Uint16Array }): boolean => cell.pixels.every(p => p === 0);
const lines = (cell: { pixels: Uint16Array }): number[] => Array.from(cell.pixels);

/** The 20 lines of a mosaic from its three block rows (3, 4 and 3 dot lines). */
const mosaicLines = (top: number, middle: number, bottom: number): number[] => [
  ...Array(6).fill(top), ...Array(8).fill(middle), ...Array(6).fill(bottom),
];

describe('saa5050 — alpha', () => {
  it('doubles the 5x9 glyph to a 12x20 cell', () => {
    const cells = saaRow(0x41); // 'A'
    expect(cells[0].pixels.length).toBe(20);
    // Every row is a 12-bit pattern; the unrounded doubling of the glyph is a
    // subset of the (diagonally rounded) output.
    const base = (0x41 - 0x20) * SAA5050_GLYPH_ROWS;
    for (let ra = 0; ra < 20; ra++) {
      // The nine glyph rows sit under a blank first line of the ten-line cell.
      const row = (ra >> 1) - 1;
      const src = row >= 0 && row < SAA5050_GLYPH_ROWS ? SAA5050_FONT[base + row] & 0x1F : 0;
      let doubled = 0;
      for (let i = 0; i < 5; i++) if (src & (1 << i)) doubled |= 3 << (2 * i);
      expect(cells[0].pixels[ra] & doubled).toBe(doubled);
      expect(cells[0].pixels[ra]).toBeLessThanOrEqual(0xFFF);
    }
    // 'E' starts with a full bar: nothing on the blank line, then the bar.
    expect(lines(saaRow(0x45)[0]).slice(0, 4)).toEqual([0, 0, 0x3FF, 0x3FF]);
    // Default teletext colours are white on black.
    expect(cells[0].fg).toBe(7);
    expect(cells[0].bg).toBe(0);
  });

  it('character rounding fills the half-dot between diagonal neighbours', () => {
    // A dot at column 0 on one row and column 1 on the next: the corner
    // between them (bit 2) is filled.
    expect(Saa5050.characterRounding(0b0000000011, 0b0000001100)).toBe(0b0000000111);
    // Identical rows are unchanged.
    expect(Saa5050.characterRounding(0b0000000011, 0b0000000011)).toBe(0b0000000011);
  });

  it('a colour control code changes the colour of following cells', () => {
    const cells = saaRow(0x01, 0x41); // alpha red, then 'A'
    expect(cells[1].fg).toBe(1);
    expect(cells[0].pixels.every(p => p === 0)).toBe(true); // control cell blank
  });

  it('0x1D sets the background to the current foreground', () => {
    const cells = saaRow(0x02, 0x1D, 0x41); // alpha green, new background
    expect(cells[2].fg).toBe(2);
    expect(cells[2].bg).toBe(2);
  });

  it('draws the English character set, not ASCII', () => {
    // MOS prints '#' as 0x5F and '£' as 0x23 because that is where the SAA5050
    // keeps them. Dot rows, bit 0 = left.
    const glyph = (code: number): number[] => {
      const base = (code - 0x20) * SAA5050_GLYPH_ROWS;
      return Array.from(SAA5050_FONT.subarray(base, base + SAA5050_GLYPH_ROWS));
    };
    expect(glyph(0x5F)).toEqual([0x0A, 0x0A, 0x1F, 0x0A, 0x1F, 0x0A, 0x0A, 0, 0]);   // #
    expect(glyph(0x5B)).toEqual([0, 0x04, 0x02, 0x1F, 0x02, 0x04, 0, 0, 0]);         // left arrow
    expect(glyph(0x60)).toEqual([0, 0, 0, 0x1F, 0, 0, 0, 0, 0]);                     // long dash
    expect(glyph(0x7C)).toEqual([0x0A, 0x0A, 0x0A, 0x0A, 0x0A, 0x0A, 0x0A, 0, 0]);   // double bar
    expect(glyph(0x7F)).toEqual([0x1F, 0x1F, 0x1F, 0x1F, 0x1F, 0x1F, 0x1F, 0, 0]);   // filled box
  });

  it('starts every row afresh as white alpha on black', () => {
    // Row 0 leaves yellow separated mosaics on a red background, held.
    const [, row1] = saaRows([0x11, 0x1D, 0x13, 0x1A, 0x1E], [0x45, 0x20, 0x20, 0x20, 0x20]);
    expect(row1[0].fg).toBe(7);
    expect(row1[0].bg).toBe(0);
    expect(lines(row1[0])).toEqual(lines(saaRow(0x45)[0]));
  });

  it('conceal does not reach the next row', () => {
    const [row0, row1] = saaRows([0x18, 0x45], [0x45, 0x20]);
    expect(blank(row0[1])).toBe(true);
    expect(blank(row1[0])).toBe(false);
  });

  it('0x00 and 0x10 do nothing: the chip has no black foreground', () => {
    const alpha = saaRow(0x03, 0x00, 0x45);
    expect(alpha[2].fg).toBe(3);
    expect(blank(alpha[2])).toBe(false);
    expect(lines(saaRow(0x10, 0x35)[1])).toEqual(lines(saaRow(0x35)[0]));   // still '5'
  });

  it('double height stretches the top half here and the bottom half below', () => {
    const plain = lines(saaRow(0x45)[0]);
    const stretched = plain.flatMap(p => [p, p]);
    const line = [0x0D, 0x45];
    const [upper, lower, next] = saaRows(line, line, line);
    expect(lines(upper[1])).toEqual(stretched.slice(0, 20));
    expect(lines(lower[1])).toEqual(stretched.slice(20));
    expect(lines(next[1])).toEqual(stretched.slice(0, 20));      // a new pair
  });

  it('the lower row has its own codes: its colour and characters', () => {
    // Cyan above, green below, as BBC programs do for a two-colour heading.
    const [upper, lower] = saaRows([0x0D, 0x06, 0x45], [0x0D, 0x02, 0x46]);
    expect(upper[2].fg).toBe(6);
    expect(lower[2].fg).toBe(2);
    const f = lines(saaRow(0x46)[0]);
    expect(lines(lower[2])).toEqual(f.slice(10).flatMap(p => [p, p]));
  });

  it('normal-height characters on the lower row show only background', () => {
    const [, lower, next] = saaRows(
      [0x0D, 0x45, 0x20, 0x20], [0x04, 0x1D, 0x45, 0x45], [0x45, 0x20, 0x20, 0x20]);
    expect(lower.every(blank)).toBe(true);
    expect(lower[2].bg).toBe(4);
    expect(lines(next[0])).toEqual(lines(saaRow(0x45)[0]));       // single height again
  });

  it('0x0C returns to normal height in the same row', () => {
    const cells = saaRow(0x0D, 0x45, 0x0C, 0x45);
    expect(lines(cells[3])).toEqual(lines(saaRow(0x45)[0]));
    expect(lines(cells[1])).not.toEqual(lines(cells[3]));
  });

  it('0x18 conceals until the next colour code', () => {
    const cells = saaRow(0x07, 0x18, 0x41, 0x01, 0x41);
    expect(cells[2].pixels.every(p => p === 0)).toBe(true);   // 'A' hidden
    expect(cells[4].pixels.some(p => p !== 0)).toBe(true);    // red 'A' shown
    expect(cells[4].fg).toBe(1);
  });
});

describe('saa5050 — mosaics', () => {
  it('takes the six blocks from bits 0-4 and 6', () => {
    const block = (code: number): number[] => lines(saaRow(0x13, code)[1]);
    expect(saaRow(0x13, 0x7F)[1].fg).toBe(3);
    // Bit 5 marks the code as a mosaic; on its own (a space) it lights nothing.
    expect(block(0x20)).toEqual(mosaicLines(0, 0, 0));
    expect(block(0x21)).toEqual(mosaicLines(0x03F, 0, 0));       // top left
    expect(block(0x22)).toEqual(mosaicLines(0xFC0, 0, 0));       // top right
    expect(block(0x24)).toEqual(mosaicLines(0, 0x03F, 0));       // middle left
    expect(block(0x28)).toEqual(mosaicLines(0, 0xFC0, 0));       // middle right
    expect(block(0x30)).toEqual(mosaicLines(0, 0, 0x03F));       // bottom left
    expect(block(0x60)).toEqual(mosaicLines(0, 0, 0xFC0));       // bottom right
    expect(block(0x7F)).toEqual(mosaicLines(0xFFF, 0xFFF, 0xFFF));
  });

  it('still draws the capitals 0x40-0x5F in graphics mode', () => {
    expect(lines(saaRow(0x13, 0x45)[1])).toEqual(lines(saaRow(0x45)[0]));
  });

  it('a separated mosaic loses the left dot and bottom line of each block', () => {
    const cells = saaRow(0x13, 0x1A, 0x7F);
    const lit = 0xF3C;                                           // dots 1, 2, 4 and 5
    expect(lines(cells[2])).toEqual([
      lit, lit, lit, lit, 0, 0,
      lit, lit, lit, lit, lit, lit, 0, 0,
      lit, lit, lit, lit, 0, 0,
    ]);
  });

  it('0x19 and 0x1A choose the style without selecting graphics', () => {
    expect(lines(saaRow(0x1A, 0x35)[1])).toEqual(lines(saaRow(0x35)[0]));
    expect(lines(saaRow(0x1A, 0x12, 0x7F)[2])).toEqual(lines(saaRow(0x13, 0x1A, 0x7F)[2]));
  });

  it('hold mosaics follows the worked example of ETS 300 706 annex G.3.3', () => {
    const cells = saaRow(0x17, 0x66, 0x1E, 0x39, 0x1A, 0x1F, 0x66);
    const contiguous66 = lines(saaRow(0x17, 0x66)[1]);
    const contiguous39 = lines(saaRow(0x17, 0x39)[1]);
    const separated66 = lines(saaRow(0x17, 0x1A, 0x66)[2]);
    expect(blank(cells[0])).toBe(true);
    expect(lines(cells[1])).toEqual(contiguous66);
    expect(lines(cells[2])).toEqual(contiguous66);               // hold acts at once
    expect(lines(cells[3])).toEqual(contiguous39);
    expect(lines(cells[4])).toEqual(contiguous39);               // keeps its first form
    expect(lines(cells[5])).toEqual(contiguous39);               // release acts after
    expect(lines(cells[6])).toEqual(separated66);
  });

  it('a held colour change shows the mosaic in the old colour', () => {
    const cells = saaRow(0x11, 0x1E, 0x7F, 0x12, 0x7F);
    expect(cells[3].fg).toBe(1);
    expect(lines(cells[3])).toEqual(mosaicLines(0xFFF, 0xFFF, 0xFFF));
    expect(cells[4].fg).toBe(2);
  });

  it('a space in held graphics is a space, and alpha drops the held mosaic', () => {
    const cells = saaRow(0x11, 0x1E, 0x7F, 0x20, 0x7F, 0x01, 0x11, 0x12);
    expect(blank(cells[3])).toBe(true);
    expect(blank(cells[5])).toBe(false);                         // still graphics here
    expect(blank(cells[6])).toBe(true);                          // alpha
    expect(blank(cells[7])).toBe(true);                          // graphics, nothing held
  });
});

describe('bbc — sheila IO decode', () => {
  it('routes CRTC register select/data writes', () => {
    const m = makeBbc();
    try {
      m.memory.writeByte(0xFE00, 12);
      m.memory.writeByte(0xFE01, 0x30);
      expect(m.crtc.regs[12]).toBe(0x30);
      expect(m.crtc.displayStart).toBe(0x3000);
    } finally {
      m.destroy();
    }
  });

  it('latches the sideways ROM selection', () => {
    const m = makeBbc();
    try {
      m.memory.writeByte(0xFE30, 0x0E);
      expect(m.memory.romsel).toBe(0x0E);
      m.memory.writeByte(0xFE30, 0x8F); // low nibble selects ROM 15
      expect(m.memory.romsel).toBe(0x0F);
    } finally {
      m.destroy();
    }
  });

  it('stores the video ULA control and maps palette writes (physical EOR 7)', () => {
    const m = makeBbc();
    try {
      m.memory.writeByte(0xFE20, 0x9C);   // mode 0: 2 colours
      expect(m.videoUlaControl).toBe(0x9C);
      m.memory.writeByte(0xFE21, 0x07);   // bit 7 clear -> logical 0, physical 7 EOR 7 = 0
      m.memory.writeByte(0xFE21, 0x85);   // bit 7 set   -> logical 1, physical 5 EOR 7 = 2
      expect(m.palette[0]).toBe(0);
      expect(m.palette[1]).toBe(2);
    } finally {
      m.destroy();
    }
  });

  it('reads the System VIA IER at 0xFE4E', () => {
    const m = makeBbc();
    try {
      m.sysVia.ier = 0x40;
      expect(m.memory.readByte(0xFE4E) & 0x7F).toBe(0x40);
      expect(m.memory.readByte(0xFE4E) & 0x80).toBe(0x80);
    } finally {
      m.destroy();
    }
  });
});

describe('bbc — IC32 addressable latch', () => {
  it('decodes sound / keyboard-scan / C0-C1 / locks from port B writes', () => {
    const m = makeBbc();
    try {
      writeIc32(m, 0x0C, 0x0F); // latch 4 = 1 -> C0
      writeIc32(m, 0x0D, 0x0F); // latch 5 = 1 -> C1
      writeIc32(m, 0x0B, 0x0F); // latch 3 = 1 -> keyboard scan on
      writeIc32(m, 0x00, 0x0F); // latch 0 = 0 -> sound enabled
      expect(m.ic32.c0).toBe(1);
      expect(m.ic32.c1).toBe(1);
      expect(m.ic32.keyboardScan).toBe(true);
      expect(m.ic32.soundEnabled).toBe(true);
      writeIc32(m, 0x08, 0x0F); // latch 0 = 1 -> sound disabled
      expect(m.ic32.soundEnabled).toBe(false);
    } finally {
      m.destroy();
    }
  });
});

describe('bbc — keyboard', () => {
  it('reports no key pressed as bit 7 low', () => {
    const m = makeBbc();
    try {
      // Column 1, row 0 (CTRL) — not a fitted link, so it reads up (0).
      m.sysVia.ora = 0x01;
      m.sysVia.ddra = 0x7F;
      expect(m.memory.readByte(0xFE4F) & 0x80).toBe(0);
    } finally {
      m.destroy();
    }
  });

  it('maps a host key to its matrix cell', () => {
    const m = makeBbc();
    try {
      m.services.input.keyDown({ code: 'KeyA', key: 'a', shift: false, ctrl: false, alt: false });
      expect(m.keyboard.isDown(1, 4)).toBe(true); // 'A' = column 1, row 4
      m.services.input.keyUp({ code: 'KeyA', key: 'a', shift: false, ctrl: false, alt: false });
      expect(m.keyboard.isDown(1, 4)).toBe(false);
    } finally {
      m.destroy();
    }
  });

  it('routes symbols by the produced character (BBC layout)', () => {
    const m = makeBbc();
    try {
      // Host Shift+8 yields '*' but the BBC's '*' is Shift on its ':' key.
      m.services.input.keyDown({ code: 'Digit8', key: '*', shift: true, ctrl: false, alt: false });
      expect(m.keyboard.isDown(8, 4)).toBe(true);   // the BBC '*'/':' key
      expect(m.keyboard.isDown(0, 0)).toBe(true);   // SHIFT asserted
      expect(m.keyboard.isDown(5, 1)).toBe(false);  // not the '8' key
      m.services.input.keyUp({ code: 'Digit8', key: '*', shift: true, ctrl: false, alt: false });

      // Host '8' still lands on the BBC '8' key, unshifted.
      m.services.input.keyDown({ code: 'Digit8', key: '8', shift: false, ctrl: false, alt: false });
      expect(m.keyboard.isDown(5, 1)).toBe(true);
      expect(m.keyboard.isDown(0, 0)).toBe(false);
    } finally {
      m.destroy();
    }
  });

  it('exposes the fitted option links on row 0', () => {
    const m = makeBbc();
    try {
      // A stock Model B has no links fitted (*FX255 reads &FF: Mode 7, and
      // SHIFT+BREAK boots), so row 0 columns 2-9 read open.
      for (let col = 2; col <= 9; col++) expect(m.keyboard.isDown(col, 0)).toBe(false);
      // Link bit 0 is column 2, bit 7 column 9.
      m.keyboard.links = 0x81;
      expect(m.keyboard.isDown(2, 0)).toBe(true);
      expect(m.keyboard.isDown(3, 0)).toBe(false);
      expect(m.keyboard.isDown(9, 0)).toBe(true);
    } finally {
      m.destroy();
    }
  });

  it('sets cells directly for the on-screen keyboard', () => {
    const m = makeBbc();
    try {
      m.keyboard.setCell(1, 4, true);
      expect(m.keyboard.isPressed(1, 4)).toBe(true);
      expect(m.keyboard.isDown(1, 4)).toBe(true);
      expect(m.keyboard.anyInColumn(1)).toBe(true);
      m.keyboard.setCell(1, 4, false);
      expect(m.keyboard.isPressed(1, 4)).toBe(false);
    } finally {
      m.destroy();
    }
  });

  it('asserts CA2 for a column holding any pressed key', () => {
    const m = makeBbc();
    try {
      // 'A' lives at column 1, row 4: the exact cell is not the row-0 one, but
      // the column still asserts CA2 (this gates the MOS's column scan).
      m.services.input.keyDown({ code: 'KeyA', key: 'a', shift: false, ctrl: false, alt: false });
      expect(m.keyboard.isDown(1, 0)).toBe(false);
      expect(m.keyboard.anyInColumn(1)).toBe(true);
      expect(m.keyboard.anyInColumn(0)).toBe(false);
    } finally {
      m.destroy();
    }
  });
});

describe('bbc — sound', () => {
  it('latches the port A byte into the SN76489 when IC32 latch 0 strobes /WE', () => {
    const m = makeBbc();
    try {
      const written: number[] = [];
      const write = m.psg.write.bind(m.psg);
      m.psg.write = (v: number) => { written.push(v); write(v); };
      // The MOS sequence: byte onto the slow bus first, then /WE low, then high.
      m.sysVia.ddra = 0xFF;             // all port A bits outputs (slow bus)
      m.memory.writeByte(0xFE4F, 0x8F);
      expect(written).toEqual([]);      // not yet strobed
      writeIc32(m, 0x00, 0x0F);         // latch 0 = 0 -> /WE low
      writeIc32(m, 0x08, 0x0F);         // latch 0 = 1 -> /WE high
      expect(written).toEqual([0x8F]);
    } finally {
      m.destroy();
    }
  });

  it('does not write the SN76489 while sound is disabled', () => {
    const m = makeBbc();
    try {
      m.sysVia.ddra = 0xFF;
      m.memory.writeByte(0xFE4F, 0x8F);
      expect(m.activity.psgWrites).toBe(0);
    } finally {
      m.destroy();
    }
  });
});

describe('bbc — Mode 7 at one line per scanline', () => {
  /** RGB at picture (x, y) — the helpers above add the border. */
  function rgbAt(m: BbcMachine, x: number, y: number): [number, number, number] {
    const i = ((y + BBC_BORDER_TOP) * BBC_SCREEN_WIDTH + x + BBC_BORDER_LEFT) * 4;
    return [m.pixels[i], m.pixels[i + 1], m.pixels[i + 2]];
  }

  it('blends each half-line pair: both lit = ink, one = 50%, none = paper', () => {
    const m = makeBbc();
    try {
      m.videoUlaControl = 0x02;           // teletext
      m.crtc.regs[1] = 40;
      m.crtc.regs[12] = 0x28;             // MA 0x2800 -> RAM 0x7C00
      m.crtc.regs[13] = 0x00;
      // Draw from the real SAA5050 rows for 'A' (white on black) so the
      // expectation comes from the glyph, not from the renderer under test.
      m.memory.ram[0x7C00] = 0x41;
      const saa = new Saa5050();
      const cells = createSaa5050Cells(1);
      saa.renderRow(Uint8Array.of(0x41), 1, cells);
      const rows = cells[0].pixels;
      m.video.render(m);
      const x0 = 80, y0 = 3;              // the 480×250 box centred in 640×256
      let seenHalf = false;
      for (let y = 0; y < 10; y++) {
        for (let x = 0; x < 12; x++) {
          const lit = ((rows[y * 2] >> x) & 1) + ((rows[y * 2 + 1] >> x) & 1);
          const want = lit === 2 ? 255 : lit === 1 ? 127 : 0;
          if (lit === 1) seenHalf = true;
          expect(rgbAt(m, x0 + x, y0 + y)).toEqual([want, want, want]);
        }
      }
      expect(seenHalf).toBe(true);        // 'A' has rounded (half-lit) pixels
    } finally {
      m.destroy();
    }
  });
});

describe('bbc — layout follows the display scale', () => {
  const view: SettingsView = { get: <T>(_k: string, fallback: T) => fallback };

  /** A display stub that records the calls the machine makes. */
  function makeDisplay(scale: number) {
    const calls = {
      resize: [] as number[][], aspect: [] as number[], oversample: [] as number[],
      viewport: [] as number[][],
    };
    const d = {
      scale,
      resize: (w: number, h: number) => { calls.resize.push([w, h]); },
      setPixelAspectX: (v: number) => { calls.aspect.push(v); },
      setOversample: (n: number) => { calls.oversample.push(n); },
      setViewport: (x: number, y: number, w: number, h: number) => { calls.viewport.push([x, y, w, h]); },
      updateTexture: () => {},
    } as unknown as IScreenRenderer;
    return { d, calls };
  }

  function mode7(m: BbcMachine, ch: number): void {
    m.videoUlaControl = 0x02;
    m.crtc.regs[1] = 40;
    m.crtc.regs[12] = 0x28;
    m.crtc.regs[13] = 0x00;
    m.memory.ram[0x7C00] = ch;
  }

  /** RGB at picture (x, y) for a buffer whose border is `top` lines deep. */
  function rgbAt(m: BbcMachine, x: number, y: number, top: number): [number, number, number] {
    const i = ((y + top) * BBC_SCREEN_WIDTH + x + BBC_BORDER_LEFT) * 4;
    return [m.pixels[i], m.pixels[i + 1], m.pixels[i + 2]];
  }

  it('stays one line per scanline at 1x', () => {
    const m = new BbcMachine('bbc-b', makeDisplay(1).d);
    try {
      m.applySettings(view);
      expect(m.frameHeight).toBe(288);
      expect(m.descriptor.screen.pixelAspectX).toBe(0.5);
      expect(m.pixels.length).toBe(BBC_SCREEN_WIDTH * 288 * 4);
    } finally {
      m.destroy();
    }
  });

  it('switches to the 512-line picture at 2x and back at 1x, telling the shell', () => {
    const { d, calls } = makeDisplay(2);
    const m = new BbcMachine('bbc-b', d);
    let notified = 0;
    m.onScreenChange = () => { notified++; };
    try {
      m.applySettings(view);
      expect(m.frameHeight).toBe(576);                 // 512 + 2 x 32 border
      expect(m.pixels.length).toBe(BBC_SCREEN_WIDTH * 576 * 4);
      expect(calls.resize).toEqual([[BBC_SCREEN_WIDTH, 576]]);
      expect(calls.aspect).toEqual([1]);               // square pixels, 4:3
      // Two lines per scanline: shown at half the scale, so UI 2x is the same
      // size as the 1x layout at 2x (not twice that).
      expect(calls.oversample).toEqual([2]);
      expect(m.descriptor.screen.oversample).toBe(2);
      expect(m.descriptor.screen).toMatchObject({
        height: 576, activeHeight: 512, borderTop: 32, pixelAspectX: 1,
      });
      expect(notified).toBe(1);

      (d as { scale: number }).scale = 1;
      m.applySettings(view);
      expect(m.frameHeight).toBe(288);
      expect(calls.aspect).toEqual([1, 0.5]);
      expect(calls.oversample).toEqual([2, 1]);
      expect(notified).toBe(2);

      // No change, no churn.
      m.applySettings(view);
      expect(calls.resize.length).toBe(2);
      expect(notified).toBe(2);
    } finally {
      m.destroy();
    }
  });

  it('uses the hi-res layout only at even scales, so the halving is pixel-exact', () => {
    for (const [scale, height] of [[1, 288], [2, 576], [3, 288], [4, 576], [5, 288], [6, 576]]) {
      const m = new BbcMachine('bbc-b', makeDisplay(scale).d);
      try {
        m.applySettings(view);
        expect(m.frameHeight, `scale ${scale}`).toBe(height);
      } finally {
        m.destroy();
      }
    }
  });

  it('crops the border to the layout at 2x (None shows the 640x512 picture)', () => {
    const { d, calls } = makeDisplay(2);
    const m = new BbcMachine('bbc-b', d);
    try {
      m.applySettings(view);
      m.setBorderSize(0);
      expect(calls.viewport.at(-1)).toEqual([BBC_BORDER_LEFT, 32, 640, 512]);
    } finally {
      m.destroy();
    }
  });

  it('draws all 20 rounded teletext lines unblended at 2x', () => {
    const m = new BbcMachine('bbc-b', makeDisplay(2).d);
    try {
      m.applySettings(view);
      mode7(m, 0x41);                                  // 'A', white on black
      const rows = saaRow(0x41)[0].pixels;             // the chip's own 12x20 cell
      m.video.render(m);
      const x0 = 80, y0 = 6;                           // 480x500 box centred in 640x512
      let seenHalfDot = false;
      for (let y = 0; y < 20; y++) {
        for (let x = 0; x < 12; x++) {
          const want = (rows[y] >> x) & 1 ? 255 : 0;
          expect(rgbAt(m, x0 + x, y0 + y, 32)).toEqual([want, want, want]);
          if (want && !((rows[y ^ 1] >> x) & 1)) seenHalfDot = true;
        }
      }
      // 'A' has character-rounding dots that are lit in only one of a line pair;
      // at 2x they are full ink, not the 50% grey the 1x blend gives them.
      expect(seenHalfDot).toBe(true);
    } finally {
      m.destroy();
    }
  });

  it('moves the text grid with the layout so the overlay stays aligned', () => {
    const { d } = makeDisplay(2);
    const m = new BbcMachine('bbc-b', d);
    try {
      mode7(m, 0x41);
      m.applySettings(view);
      // 25 rows x 20 lines = 500, centred in the 512-line picture: 6 lines down.
      expect(m.textLayout()).toMatchObject({
        x: BBC_BORDER_LEFT + 80, y: 32 + 6, cellW: 12, cellH: 20, glyphH: 20,
      });
      (d as { scale: number }).scale = 1;
      m.applySettings(view);
      expect(m.textLayout()).toMatchObject({
        x: BBC_BORDER_LEFT + 80, y: BBC_BORDER_TOP + 3, cellW: 12, cellH: 10, glyphH: 10,
      });
    } finally {
      m.destroy();
    }
  });

  it('draws each bitmap scanline twice at 2x', () => {
    const m = new BbcMachine('bbc-b', makeDisplay(2).d);
    try {
      m.applySettings(view);
      m.videoUlaControl = 0x89;                        // Mode 4: 40 columns, 1bpp, low clock
      m.crtc.regs[1] = 40;
      m.crtc.regs[6] = 32;
      m.crtc.regs[9] = 7;
      m.crtc.regs[12] = 0x0B;                          // MA 0x0B00 -> RAM 0x5800
      m.crtc.regs[13] = 0x00;
      m.palette[0] = 0;
      m.palette[1] = 7;
      m.memory.ram[0x5800] = 0xFF;                     // scanline 0 of the first cell
      m.video.render(m);
      const lit = (y: number) => rgbAt(m, 0, y, 32)[0];
      expect(lit(0)).toBe(255);
      expect(lit(1)).toBe(255);                        // the copy
      expect(lit(2)).toBe(0);                          // scanline 1 is a different byte
    } finally {
      m.destroy();
    }
  });
});

describe('bbc — bitmap modes', () => {
  /** Point the CRTC at a Mode 4 screen at RAM 0x5800 and set a 2-colour palette. */
  function setupMode4(m: BbcMachine): void {
    m.videoUlaControl = 0x89;   // 40 cols, low clock -> mode 4 (2 colours)
    m.crtc.regs[1] = 40;        // MA units per line
    m.crtc.regs[6] = 32;        // character rows
    m.crtc.regs[9] = 7;         // 8 scanlines per character row
    m.crtc.regs[12] = 0x0B;     // display start 0xB00 -> 0x5800
    m.crtc.regs[13] = 0x00;
    m.palette[0] = 0;
    m.palette[1] = 7;
  }

  // 32 rows x 8 scanlines exactly fill the 256-line picture, one buffer line
  // per scanline. Coordinates below are within the picture; the helpers add
  // the border.
  const firstY = 0;

  function rowOn(m: BbcMachine, y: number, x0: number, x1: number): number {
    let n = 0;
    for (let x = x0; x < x1; x++) {
      const i = ((y + BBC_BORDER_TOP) * BBC_SCREEN_WIDTH + x + BBC_BORDER_LEFT) * 4;
      if (m.pixels[i] | m.pixels[i + 1] | m.pixels[i + 2]) n++;
    }
    return n;
  }

  it('renders each scanline from its cell-major byte', () => {
    const m = makeBbc();
    try {
      setupMode4(m);
      m.memory.ram[0x5800] = 0xFF;   // cell 0, scanline 0: all 8 pixels lit
      m.video.render(m);
      // A 320-wide mode is doubled to 640, so the 8-pixel cell covers x 0-15.
      expect(rowOn(m, firstY, 0, 16)).toBe(16);
      // Scanline 1 lives in the NEXT byte, not the next 40-pixel run.
      expect(rowOn(m, firstY + 1, 0, 16)).toBe(0);
    } finally {
      m.destroy();
    }
  });

  it('blanks the two gap scanlines of a 10-line text-mode row (modes 3/6)', () => {
    const m = makeBbc();
    try {
      setupMode4(m);
      m.crtc.regs[6] = 25;        // 25 rows ...
      m.crtc.regs[9] = 9;         // ... of 10 scanlines (8 lit + 2 blank)
      // Fill the whole first row so every scanline 0-7 is lit.
      for (let i = 0; i < 40 * 8; i++) m.memory.ram[0x5800 + i] = 0xFF;
      m.video.render(m);
      // 25 rows x 10 = 250 scanlines, centred in 256: 3 lines of margin on top.
      const top = (256 - 250) / 2;
      expect(rowOn(m, top - 1, 0, 16)).toBe(0);
      expect(rowOn(m, top, 0, 16)).toBe(16);
      expect(rowOn(m, top + 7, 0, 16)).toBe(16);    // scanline 7
      expect(rowOn(m, top + 8, 0, 16)).toBe(0);     // scanline 8: gap
      expect(rowOn(m, top + 9, 0, 16)).toBe(0);     // scanline 9: gap
    } finally {
      m.destroy();
    }
  });

  it('steps the row address by R1, not by a linear scanline width', () => {
    const m = makeBbc();
    try {
      setupMode4(m);
      m.memory.ram[0x5808] = 0xFF;   // second cell's scanline 0
      m.video.render(m);
      expect(rowOn(m, firstY, 0, 16)).toBe(0);
      expect(rowOn(m, firstY, 16, 32)).toBe(16);
    } finally {
      m.destroy();
    }
  });

  it('decodes the 2-colour ULA palette field', () => {
    const m = makeBbc();
    try {
      m.memory.writeByte(0xFE20, 0x89);   // mode 4: 2 colours
      m.memory.writeByte(0xFE21, 0x07);   // bit 7 = 0 -> logical 0, physical 0
      m.memory.writeByte(0xFE21, 0x80);   // bit 7 = 1 -> logical 1, physical 7
      expect(m.palette[0]).toBe(0);
      expect(m.palette[1]).toBe(7);
    } finally {
      m.destroy();
    }
  });

  it('aliases the whole 0xFE20-0xFE2F window to the two ULA registers', () => {
    const m = makeBbc();
    try {
      // Only A0 selects control (even) vs palette (odd); the rest of the nibble
      // is not decoded — Acorn DFS probes 0xFE28/0xFE29 with a write/read-back.
      m.memory.writeByte(0xFE2E, 0x4b);   // even -> control register
      m.memory.writeByte(0xFE2F, 0x07);   // odd  -> palette register
      expect(m.memory.readByte(0xFE20)).toBe(0x4b);
      expect(m.memory.readByte(0xFE29)).toBe(0x07);
      expect(m.memory.readByte(0xFE21)).toBe(0x07);
    } finally {
      m.destroy();
    }
  });

  /** Physical colour index at framebuffer (x, y), recovered from the RGBA. */
  function physAt(m: BbcMachine, x: number, y: number): number {
    const i = ((y + BBC_BORDER_TOP) * BBC_SCREEN_WIDTH + x + BBC_BORDER_LEFT) * 4;
    const pal = [
      [0, 0, 0], [255, 0, 0], [0, 255, 0], [255, 255, 0],
      [0, 0, 255], [255, 0, 255], [0, 255, 255], [255, 255, 255],
    ];
    for (let k = 0; k < 8; k++) {
      if (m.pixels[i] === pal[k][0] && m.pixels[i + 1] === pal[k][1] && m.pixels[i + 2] === pal[k][2]) return k;
    }
    return -1;
  }

  it('unpacks 2bpp pixels by interleaving the bits across the byte', () => {
    const m = makeBbc();
    try {
      // Mode 1: high clock, 40 columns -> 2bpp, 320px (scale 2).
      m.videoUlaControl = 0x18;
      m.crtc.regs[1] = 40;
      m.crtc.regs[6] = 32;
      m.crtc.regs[9] = 7;
      m.crtc.regs[12] = 0x0B;     // display start 0xB00 -> 0x5800
      m.crtc.regs[13] = 0x00;
      for (let i = 0; i < 4; i++) m.palette[i] = i;
      // Byte 0b01100101: pixel bits are B7+B3, B6+B2, B5+B1, B4+B0.
      m.memory.ram[0x5800] = 0b01100101;
      m.video.render(m);
      const y = firstY;
      // Expected physical colours 0,3,2,1 — each pixel doubled to scale 2.
      expect([physAt(m, 0, y), physAt(m, 1, y), physAt(m, 2, y), physAt(m, 3, y)])
        .toEqual([0, 0, 3, 3]);
      expect([physAt(m, 4, y), physAt(m, 5, y), physAt(m, 6, y), physAt(m, 7, y)])
        .toEqual([2, 2, 1, 1]);
    } finally {
      m.destroy();
    }
  });

  it('unpacks 4bpp pixels by interleaving the bits across the byte', () => {
    const m = makeBbc();
    try {
      // Mode 2: high clock, 20 columns -> 4bpp, 160px (scale 4).
      m.videoUlaControl = 0x14;
      m.crtc.regs[1] = 40;
      m.crtc.regs[6] = 32;
      m.crtc.regs[9] = 7;
      m.crtc.regs[12] = 0x0B;
      m.crtc.regs[13] = 0x00;
      for (let i = 0; i < 16; i++) m.palette[i] = i % 8;
      m.palette[10] = 6;   // distinguish the two decodes: 6 (cyan) vs 1 (red)
      m.palette[1] = 3;    //                                    3 (yellow)
      // Byte 0b10001001: pixel 0 = B7 B5 B3 B1 = 1010 = 10; pixel 1 = B6 B4 B2 B0 = 0001 = 1.
      m.memory.ram[0x5800] = 0b10001001;
      m.video.render(m);
      const y = firstY;
      expect(physAt(m, 0, y)).toBe(6);   // logical 10 -> palette 6
      expect(physAt(m, 3, y)).toBe(6);
      expect(physAt(m, 4, y)).toBe(3);   // logical 1 -> palette 3
      expect(physAt(m, 7, y)).toBe(3);
    } finally {
      m.destroy();
    }
  });
});

function nonBlackPixels(m: BbcMachine): number {
  const px = m.pixels;
  let n = 0;
  for (let i = 0; i < px.length; i += 4) if (px[i] | px[i + 1] | px[i + 2]) n++;
  return n;
}

/** Point the CRTC at a Mode 7 screen at RAM 0x7C00 and blank it to spaces. */
function setupMode7(m: BbcMachine): void {
  m.videoUlaControl = 0x4B;   // teletext
  m.crtc.regs[1] = 40;        // R1 = 40 columns
  m.crtc.regs[12] = 0x28;     // display start 0x2800 -> 0x7C00
  m.crtc.regs[13] = 0x00;
  m.memory.ram.fill(0x20, 0x7C00, 0x7C00 + 1000);
}

describe('bbc — Mode 7 rendering', () => {
  it('draws teletext text into the framebuffer', () => {
    const m = makeBbc();
    try {
      setupMode7(m);
      m.memory.ram[0x7C00] = 0x41; // 'A'
      m.video.render(m);
      expect(nonBlackPixels(m)).toBeGreaterThan(0);
    } finally {
      m.destroy();
    }
  });

  it('steps rows by R1 (40), not R0+1', () => {
    const m = makeBbc();
    try {
      setupMode7(m);
      // Only row 1's first cell holds a glyph. With the correct stride, row 1
      // reads 0x7C28; a 64-byte stride would read 0x7C40 and draw nothing.
      m.memory.ram[0x7C28] = 0x41;
      m.video.render(m);
      expect(nonBlackPixels(m)).toBeGreaterThan(0);
    } finally {
      m.destroy();
    }
  });

  it('starts each field on an upper row', () => {
    const m = makeBbc();
    try {
      setupMode7(m);
      // First field: the last row (24) is double height, so a row after it would
      // be the lower half of a pair. The next field's row 0 must not be.
      m.memory.ram[0x7C00 + 24 * 40] = 0x0D;
      m.memory.ram[0x7C00] = 0x41;
      m.video.render(m);
      m.memory.ram[0x7C00 + 24 * 40] = 0x20;
      m.video.render(m);
      expect(nonBlackPixels(m)).toBeGreaterThan(0);
    } finally {
      m.destroy();
    }
  });

  it('draws a double-height line across the row beneath it', () => {
    const m = makeBbc();
    try {
      setupMode7(m);
      // The line is printed on both rows, as BBC programs must: the SAA5050
      // only ever sees the row's own bytes.
      for (const row of [0x7C00, 0x7C28]) m.memory.ram.set([0x07, 0x0D, 0x41], row);
      m.video.render(m);
      const bandInk = (rowTop: number): number => {
        let n = 0;
        for (let y = rowTop; y < rowTop + 10; y++) {
          for (let x = 0; x < BBC_ACTIVE_WIDTH; x++) {
            const i = ((y + BBC_BORDER_TOP) * BBC_SCREEN_WIDTH + x + BBC_BORDER_LEFT) * 4;
            if (m.pixels[i] || m.pixels[i + 1] || m.pixels[i + 2]) n++;
          }
        }
        return n;
      };
      // The 25 rows of 10 lines are centred in the 256-line active area.
      const y0 = 3;
      expect(bandInk(y0)).toBeGreaterThan(0);
      expect(bandInk(y0 + 10)).toBeGreaterThan(0);
    } finally {
      m.destroy();
    }
  });
});
