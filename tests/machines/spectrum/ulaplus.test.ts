/**
 * ULAplus, the 64-colour ("256-colour") ULA palette.
 *
 * Expected values come from the ULAplus specification 1.1 (zxdesign.itch.io/
 * ulaplus; the same text is on the Sinclair Wiki's ULAplus page), not from the
 * implementation:
 *   - Port 0xBF3B (write) selects a register: bits 6-7 the group (00 palette,
 *     01 mode), bits 0-5 the sub-group (the palette entry). Port 0xFF3B reads
 *     and writes it; a mode read returns the last mode byte written.
 *   - Mode bit 0 turns the palette on.
 *   - Entries are G3R3B2. Blue's third bit is b1 OR b0 (00/01/10/11 -> 000/011/
 *     101/111); a 3-bit level hml widens to hmlhmlhm: 0 36 73 109 146 182 219 255.
 *   - CLUT = FLASH*2 + BRIGHT; ink = CLUT*16 + INK, paper = CLUT*16 + 8 + PAPER.
 *     The border is entry 8 + border; the Timex hi-res ink n is entry 24 + n, its
 *     paper and border 31 - n.
 *   - .scr: 6912 + 64 palette bytes = 6976; 12288 + 64 = 12352; 12289 + 64 =
 *     12353 (the port 0xFF byte before the palette).
 *   - SZX PLTT block: chFlags (1 = on), chCurrentRegister, chPaletteRegs[64], chFf.
 */

import { describe, it, expect } from 'vitest';
import { Spectrum, type SpectrumModel } from '@/machines/spectrum/spectrum.ts';
import { UlaPlus, ulaPlusRgb, ulaPlusAbgr } from '@/machines/spectrum/ulaplus.ts';
import { decodeExtendedScreen } from '@/machines/spectrum/screen-formats.ts';
import { vramBitmapAddr } from '@/machines/spectrum/ula.ts';
import { SpectrumSnapshotService } from '@/machines/spectrum/services/snapshots.ts';
import type { MachineHost } from '@/machines/machine.ts';

function machine(model: SpectrumModel = 'zx48k', fitted = true): Spectrum {
  const s = new Spectrum(model, null);
  s.start = async () => {};
  const romSize: Partial<Record<SpectrumModel, number>> = { zx128k: 32768, zx128kplus3: 65536 };
  s.loadROM(new Uint8Array(romSize[model] ?? 16384));
  s.reset();
  s.setUlaPlusFitted(fitted);
  return s;
}

const out = (s: Spectrum, port: number, value: number): void => s.cpu.portOutHandler!(port, value);
const inp = (s: Spectrum, port: number): number => s.cpu.portInHandler!(port);

/** Write palette entry `index` through the ports. */
function setEntry(s: Spectrum, index: number, value: number): void {
  out(s, 0xBF3B, index & 0x3F);
  out(s, 0xFF3B, value);
}
function paletteOn(s: Spectrum, on = true): void {
  out(s, 0xBF3B, 0x40);
  out(s, 0xFF3B, on ? 1 : 0);
}

function pixels(s: Spectrum): Uint32Array {
  const u = s.ula;
  return new Uint32Array(u.pixels.buffer, u.pixels.byteOffset, u.pixels.length >> 2);
}
/** A pixel of the 256x192 picture (x in buffer pixels). */
function pixel(s: Spectrum, x: number, y: number): number {
  const u = s.ula;
  return pixels(s)[(y + u.borderTop) * u.screenWidth + u.borderLeft * u.xScale + x];
}
const borderPixel = (s: Spectrum): number => pixels(s)[0];

describe('ULAplus — palette entry colours', () => {
  it('widens each 3-bit level by repetition: 0 36 73 109 146 182 219 255', () => {
    const levels = [0, 36, 73, 109, 146, 182, 219, 255];
    for (let l = 0; l < 8; l++) {
      expect(ulaPlusRgb(l << 5)[1]).toBe(levels[l]);   // green, bits 7-5
      expect(ulaPlusRgb(l << 2)[0]).toBe(levels[l]);   // red, bits 4-2
    }
  });

  it('makes blue\'s third bit the OR of its two: 00 01 10 11 give 0 109 182 255', () => {
    expect([0, 1, 2, 3].map(b => ulaPlusRgb(b)[2])).toEqual([0, 109, 182, 255]);
  });

  it('reads G3R3B2: 0b101_011_10 is red 109, green 182, blue 182', () => {
    expect(ulaPlusRgb(0b101_011_10)).toEqual([109, 182, 182]);
  });

  it('gives the ULA\'s ABGR words: full red, green, blue and white', () => {
    expect(ulaPlusAbgr(0b000_111_00)).toBe(0xFF0000FF);
    expect(ulaPlusAbgr(0b111_000_00)).toBe(0xFF00FF00);
    expect(ulaPlusAbgr(0b000_000_11)).toBe(0xFFFF0000);
    expect(ulaPlusAbgr(0xFF)).toBe(0xFFFFFFFF);
  });
});

describe('ULAplus — the chip', () => {
  it('reads a reserved group as 0xFF and ignores writes to it', () => {
    const p = new UlaPlus();
    p.fitted = true;
    p.selectRegister(0x80);
    p.writeData(0x12);
    expect(p.readData()).toBe(0xFF);
    expect(p.mode).toBe(0);
    expect(Array.from(p.entries).every(e => e === 0)).toBe(true);
  });

  it('keeps its entries over a reset but turns the palette off; power-on clears them', () => {
    const p = new UlaPlus();
    p.fitted = true;
    p.selectRegister(5); p.writeData(0x99);
    p.selectRegister(0x40); p.writeData(1);
    p.reset();
    expect(p.paletteOn).toBe(false);
    expect(p.entries[5]).toBe(0x99);
    p.powerOn();
    expect(p.entries[5]).toBe(0);
  });
});

describe('ULAplus — ports', () => {
  it('writes and reads back a palette entry through 0xBF3B / 0xFF3B', () => {
    const s = machine();
    setEntry(s, 37, 0xA5);
    expect(inp(s, 0xFF3B)).toBe(0xA5);
    expect(s.ulaplus.entries[37]).toBe(0xA5);
  });

  it('reads the mode group back as the last mode byte written', () => {
    const s = machine();
    out(s, 0xBF3B, 0x40);
    out(s, 0xFF3B, 0x01);
    expect(inp(s, 0xFF3B)).toBe(0x01);
    expect(s.ulaplus.paletteOn).toBe(true);
    expect(s.ula.plus).not.toBeNull();
    out(s, 0xFF3B, 0x00);
    expect(s.ula.plus).toBeNull();
  });

  it('is not there when not fitted: the writes reach no palette and the screen keeps the ULA colours', () => {
    const s = machine('zx48k', false);
    setEntry(s, 0, 0xE0);
    paletteOn(s);
    expect(s.ulaplus.entries[0]).toBe(0);
    expect(s.ula.plus).toBeNull();
  });

  it.each(['zx128k', 'zx128kplus3'] as const)('%s: its ports reach neither the AY nor the paging registers', (model) => {
    const s = machine(model);
    out(s, 0xFFFD, 7);                            // AY: select register 7
    const before7FFD = s.memory.port7FFD;
    const before1FFD = s.memory.port1FFD;
    out(s, 0xBF3B, 0x17);
    out(s, 0xFF3B, 0x17);
    expect(s.ay.selectedReg).toBe(7);
    expect(s.memory.port7FFD).toBe(before7FFD);
    expect(s.memory.port1FFD).toBe(before1FFD);
  });

  it('turns the palette off on reset and keeps its entries', () => {
    const s = machine();
    setEntry(s, 9, 0x42);
    paletteOn(s);
    s.reset();
    expect(s.ula.plus).toBeNull();
    out(s, 0xBF3B, 9);
    expect(inp(s, 0xFF3B)).toBe(0x42);
  });

  it('turns the palette off when removed', () => {
    const s = machine();
    paletteOn(s);
    s.setUlaPlusFitted(false);
    expect(s.ula.plus).toBeNull();
    s.setUlaPlusFitted(true);
    expect(s.ula.plus).toBeNull();               // stays off until software turns it on
  });
});

describe('ULAplus — drawing the screen', () => {
  /** Give every entry a different colour: entry i = i * 4 + 3 (distinct G3R3B2 bytes). */
  function distinct(s: Spectrum): void {
    for (let i = 0; i < 64; i++) setEntry(s, i, i * 4 + 3);
  }
  const entry = (i: number): number => ulaPlusAbgr(i * 4 + 3);

  it('picks the CLUT from FLASH and BRIGHT: ink CLUT*16 + INK, paper CLUT*16 + 8 + PAPER', () => {
    const s = machine();
    distinct(s);
    paletteOn(s);
    // Cells 0-3: CLUT 0..3, ink 5, paper 2; the bitmap is ink on the left half.
    for (let clut = 0; clut < 4; clut++) {
      s.memory.writeByte(0x4000 + clut, 0xF0);
      s.memory.writeByte(0x5800 + clut, (clut << 6) | (2 << 3) | 5);
    }
    s.ula.renderFrame(s.memory.screenBank, 0x4000);
    for (let clut = 0; clut < 4; clut++) {
      expect(pixel(s, clut * 8, 0)).toBe(entry(clut * 16 + 5));
      expect(pixel(s, clut * 8 + 7, 0)).toBe(entry(clut * 16 + 8 + 2));
    }
  });

  it('does not flash a FLASH cell: ink and paper stay put in the inverted phase', () => {
    const s = machine();
    distinct(s);
    paletteOn(s);
    s.memory.writeByte(0x4000, 0xFF);
    s.memory.writeByte(0x5800, 0x80 | (3 << 3) | 6);
    for (let f = 0; f < 16; f++) s.ula.renderFrame(s.memory.screenBank, 0x4000);
    expect(s.ula.flashState).toBe(true);
    expect(pixel(s, 0, 0)).toBe(entry(32 + 6));
  });

  it('draws the border in entry 8 + border colour', () => {
    const s = machine();
    distinct(s);
    paletteOn(s);
    out(s, 0x00FE, 3);
    s.ula.renderFrame(s.memory.screenBank, 0x4000);
    expect(borderPixel(s)).toBe(entry(11));
  });

  it('goes back to the ULA\'s own colours when the palette is turned off', () => {
    const s = machine();
    distinct(s);
    paletteOn(s);
    paletteOn(s, false);
    out(s, 0x00FE, 3);
    s.memory.writeByte(0x5800, 0x47);
    s.memory.writeByte(0x4000, 0xFF);
    s.ula.renderFrame(s.memory.screenBank, 0x4000);
    expect(borderPixel(s)).toBe(s.ula.palette[3]);
    expect(pixel(s, 0, 0)).toBe(s.ula.palette[15]);
  });

  it('TC2048 hi-res: ink n is entry 24 + n, paper and border 31 - n', () => {
    const s = machine('tc2048');
    distinct(s);
    paletteOn(s);
    s.memory.writeByte(0x4000, 0xF0);
    out(s, 0x00FF, 0x06 | (2 << 3));             // mode 6, hi-res colour 2
    s.ula.renderFrame(s.memory.screenBank, 0x4000);
    expect(pixel(s, 0, 0)).toBe(entry(26));
    expect(pixel(s, 4, 0)).toBe(entry(29));
    expect(borderPixel(s)).toBe(entry(29));
  });

  it('a palette write part-way along a display line changes the colour from the beam on', () => {
    const s = machine();
    const a = s as unknown as Record<string, number>;
    const u = s.ula;
    const t = s.contention.timing;
    // The high-accuracy beam, at the left edge of display line 0.
    a._scanAcc = 2;
    a.totalRenderLines = u.borderTop * 2 + 192;
    a.nextRenderLine = u.borderTop;
    a.nextPixelX = 0;
    a.nextDisplayCol = 0;
    a.nextRenderT = t.displayOrigin - (u.borderLeft >> 1);
    for (let i = 0; i < 0x1B00; i++) s.memory.writeByte(0x4000 + i, 0);   // paper 0, CLUT 0: entry 8
    setEntry(s, 8, 0b000_111_00);                // red
    paletteOn(s);
    // Halfway along the line (64 T = 128 pixels = 16 cells), turn entry 8 blue.
    s.cpu.tStates = t.displayOrigin + 64;
    setEntry(s, 8, 0b000_000_11);
    s.cpu.tStates = t.displayOrigin + t.tStatesPerLine;
    s.flushBeam();
    expect(pixel(s, 8, 0)).toBe(0xFF0000FF);      // cell 1: before the write, red
    expect(pixel(s, 30 * 8, 0)).toBe(0xFFFF0000); // cell 30: after it, blue
  });
});

describe('ULAplus — screen files', () => {
  /** A hand-made palette: entry i = i (so G3R3B2 = i). */
  const ramp = (): Uint8Array => Uint8Array.from({ length: 64 }, (_, i) => i);

  it('saves a 6976-byte .scr (6912 + the palette) while the palette is on, 6912 while it is off', () => {
    const s = machine();
    setEntry(s, 63, 0x5A);
    expect(s.screenExportBytes('scr')).toHaveLength(6912);
    paletteOn(s);
    const scr = s.screenExportBytes('scr')!;
    expect(scr).toHaveLength(6976);
    expect(scr[6912 + 63]).toBe(0x5A);
  });

  it('decodes a 6976-byte .scr in its own palette', () => {
    const data = new Uint8Array(6976);
    data[0] = 0x80;                                // first pixel ink
    data[6144] = 0x40 | (1 << 3) | 7;              // BRIGHT (CLUT 1), paper 1, ink 7
    data.set(ramp(), 6912);
    data[6912 + 23] = 0b000_111_00;                // CLUT 1 ink 7 -> red
    data[6912 + 25] = 0b111_000_00;                // CLUT 1 paper 1 -> green
    const d = decodeExtendedScreen(data, 'scr')!;
    const px = new Uint32Array(d.pixels.buffer);
    expect([d.width, d.height]).toEqual([256, 192]);
    expect(px[0]).toBe(0xFF0000FF);
    expect(px[1]).toBe(0xFF00FF00);
  });

  it('decodes a 12352-byte hi-colour .scr: an attribute per 8x1 line, in its palette', () => {
    const data = new Uint8Array(12352);
    const row1 = vramBitmapAddr(1) - 0x4000;
    data[row1] = 0x00;                             // all paper
    data[6144 + row1] = 0xC0 | (4 << 3);           // CLUT 3, paper 4 -> entry 60
    data[12288 + 60] = 0b000_000_11;               // blue
    const px = new Uint32Array(decodeExtendedScreen(data, 'scr')!.pixels.buffer);
    expect(px[256]).toBe(0xFFFF0000);
  });

  it('decodes a 12353-byte hi-res .scr: ink 24 + n and paper 31 - n from its palette', () => {
    const data = new Uint8Array(12353);
    data[0] = 0x80;
    data[12288] = 0x06 | (5 << 3);                 // hi-res colour 5
    data[12289 + 29] = 0xFF;                       // ink: white
    data[12289 + 26] = 0x00;                       // paper: black
    const d = decodeExtendedScreen(data, 'scr')!;
    const px = new Uint32Array(d.pixels.buffer);
    expect(d.width).toBe(512);
    expect(px[0]).toBe(0xFFFFFFFF);
    expect(px[1]).toBe(0xFF000000);
  });
});

describe('ULAplus — snapshots', () => {
  function findBlock(szx: Uint8Array, id: string): { at: number; size: number } | null {
    let o = 8;
    while (o + 8 <= szx.length) {
      const size = szx[o + 4] | (szx[o + 5] << 8) | (szx[o + 6] << 16) | (szx[o + 7] << 24);
      if (String.fromCharCode(...szx.subarray(o, o + 4)) === id) return { at: o + 8, size };
      o += 8 + size;
    }
    return null;
  }
  function recordingHost(): { host: MachineHost; flags: [string, boolean][] } {
    const flags: [string, boolean][] = [];
    return {
      flags,
      host: {
        setStatus: () => {}, persistMedia: () => {}, requestModel: async () => false,
        setFlagSetting: (key, on) => { flags.push([key, on]); },
      },
    };
  }
  const service = (s: Spectrum, host: MachineHost | null = null) => new SpectrumSnapshotService(s, () => host);

  it('writes a PLTT block: chFlags 1, chCurrentRegister, 64 entries, chFf', async () => {
    const s = machine();
    setEntry(s, 0, 0x11);
    setEntry(s, 63, 0x22);
    paletteOn(s);                                  // leaves register 0x40 selected
    const szx = await service(s).save('szx');
    const pltt = findBlock(szx, 'PLTT')!;
    expect(pltt.size).toBe(67);
    expect(szx[pltt.at]).toBe(1);
    expect(szx[pltt.at + 1]).toBe(0x40);
    expect(szx[pltt.at + 2]).toBe(0x11);
    expect(szx[pltt.at + 2 + 63]).toBe(0x22);
    expect(szx[pltt.at + 66]).toBe(0);
  });

  it('writes no PLTT block when ULAplus is not fitted', async () => {
    const szx = await service(machine('zx48k', false)).save('szx');
    expect(findBlock(szx, 'PLTT')).toBeNull();
  });

  it('fits ULAplus and restores its palette from an .szx that used it, recording the option', async () => {
    const src = machine();
    setEntry(src, 12, 0x77);
    paletteOn(src);
    const szx = await service(src).save('szx');
    const dst = machine('zx48k', false);
    const { host, flags } = recordingHost();
    const r = await service(dst, host).apply(szx, 'a.szx');
    expect(r.ok).toBe(true);
    expect(dst.ulaplus.fitted).toBe(true);
    expect(dst.ulaplus.entries[12]).toBe(0x77);
    expect(dst.ula.plus).not.toBeNull();
    expect(flags).toContainEqual(['ulaplus', true]);
  });

  it('fits nothing for a PLTT block with the palette off and every entry zero', async () => {
    const src = machine();
    const szx = await service(src).save('szx');
    expect(findBlock(szx, 'PLTT')).not.toBeNull();
    const dst = machine('zx48k', false);
    const { host, flags } = recordingHost();
    await service(dst, host).apply(szx, 'a.szx');
    expect(dst.ulaplus.fitted).toBe(false);
    expect(flags).toEqual([]);
  });

  it('resumes a refresh blob with the palette on', async () => {
    const src = machine();
    setEntry(src, 3, 0x0F);
    paletteOn(src);
    const dst = machine();
    expect(await service(dst).restoreSync(service(src).saveSync())).toBe(true);
    expect(dst.ulaplus.paletteOn).toBe(true);
    expect(dst.ulaplus.entries[3]).toBe(0x0F);
  });
});

describe('ULAplus — chip_state', () => {
  it('lists the ULA always and ULAplus only when fitted, with its mode and entries', () => {
    expect(machine('zx48k', false).chips().map(c => c.name)).toEqual(['ula']);
    const s = machine();
    setEntry(s, 0, 0x1C);
    paletteOn(s);
    const chips = s.chips();
    expect(chips.map(c => c.name)).toEqual(['ula', 'ulaplus']);
    const dump = chips[1].dump();
    expect(dump).toContain('palette on');
    expect(dump).toMatch(/ 0: 0x1C \(255 {3}0 {3}0\)/);
  });
});
