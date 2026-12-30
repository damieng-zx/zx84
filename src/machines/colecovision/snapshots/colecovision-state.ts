/**
 * zx84's native Colecovision snapshot (`.cvstate`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic
 * 'ZXCV') around the machine's own sections, written by
 * `ColecovisionMachine.saveState`:
 *
 *   CPU   the Z80 (`Z80.saveState`; the M1 wait state is wiring, not state)
 *   MACH  f64 frame start, f64 frame end, f64 frame number, bool the level of
 *         the VDP's interrupt line (its edge is the NMI), bool joystick mode
 *   MEM   bool the 24KB RAM expansion fitted, the RAM (24KB with it, 1KB
 *         without), the cartridge's length and bytes, its name
 *   VDP   the TMS99x8A (`Tms9918a.saveState`)
 *   PSG   the SN76489AN (`Sn76489.saveState`)
 *
 * The HEAD carries the BIOS's CRC. The cartridge is in every state, the
 * browser-refresh one too, because the shell does not bring one back after a
 * reload.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';

const MODEL_NAMES: Readonly<Record<string, string>> = {
  colecovision: 'ColecoVision (NTSC)',
  'colecovision-pal': 'ColecoVision (PAL)',
};

export const COLECOVISION_STATE: NativeStateSpec = {
  ext: '.cvstate',
  magic: 'ZXCV',
  version: 1,
  machineName: 'ColecoVision',
  // 16K of VRAM, 24K of RAM and a 32K cartridge, generously.
  maxBody: 1 << 20,
  modelName: model => MODEL_NAMES[model] ?? null,
};
