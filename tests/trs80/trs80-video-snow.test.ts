/**
 * The Model I's video RAM "hash" (snow): with no wait states, a Z80 read or
 * write of 3C00-3FFF while the beam draws hands the video circuit a zero for
 * that character slice (George Phillips, "Beamhacking", 48k.ca), so the cell
 * under the beam is black on that one scanline.
 *
 * Expectations come from the Model I's timing, not from the code: one
 * T-state is 6 dots, one character, and a line is 112 T-states, of which the
 * first 64 are taken here as the picture (the offset from sync is not
 * documented, so the emulator starts each line with its first visible cell).
 * Z80 timing places the data access: LD (nn),A and LD A,(nn) fetch for 4
 * T-states and read nn for 6, so their memory cycle starts 10 T-states into
 * the instruction. NOP is 4 T-states, LD A,n 7, OUT (n),A 11.
 *
 * Every test runs a ROM program from T-state 0 of the field, with video RAM
 * full of 0xBF (all six blocks lit) and 0xBF in A, so every dot of the
 * picture is white except where a streak blanks it.
 */

import { describe, it, expect } from 'vitest';
import type { SettingsView } from '@/machines/machine.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import type { Trs80Model } from '@/machines/trs80/models.ts';
import { TRS80_BORDER_LEFT, TRS80_BORDER_TOP } from '@/machines/trs80/constants.ts';
import { trs80Descriptor } from '@/machines/trs80/descriptor.ts';

const WHITE = 0xffffffff;
const NOP = 0x00;
const LD_A_N = 0x3E;
const STORE = [0x32, 0x05, 0x3C];          // LD (3C05),A
const LOAD = [0x3A, 0x05, 0x3C];           // LD A,(3C05)
const SPIN = [0x18, 0xFE];                 // JR $

function view(settings: Record<string, unknown>): SettingsView {
  return { get: <T>(key: string, fallback: T) => (key in settings ? settings[key] as T : fallback) };
}

/** Run one field of `program` (from address 0) and return the picture. */
function field(program: number[], accuracy = 'high', model: Trs80Model = 'trs80m1') {
  const m = new Trs80Machine(model, null);
  m.prepare(view({ 'scanline-accuracy': accuracy }));
  const rom = new Uint8Array(model === 'trs80m3' ? 0x3800 : 0x3000);
  rom.set([...program, ...SPIN]);
  m.loadROM(rom);
  m.reset();
  m.memory.getVram().fill(0xBF);
  m.cpu.a = 0xBF;                          // so a store changes nothing
  m.runUntil(1);
  const px = new Uint32Array(m.pixels.buffer);
  const width = m.frameWidth;
  const cellWidth = model === 'trs80m3' ? 8 : 6;
  /** Whether every dot of 6-dot cell slot `cell` on scanline `line` is white. */
  const lit = (line: number, cell: number, dots = cellWidth) => {
    const start = (TRS80_BORDER_TOP + line) * width + TRS80_BORDER_LEFT + cell * cellWidth;
    for (let d = 0; d < dots; d++) if (px[start + d] !== WHITE) return false;
    return true;
  };
  /** Whether every dot of 6-dot cell slot `cell` on scanline `line` is black. */
  const dark = (line: number, cell: number, dots = cellWidth) => {
    const start = (TRS80_BORDER_TOP + line) * width + TRS80_BORDER_LEFT + cell * cellWidth;
    for (let d = 0; d < dots; d++) if (px[start + d] === WHITE) return false;
    return true;
  };
  /** The number of black dots in the whole picture (64 cells × 192 lines). */
  const darkDots = () => {
    let n = 0;
    for (let line = 0; line < 192; line++) {
      const start = (TRS80_BORDER_TOP + line) * width + TRS80_BORDER_LEFT;
      for (let d = 0; d < 64 * cellWidth; d++) if (px[start + d] !== WHITE) n++;
    }
    return n;
  };
  return { lit, dark, darkDots };
}

describe('Model I video RAM snow', () => {
  it('blanks the cell under the beam on the scanline of a write, and nothing else', () => {
    const f = field([...STORE]);           // writes at T 10, line 0
    expect(f.dark(0, 10)).toBe(true);
    expect(f.lit(0, 9)).toBe(true);
    expect(f.lit(0, 11)).toBe(true);
    expect(f.lit(1, 10)).toBe(true);
    expect(f.darkDots()).toBe(6);
  });

  it('blanks on a read as well', () => {
    const f = field([...LOAD]);
    expect(f.dark(0, 10)).toBe(true);
    expect(f.darkDots()).toBe(6);
  });

  it('puts a write a line later on the next scanline', () => {
    const f = field([...Array(28).fill(NOP), ...STORE]);  // 112 + 10
    expect(f.lit(0, 10)).toBe(true);
    expect(f.dark(1, 10)).toBe(true);
    expect(f.darkDots()).toBe(6);
  });

  it('blanks the last visible cell at T 63 and nothing in the blanking at T 64', () => {
    // 8 NOPs and 3 LD A,n are 53 T-states, so the write lands at 63.
    const last = field([...Array(8).fill(NOP), LD_A_N, 0xBF, LD_A_N, 0xBF, LD_A_N, 0xBF, ...STORE]);
    expect(last.dark(0, 63)).toBe(true);
    expect(last.darkDots()).toBe(6);
    // 10 NOPs and 2 LD A,n are 54: the write lands at 64, in the blanking.
    const blank = field([...Array(10).fill(NOP), LD_A_N, 0xBF, LD_A_N, 0xBF, ...STORE]);
    expect(blank.darkDots()).toBe(0);
  });

  it('blanks the whole double-width cell in 32-column mode', () => {
    // LD A,8 / OUT (FF),A selects 32 columns (18 T); NOP and LD A,n make 29,
    // so the write lands at T 39: the double-width cell over slots 38-39.
    const f = field([LD_A_N, 0x08, 0xD3, 0xFF, NOP, LD_A_N, 0xBF, ...STORE]);
    expect(f.dark(0, 38, 12)).toBe(true);
    expect(f.lit(0, 37)).toBe(true);
    expect(f.lit(0, 40)).toBe(true);
    expect(f.darkDots()).toBe(12);
  });

  it('shows none at Low accuracy', () => {
    expect(field([...STORE], 'low').darkDots()).toBe(0);
  });

  it('offers the High / Low step on the Model I only', () => {
    expect(trs80Descriptor('trs80m1').ui.accuracy).toBe('snow');
    expect(trs80Descriptor('trs80m3').ui.accuracy).toBe(false);
  });

  it('shows none on a Model III, whose ROM turns the video waits on', () => {
    expect(field([...STORE], 'high', 'trs80m3').darkDots()).toBe(0);
  });
});
