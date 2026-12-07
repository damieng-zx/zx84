/**
 * zx84's native TRS-80 snapshot (`.trs80state`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic
 * 'ZXTR') around the machine's own sections, written by
 * `Trs80Machine.saveState`:
 *
 *   CPU   the Z80 (`Z80.saveState`)
 *   MACH  f64 frame start, f64 frame end, f64 frame number (the beam grid)
 *   MEM   1K video RAM, then the 48K RAM buffer (as much as is fitted is live)
 *   PORT  u8 the last byte written to port 0xFF, u8 the cassette flip-flop
 *   EXPN  the Model I's Expansion Interface (`Trs80Expansion.saveState`)
 *   BORD  the Model III's ports and latches (`Trs80M3Board.saveState`)
 *   MEDA  bool whether the disks follow, then the four drives
 *         (`Trs80DiskService.saveState`)
 *   FDC   the disk controller of the model (the 1771 or the 1793)
 *
 * The HEAD carries one ROM CRC (the Level II or Model III ROM). The cassette is not part
 * of the state.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';

export const TRS80_STATE: NativeStateSpec = {
  ext: '.trs80state',
  magic: 'ZXTR',
  version: 1,
  machineName: 'TRS-80',
  maxBody: 1 << 20,
  modelName: model => (model === 'trs80m1' ? 'TRS-80 Model I' : model === 'trs80m3' ? 'TRS-80 Model III' : null),
};
