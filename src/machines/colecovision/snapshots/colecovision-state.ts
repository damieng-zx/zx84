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
 *   MEM   u8 the expansion fitted (0 none, 1 the 24K RAM, 2 the Super Game
 *         Module), bool its RAM at 0x2000, bool its RAM over the BIOS, the
 *         console's 1KB, the expansion's 32KB if one is fitted, the
 *         cartridge's length and bytes, u8 its bank at 0xC000, its name
 *   VDP   the TMS99x8A (`Tms9918a.saveState`)
 *   PSG   the SN76489AN (`Sn76489.saveState`)
 *   AY    the Super Game Module's AY-3-8910, with that fitted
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
  version: 2,
  machineName: 'ColecoVision',
  // 16K of VRAM, 32K of RAM and a 1M cartridge, generously.
  maxBody: 1 << 21,
  modelName: model => MODEL_NAMES[model] ?? null,
};
