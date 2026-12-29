/**
 * zx84's native Amstrad NC100, NC150 and NC200 snapshot (`.nc100state`).
 *
 * The shared native container (`machines/shared/native-state.ts`, magic
 * 'ZXNC') around the machine's own sections, written by
 * `Nc100Machine.saveState`:
 *
 *   CPU   the Z80 (`Z80.saveState`)
 *   MACH  f64 frame start, frame end and frame number (the beam grid); bool the
 *         program has run since the last reset
 *   MEM   the internal RAM (64K, or 128K on the NC150 and NC200), then the four paging ports
 *   CARD  bool: the memory card follows — bool fitted, then bool write-protected,
 *         its name and its contents; a refresh state has none, since the machine
 *         keeps the card itself
 *   ASIC  the gate array: interrupts, control port, power latch and beeper
 *   UART  the µPD71051 (`I8251.saveState`)
 *   RTC   f64 host time (ms) of the save, then the clock chip (`Tc8521.saveState`,
 *         or on the NC200 `Mc146818.saveState`); a restore winds the clock on by
 *         the time that has passed since
 *
 * and on an NC200 alone:
 *
 *   NC20  the gate array's power port and pending floppy interrupt
 *   DISK  bool: the disk follows (a refresh state has none, since the shell keeps
 *         it) — bool loaded, then its name and image
 *   FDC   the µPD765A (`UPD765A.saveState`)
 *
 * The HEAD carries one ROM CRC (the whole firmware). Held keys are released.
 */

import type { NativeStateSpec } from '@/machines/shared/native-state.ts';
import type { MachineModel } from '@/models.ts';
import { ncBoard } from '../board.ts';
import { isNc100Model, type Nc100Model } from '../models.ts';

export const NC100_STATE: NativeStateSpec = {
  ext: '.nc100state',
  magic: 'ZXNC',
  version: 1,
  machineName: 'Amstrad NC',
  // 128K of RAM, a card of up to 1MB and a disk.
  maxBody: 8 << 20,
  modelName: model => (isNc100Model(model as MachineModel) ? ncBoard(model as Nc100Model).name : null),
};
