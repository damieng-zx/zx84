/**
 * zx84's native TRS-80 snapshot (`.trs80state`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic
 * 'ZXTR') around the machine's own sections, written by
 * `Trs80Machine.saveState`:
 *
 *   CPU   the Z80 (`Z80.saveState`)
 *   MACH  f64 frame start, f64 frame end, f64 frame number (the beam grid)
 *   MEM   1K video RAM, then the 16K of RAM
 *   PORT  u8 the last byte written to port 0xFF, u8 the cassette flip-flop
 *
 * The HEAD carries one ROM CRC (the Level II ROM). The cassette is not part
 * of the state.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';

export const TRS80_STATE: NativeStateSpec = {
  ext: '.trs80state',
  magic: 'ZXTR',
  version: 1,
  machineName: 'TRS-80',
  maxBody: 1 << 20,
  modelName: model => (model === 'trs80m1' ? 'TRS-80 Model I' : null),
};
