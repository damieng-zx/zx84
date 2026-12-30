/**
 * Colecovision family model type and classification helpers.
 *
 * Two regional consoles: the NTSC original (TMS9928A, 60 Hz) and the PAL
 * console (TMS9929A, 50 Hz) with its own BIOS. The ADAM expansion is a
 * separate family if it ever lands. Both are Z80 + TMS99x8 + SN76489AN
 * consoles: an 8KB BIOS, 1KB of work RAM and a cartridge window — no
 * keyboard, no tape, no disk.
 */

import type { MachineModel } from '@/models.ts';

/** Colecovision models: `colecovision` is the NTSC console. */
export type ColecovisionModel = 'colecovision' | 'colecovision-pal';

/** Type guard: true for any Colecovision model. */
export function isColecovisionModel(m: MachineModel): m is ColecovisionModel {
  return m === 'colecovision' || m === 'colecovision-pal';
}
