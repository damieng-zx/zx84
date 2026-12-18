/**
 * zx84's native CoCo snapshot (`.cocostate`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic
 * 'ZXCC') around the machine's own sections, written by
 * `CocoMachine.saveState`:
 *
 *   CPU   the 6809 (`MC6809.saveState`)
 *   MACH  f64 frame start, f64 frame end, f64 frame number, f64 the
 *         half-cycle clock, u16 the next line, f64 the clock HS rises at
 *   SAM   the MC6883 (`Mc6883.saveState`)
 *   PIA0  PIA1  the two MC6821s (`M6820.saveState`)
 *   VDG   the MC6847 (`Mc6847.saveState`)
 *   MEM   the 64K of RAM
 *   CART  bool a Program Pak is in; if so its name, whether it pulses CART,
 *         and the 16K window
 *   JOY   the joysticks and fire buttons (`CocoAnalog.saveState`)
 *
 * The HEAD carries two ROM CRCs (Extended Color BASIC, Color BASIC). The
 * cassette is not part of the state: the relay follows PIA 1 CA2 on restore
 * without moving the tape.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';
import { cocoModelInfo, isCocoModel } from '../models.ts';

export const COCO_STATE: NativeStateSpec = {
  ext: '.cocostate',
  magic: 'ZXCC',
  version: 1,
  machineName: 'Color Computer',
  maxBody: 1 << 20,
  modelName: (model) => (isCocoModel(model) ? cocoModelInfo(model).label : null),
};
