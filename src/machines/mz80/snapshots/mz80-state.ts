/**
 * zx84's native Sharp MZ-80 snapshot (`.mz80state`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic
 * 'ZXMZ') around the machine's own sections, written by
 * `Mz80Machine.saveState`:
 *
 *   CPU   the Z80 (`Z80.saveState`)
 *   MACH  f64 frame start, f64 frame end, f64 frame number (the beam grid)
 *   MEM   48K RAM, then the video RAM
 *   BORD  the 8255, the 8253, the speaker flip-flop and the timers
 *         (`Mz80Board.saveState`)
 *   TAPE  the motor, the buttons and what has been recorded; in a saved file
 *         the tape in the deck too (`Mz80Cassette.saveState`)
 *
 * The HEAD carries one ROM CRC, the monitor's.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';

export const MZ80_STATE: NativeStateSpec = {
  ext: '.mz80state',
  magic: 'ZXMZ',
  version: 2,
  machineName: 'Sharp MZ-80',
  maxBody: 1 << 27,
  modelName: model => (model === 'mz80k' ? 'Sharp MZ-80K' : null),
};
