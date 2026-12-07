/**
 * What differs between the TRS-80 models, in one table: clocks, frame shape,
 * the character cell, the ROMs and the RAM.
 */

import {
  MCM6670P_SIZE, TRS80_ACTIVE_HEIGHT, TRS80_BORDER_LEFT, TRS80_CELL_WIDTH, TRS80_COLS,
  TRS80_EI_RAM_SIZE, TRS80_M1_CPU_CLOCK, TRS80_M1_LINES_PER_FRAME, TRS80_M1_ROM_SIZE,
  TRS80_M1_T_PER_LINE, TRS80_M3_CELL_WIDTH, TRS80_M3_CHARGEN_SIZE, TRS80_M3_CPU_CLOCK,
  TRS80_M3_LINES_PER_FRAME, TRS80_M3_RAM_SIZE, TRS80_M3_ROM_SIZE, TRS80_M3_T_PER_LINE,
} from './constants.ts';
import type { Trs80Model } from './models.ts';

export interface Trs80Variant {
  readonly model: Trs80Model;
  /** The Model III: ports E0-FF, the FD1793 on the motherboard, 8-dot cells. */
  readonly model3: boolean;
  readonly cpuClock: number;
  readonly tPerLine: number;
  readonly linesPerFrame: number;
  readonly tPerFrame: number;
  /** Dots across a character cell. */
  readonly cellWidth: number;
  /** The picture's width in dots, and the bordered frame's. */
  readonly activeWidth: number;
  readonly screenWidth: number;
  /** The 192-line picture is shown at 4:3 whatever its width in dots. */
  readonly pixelAspectX: number;
  /** System ROM bytes from 0x0000. */
  readonly romSize: number;
  /** The character generator's size, as served after the system ROM. */
  readonly chargenSize: number;
  /** The most RAM the model takes from 0x4000. */
  readonly maxRam: number;
  readonly romSources: readonly string[];
  readonly systemRomLabel: string;
}

function variant(
  model: Trs80Model, model3: boolean, cpuClock: number, tPerLine: number, linesPerFrame: number,
  cellWidth: number, romSize: number, chargenSize: number, maxRam: number,
  romSources: readonly string[], systemRomLabel: string,
): Trs80Variant {
  const activeWidth = TRS80_COLS * cellWidth;
  return {
    model, model3, cpuClock, tPerLine, linesPerFrame, tPerFrame: tPerLine * linesPerFrame,
    cellWidth, activeWidth, screenWidth: activeWidth + TRS80_BORDER_LEFT * 2,
    pixelAspectX: (TRS80_ACTIVE_HEIGHT * 4 / 3) / activeWidth,
    romSize, chargenSize, maxRam, romSources, systemRomLabel,
  };
}

const VARIANTS: Record<Trs80Model, Trs80Variant> = {
  trs80m1: variant(
    'trs80m1', false, TRS80_M1_CPU_CLOCK, TRS80_M1_T_PER_LINE, TRS80_M1_LINES_PER_FRAME,
    TRS80_CELL_WIDTH, TRS80_M1_ROM_SIZE, MCM6670P_SIZE, TRS80_EI_RAM_SIZE,
    ['trs80/level2.rom', 'trs80/mcm6670p.rom'], 'Level II ROM',
  ),
  trs80m3: variant(
    'trs80m3', true, TRS80_M3_CPU_CLOCK, TRS80_M3_T_PER_LINE, TRS80_M3_LINES_PER_FRAME,
    TRS80_M3_CELL_WIDTH, TRS80_M3_ROM_SIZE, TRS80_M3_CHARGEN_SIZE, TRS80_M3_RAM_SIZE,
    ['trs80/model3.rom', 'trs80/8044316a.rom'], 'Model III ROM',
  ),
};

export function trs80Variant(model: Trs80Model): Trs80Variant {
  return VARIANTS[model] ?? VARIANTS.trs80m1;
}
