/**
 * The light pen that came with both machines: a light detector and a button.
 *
 * The detector fires as the beam passes the tip, on a few lines one after another,
 * and the gate array latches where the beam is then. The ROMs want three lines or
 * more, each at the same place as the one before. They pass over the first, which
 * is the line above the tip, and take the second. The detector is late by a fixed
 * number of pixels, which the ROMs take off again.
 *
 * A real pen sees nothing where the picture is dark. This one always sees.
 */

import type { LightSensorTypeInfo } from '@/machines/machine.ts';
import { CELL_PIXELS, CYCLES_PER_LINE, FIRST_ACTIVE_LINE } from './constants.ts';

export const THOMSON_PEN: LightSensorTypeInfo = {
  id: 'thomson-pen', label: 'Light pen', kind: 'pen',
  title: 'The pen that came with the machine.', hint: 'Point at the screen, and click to press its button.',
};

/** Lines on which the detector fires. */
const SPOT_LINES = 4;
/** Frames a press lasts at the least. BASIC may look only now and then, and a
 *  click can be over before it does. */
const MIN_PRESS_FRAMES = 6;
/** Pixels from the start of the picture to where the ROMs no longer take the right
 *  border for a border, and make up a place in the picture. */
const END_X = 383;

export class LightPen {
  /** Where the tip is, in pixels from the top left of the picture, borders and
   *  all; null for away from the screen. */
  at: { readonly x: number; readonly y: number } | null = null;

  private held = false;
  private pressFrames = 0;

  /** `delay`: how late the detector is, in pixels. */
  constructor(private readonly delay: number) {}

  press(down: boolean): void {
    this.held = down;
    if (down) this.pressFrames = MIN_PRESS_FRAMES;
  }

  get pressed(): boolean { return this.held || this.pressFrames > 0; }

  release(): void {
    this.held = false;
    this.pressFrames = 0;
  }

  unplug(): void {
    this.at = null;
    this.release();
  }

  /** This frame's detections. */
  private x = 0;
  private row = 0;
  private lines = 0;

  /** A frame opens. Returns the cycle of the frame at which the detector first
   *  fires, or Infinity. */
  startFrame(): number {
    if (this.pressFrames > 0) this.pressFrames--;
    if (!this.at) return Infinity;
    this.x = this.at.x + this.delay;
    this.row = this.at.y - 1;
    this.lines = SPOT_LINES;
    if (this.x >= END_X) return Infinity;
    return (FIRST_ACTIVE_LINE + this.row) * CYCLES_PER_LINE + Math.floor(this.x / CELL_PIXELS);
  }

  /** The detector fires: tell `see` where, and return the cycles until it fires
   *  again. */
  fire(see: (x: number, row: number) => void): number {
    see(this.x, this.row++);
    return --this.lines > 0 ? CYCLES_PER_LINE : Infinity;
  }
}
