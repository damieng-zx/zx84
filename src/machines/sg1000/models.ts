/**
 * Sega SG-1000 / SC-3000 family model type and classification helpers.
 *
 * One board design in two forms: the SG-1000 console (1K of RAM, two joystick
 * ports, a PAUSE button) and the SC-3000 home computer (2K, a keyboard, a
 * cassette port and a RESET key). The computer was sold in both television
 * standards, so the PAL one is a model of its own.
 */

import type { MachineModel } from '@/models.ts';

/** `sg1000` is the Japanese console, `sc3000` the Japanese (NTSC) computer. */
export type Sg1000Model = 'sg1000' | 'sc3000' | 'sc3000-pal';

/** Type guard: true for any SG-1000 family model. */
export function isSg1000Model(m: MachineModel): m is Sg1000Model {
  return m === 'sg1000' || m === 'sc3000' || m === 'sc3000-pal';
}

/** The home computer: keyboard, 8255 and cassette port. */
export function isSc3000(m: MachineModel): boolean {
  return m === 'sc3000' || m === 'sc3000-pal';
}
