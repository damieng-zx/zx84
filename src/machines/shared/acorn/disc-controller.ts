/**
 * What the BBC Micro's and the Electron's disc interfaces have in common, for
 * the machine, the disc service and the frame probe: the telemetry and media
 * face every floppy controller has, and the lifecycle around it. How the
 * registers are mapped is each interface's own business.
 */

import type { FloppyController } from '@/cores/floppy-controller.ts';
import type { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

export interface AcornDiscController extends FloppyController {
  /** Power-on reset (register and head state, not the mounted media). */
  reset(): void;
  /** Advance by `cycles` of the 1 MHz disc clock. */
  tick(cycles: number): void;
  /** Fit the first `count` drives; the rest have no drive wired to their select
   *  line (the controller reports them not-ready / not at track 0). */
  setDriveCount(count: number): void;

  /** Snapshot: the controller's state, taken after the discs are restored. */
  saveState(w: StateWriter): void;
  loadState(r: StateReader): void;
}
