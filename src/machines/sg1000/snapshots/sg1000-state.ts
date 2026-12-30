/**
 * zx84's native SG-1000 / SC-3000 snapshot (`.sgstate`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic 'ZXSG')
 * around the machine's own sections, written by `Sg1000Machine.saveState`:
 *
 *   CONF  bool the SF-7000 is fitted; a machine without it refuses the state, and
 *         one with it refuses a state without
 *   CPU   the Z80 (`Z80.saveState`)
 *   MACH  f64 frame start, f64 frame end, f64 frame number, bool a PAUSE or
 *         RESET the CPU has not taken yet
 *   MEM   the cartridge's length and bytes, its board, the machine's RAM (1K or
 *         2K by model), the board's RAM, its three 16K banks if it switches any,
 *         the cartridge's name
 *   PPI   the 8255 (`I8255.saveState`), idle on the SG-1000
 *   VDP   the TMS9918A (`Tms9918a.saveState`)
 *   PSG   the SN76489AN (`Sn76489.saveState`)
 *   DISK  with the SF-7000 only: bool the disk is here and, if so, bool there is
 *         one, its name and image; then the unit (`Sf7000.saveState`)
 *
 * The cartridge is in every state, for it is the only program the machine has.
 * The cassette is not. A refresh leaves the disk out too: the app keeps that.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';

const MODEL_NAMES: Readonly<Record<string, string>> = {
  sg1000: 'Sega SG-1000',
  sc3000: 'Sega SC-3000 (NTSC)',
  'sc3000-pal': 'Sega SC-3000 (PAL)',
};

export const SG1000_STATE: NativeStateSpec = {
  ext: '.sgstate',
  magic: 'ZXSG',
  version: 1,
  machineName: 'SG-1000 / SC-3000',
  // 16K of VRAM, 66K of RAM, and a 48K cartridge or a disk, which can be a
  // bitstream of several times its 160K.
  maxBody: 8 << 20,
  modelName: model => MODEL_NAMES[model] ?? null,
};
