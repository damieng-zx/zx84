/**
 * zx84's native Amstrad NC100 snapshot (`.nc100state`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic
 * 'ZXNC') around the machine's own sections, written by
 * `Nc100Machine.saveState`:
 *
 *   CPU   the Z80 (`Z80.saveState`)
 *   MACH  f64 frame start, frame end and frame number (the beam grid); bool the
 *         program has run since the last reset
 *   MEM   the 64K of internal RAM, then the four paging ports
 *   CARD  bool: the memory card follows — bool fitted, then bool write-protected,
 *         its name and its contents; a refresh state has none, since the machine
 *         keeps the card itself
 *   ASIC  the gate array: interrupts, control port, power latch and beeper
 *   UART  the µPD71051 (`I8251.saveState`)
 *   RTC   f64 host time (ms) of the save, then the TC8521 (`Tc8521.saveState`);
 *         a restore winds the clock on by the time that has passed since
 *
 * The HEAD carries one ROM CRC (the 256K firmware). Held keys are released.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';

export const NC100_STATE: NativeStateSpec = {
  ext: '.nc100state',
  magic: 'ZXNC',
  version: 1,
  machineName: 'Amstrad NC100',
  // 64K of RAM and a card of up to 1MB.
  maxBody: 2 << 20,
  modelName: model => (model === 'nc100' ? 'Amstrad NC100' : null),
};
