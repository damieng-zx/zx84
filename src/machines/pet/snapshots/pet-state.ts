/**
 * zx84's native Commodore PET snapshot (`.petstate`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic 'ZXPT')
 * around the machine's own sections, written by `PetMachine.saveState`:
 *
 *   CONF  u16 bytes of RAM, bool the 64K board (a restore refuses a mismatch
 *         before changing anything)
 *   CPU   the 6502
 *   MACH  f64 frame start, frame end and frame number, f64 the VIA's cycle
 *   MEM   32K of RAM, the screen, $FFF0 and, with the board, its 64K
 *   VID   character set, blanking, retrace, then the 6845 where there is one
 *   PIA1, PIA2, VIA
 *   DRVM, DRV, MEDA  each disk drive with a DOS ROM, device 8 first
 *
 * The HEAD carries the CRCs of BASIC, the editor, the KERNAL and the characters.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';
import { PET_NAMES, isPetModel } from '../models.ts';

export const PET_STATE: NativeStateSpec = {
  ext: '.petstate',
  magic: 'ZXPT',
  version: 1,
  machineName: 'Commodore PET',
  maxBody: 1 << 21,
  modelName: (model) => (isPetModel(model) ? PET_NAMES[model] : null),
};
