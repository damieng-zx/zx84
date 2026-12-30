/**
 * zx84's native Osborne 1 snapshot (`.osbornestate`): the shared container
 * (`machines/shared/native-state.ts`, magic 'ZXOS') round the sections
 * `OsborneMachine.saveState` writes:
 *
 *   CPU   the Z80
 *   MACH  f64 frame start, frame end and frame number; bools for ROM mode,
 *         BIT 9, single density (PA0), the bell, a drive selected, ALPHA LOCK
 *   MEM   64K of RAM, then the 16K dim chip
 *   PORT  the video PIA, the IEEE-488 PIA and the ACIA
 *   MEDA  bool whether the disks follow, then drives A and B
 *   FDC   the FD1793
 *
 * The HEAD carries the CRCs of the monitor ROM and the character generator.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';

export const OSBORNE_STATE: NativeStateSpec = {
  ext: '.osbornestate',
  magic: 'ZXOS',
  version: 1,
  machineName: 'Osborne 1',
  maxBody: 4 << 20,
  modelName: model => (model === 'osborne1' ? 'Osborne 1' : null),
};
