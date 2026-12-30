/**
 * V9938 command speed, page flipping, mode changes under a command, and the
 * expansion bank.
 *
 * Command costs are the least times measured on an NMS 8250 with a logic analyser
 * (openmsx.org/vdp-vram-timing), in clocks of a 1368-clock line:
 *   HMMV 48 a byte + 56 a row; YMMM 64; HMMM 88 + 64; LMMV 96 a dot + 64;
 *   LMMM 120 + 64; LINE 112 a dot + 32 each step the short way.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { V9938, V9938_WIDTH } from '@/cores/v9938.ts';
import { V9938Raster } from '@/cores/v9938-raster.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

function setReg(v: V9938, r: number, val: number): void {
  v.writeControl(val);
  v.writeControl(0x80 | r);
}

interface Cmd { sx?: number; sy?: number; dx?: number; dy?: number; nx?: number; ny?: number; clr?: number; arg?: number; cmd: number }

function run(v: V9938, c: Cmd): void {
  const pair = (r: number, n = 0) => { setReg(v, r, n & 0xFF); setReg(v, r + 1, n >> 8); };
  pair(32, c.sx); pair(34, c.sy); pair(36, c.dx); pair(38, c.dy); pair(40, c.nx); pair(42, c.ny);
  setReg(v, 44, c.clr ?? 0); setReg(v, 45, c.arg ?? 0); setReg(v, 46, c.cmd);
}

function busy(v: V9938): boolean {
  setReg(v, 15, 2);
  return (v.readStatus() & 1) !== 0;
}

function screen5(expansion = true): V9938 {
  const v = new V9938(expansion);
  v.reset();
  setReg(v, 0, 0x06); setReg(v, 1, 0x40);
  return v;
}

describe('V9938 command speed', () => {
  let v: V9938;
  beforeEach(() => { v = screen5(); });

  it.each([
    ['HMMV', { nx: 256, ny: 1, clr: 0xFF, cmd: 0xC0 }, 28],
    ['YMMM', { sy: 1, ny: 1, cmd: 0xE0 }, 21],
    ['HMMM', { sy: 1, nx: 256, ny: 1, cmd: 0xD0 }, 15],
    ['LMMV', { nx: 256, ny: 1, clr: 0x0F, cmd: 0x80 }, 14],
    ['LMMM', { sy: 1, nx: 256, ny: 1, cmd: 0x90 }, 11],
    ['LINE', { nx: 255, ny: 0, clr: 0x0F, cmd: 0x70 }, 12],
  ])('%s does what fits in one line and no more', (_name, cmd, expected) => {
    v.vram.fill(0xFF, 128, 256);           // the row the copies read
    run(v, cmd);
    v.advanceScanline(0, 313);
    const row = v.vram.subarray(0, 128);
    const perByte = cmd.cmd < 0xC0 ? 2 : 1;
    let done = 0;
    for (const b of row) done += perByte === 1 ? (b ? 1 : 0) : (b >> 4 ? 1 : 0) + (b & 15 ? 1 : 0);
    expect(done).toBe(expected);
  });

  it('charges HMMV for the end of each row', () => {
    // 10 rows of 128 bytes: 9 x (128 x 48 + 56) + 128 x 48 = 61,944 clocks, 45.3 lines.
    run(v, { nx: 256, ny: 10, clr: 0x11, cmd: 0xC0 });
    for (let i = 0; i < 45; i++) v.advanceScanline(0, 313);
    expect(busy(v)).toBe(true);
    v.advanceScanline(0, 313);
    expect(busy(v)).toBe(false);
    expect(v.vram[9 * 128 + 127]).toBe(0x11);
  });

  it('charges LINE for each step the short way', () => {
    // 45 degrees: 144 clocks a dot, so 9 dots in a line instead of 12.
    run(v, { nx: 100, ny: 100, clr: 0x0F, cmd: 0x70 });
    v.advanceScanline(0, 313);
    let dots = 0;
    for (const b of v.vram.subarray(0, 0x4000)) if (b) dots++;
    expect(dots).toBe(9);
  });

  it('runs up to the CPU within a line, from where it was started', () => {
    let at = 1000;
    v.linePosition = () => at;
    run(v, { nx: 4, ny: 1, clr: 0x22, cmd: 0xC0 });   // 2 bytes: 96 clocks
    at = 1095;
    expect(busy(v)).toBe(true);
    at = 1096;
    expect(busy(v)).toBe(false);
  });

  it('keeps the part of a line that was left over', () => {
    // 1368 = 28 x 48 + 24, so two lines hold 57 bytes and not 56.
    run(v, { nx: 256, ny: 1, clr: 0xFF, cmd: 0xC0 });
    v.advanceScanline(0, 313); v.advanceScanline(1, 313);
    expect(v.vram.subarray(0, 128).indexOf(0)).toBe(57);
  });

  it('carries on from the same clock after a save and a load', () => {
    run(v, { nx: 256, ny: 1, clr: 0xFF, cmd: 0xC0 });
    v.advanceScanline(0, 313);
    const w = new StateWriter();
    v.saveState(w);
    const copy = screen5();
    copy.loadState(new StateReader(w.finish()));
    copy.advanceScanline(1, 313);
    expect(copy.vram.subarray(0, 128).indexOf(0)).toBe(57);
  });

  it('drops the odd dots of a byte command', () => {
    run(v, { nx: 5, ny: 1, clr: 0xFF, cmd: 0xC0 });
    v.advanceScanline(0, 313);
    expect([...v.vram.subarray(0, 4)]).toEqual([0xFF, 0xFF, 0, 0]);
  });
});

describe('V9938 mode changes under a command', () => {
  it('carries on into another bitmap mode, and stops in a text mode', () => {
    const v = screen5();
    run(v, { nx: 0, ny: 0, clr: 0x11, cmd: 0xC0 });
    v.advanceScanline(0, 313);
    setReg(v, 0, 0x08);                    // GRAPHIC 5
    expect(busy(v)).toBe(true);
    setReg(v, 0, 0x00);                    // GRAPHIC 1
    expect(busy(v)).toBe(false);
  });
});

describe('V9938 page flipping', () => {
  /** The first pixel of page 0 is pen 1, of page 1 pen 2. */
  function pages(r2: number): { v: V9938; page: () => number } {
    const v = screen5();
    v.vram[0] = 0x10; v.vram[0x8000] = 0x20;
    setReg(v, 2, r2);
    const line = new Uint32Array(V9938_WIDTH);
    return { v, page: () => { v.renderScanline(line, 0, 0); return line[0] === v.pens[1] ? 0 : line[0] === v.pens[2] ? 1 : -1; } };
  }
  const frames = (v: V9938, n: number) => { for (let i = 0; i < n; i++) v.endActiveDisplay(); };

  it('shows the even page for the high nibble of R13 and the odd one for the low, in tens of frames', () => {
    const { v, page } = pages(0x3F);       // page 1
    expect(page()).toBe(1);
    setReg(v, 13, 0x21);
    const seen: number[] = [];
    for (let i = 0; i < 40; i++) { seen.push(page()); frames(v, 1); }
    expect(seen).toEqual([...Array(20).fill(0), ...Array(10).fill(1), ...Array(10).fill(0)]);
  });

  it('shows the odd page only with R13 clear, the even one only with no OFF time', () => {
    const { v, page } = pages(0x3F);
    setReg(v, 13, 0x10); frames(v, 25);
    expect(page()).toBe(0);
    setReg(v, 13, 0x00);
    expect(page()).toBe(1);
  });

  it('leaves an even page alone', () => {
    const { v, page } = pages(0x1F);
    setReg(v, 13, 0x11); frames(v, 5);
    expect(page()).toBe(0);
  });

  it('flips between 64KB pages in GRAPHIC 7', () => {
    const { v } = pages(0x3F);
    setReg(v, 0, 0x0E);
    v.vram.fill(0);
    v.vram[0] = 0xE0;                      // page 0: green
    v.vram[0x8000] = 0x1C;                 // page 1: red
    const line = new Uint32Array(V9938_WIDTH);
    v.renderScanline(line, 0, 0);
    expect(line[0]).toBe(0xFF0000FF);
    setReg(v, 13, 0x10);
    v.renderScanline(line, 0, 0);
    expect(line[0]).toBe(0xFF00FF00);
  });
});

describe('V9938 without the expansion bank', () => {
  it('has 128KB, and reads 0xFF from the rest', () => {
    const v = screen5(false);
    expect(v.vram.length).toBe(0x20000);
    v.vram.fill(0x55);
    setReg(v, 45, 0x40);                   // MXC: CPU to the expansion bank
    v.writeControl(0); v.writeControl(0x40); v.writeData(0x12);
    v.writeControl(0); v.writeControl(0x00);
    expect(v.readData()).toBe(0xFF);
    setReg(v, 45, 0);
    v.writeControl(0); v.writeControl(0x00);
    expect(v.readData()).toBe(0x55);
  });

  it('gives commands 0xFF to read and drops what they write', () => {
    const v = screen5(false);
    run(v, { nx: 4, ny: 1, arg: 0x10, cmd: 0xD0 });          // HMMM from it
    v.advanceScanline(0, 313);
    expect([...v.vram.subarray(0, 3)]).toEqual([0xFF, 0xFF, 0]);
    run(v, { nx: 4, ny: 1, dy: 1, clr: 0x77, arg: 0x20, cmd: 0xC0 });   // HMMV to it
    v.advanceScanline(1, 313);
    expect(busy(v)).toBe(false);
    expect(v.vram.indexOf(0x77)).toBe(-1);
  });
});

describe('V9938 raster', () => {
  const W = V9938_WIDTH + 64, H = 240;
  /** Draw a 262-line field, writing R7 with `colour(line)` before each. */
  function field(v: V9938, r: V9938Raster, px: Uint32Array, colour: (line: number) => number): void {
    r.beginFrame(px, v.visibleHeight);
    for (let line = 0; line < 262; line++) {
      setReg(v, 7, colour(line));
      r.drawLine(px, line, v.visibleHeight, 262);
    }
  }

  it('draws each line\'s border in the colour of the moment, above and below too', () => {
    const v = screen5();
    v.vram.fill(0xFF);
    const r = new V9938Raster(v, 32, H, 212), px = new Uint32Array(W * H);
    const colour = (line: number) => (line < 100 ? 2 : line < 200 ? 3 : line < 250 ? 4 : 5);
    field(v, r, px, colour); field(v, r, px, colour);
    const border = (row: number) => v.pens.indexOf(px[row * W]);
    // The 192-line picture starts on row 24: line 0 there, line 250 on row 12.
    expect([0, 11, 12, 23, 24, 123, 124, 223, 224, 239].map(border)).toEqual([4, 4, 5, 5, 2, 2, 3, 3, 4, 4]);
    expect(px[24 * W + 32]).toBe(v.pens[15]);
    expect(px[23 * W + 32]).toBe(v.pens[5]);
    expect(px[215 * W + 543]).toBe(v.pens[15]);
    expect(px[216 * W + 543]).toBe(v.pens[4 - 1]);
  });

  it('shows the lines above a picture with the field they lead into', () => {
    const v = screen5();
    const r = new V9938Raster(v, 32, H, 212), px = new Uint32Array(W * H);
    field(v, r, px, line => (line < 238 ? 2 : 6));
    expect(px[0]).not.toBe(v.pens[6]);     // drawn after this field's picture
    field(v, r, px, () => 3);
    expect(px[0]).toBe(v.pens[6]);
  });

  it('shows every line of a raised 212-line picture', () => {
    const v = screen5();
    setReg(v, 9, 0x80); setReg(v, 18, 0x70);
    v.vram.fill(0xFF, 0, 212 * 128);
    const r = new V9938Raster(v, 32, H, 212), px = new Uint32Array(W * H);
    field(v, r, px, () => 1); field(v, r, px, () => 1);
    let rows = 0;
    for (let y = 0; y < H; y++) if (px[y * W + 300] === v.pens[15]) rows++;
    expect(rows).toBe(212);
    expect(px[7 * W + 300]).toBe(v.pens[15]);
    expect(px[6 * W + 300]).toBe(v.pens[1]);
  });
});
