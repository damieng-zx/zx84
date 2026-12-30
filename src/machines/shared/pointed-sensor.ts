/**
 * A light gun or pen in the player's hand: where it points and whether its
 * trigger is pulled. What the sensor sees, and how the software is told, belong
 * to the machine it is plugged into.
 */

/** Frames after a pull in which the software may still be polling for the shot. */
const SHOT_FRAMES = 50;

/** The least luminance (0-255, Rec. 601) a sensor takes for light: white, yellow,
 *  cyan and green pass, magenta, red, blue and black do not. An assumption: every
 *  Spectrum game tried lights its targets white. */
export const SENSOR_LUMA = 96;

/** Whether a frame buffer pixel (RGBA bytes read as a little-endian word) is
 *  bright enough for a sensor. */
export function isBright(rgba: number, least = SENSOR_LUMA): boolean {
  return 0.299 * (rgba & 0xFF) + 0.587 * ((rgba >>> 8) & 0xFF) + 0.114 * ((rgba >>> 16) & 0xFF) >= least;
}

/** The least pull of a Gunstick. Solo and Guillermo Tell look at the trigger once in
 *  12 frames or so, and miss a quick click at 10. At 20 Target Plus can fire twice. */
export const GUNSTICK_PULL_FRAMES = 16;

export class PointedSensor {
  /** Where it points, as fractions of the whole picture (all of the border
   *  included) from its top left; outside 0..1 when it points away from the screen. */
  aimX = -1;
  aimY = -1;

  /** Frames a trigger pull lasts at the least. The games look at the trigger once a
   *  frame, or once a pass of their own slower loop, and a tap on a touch screen can
   *  be over sooner than that. */
  protected get minPullFrames(): number { return 6; }

  /** The part of the picture on show, in the same fractions. */
  private readonly shown = { x: 0, y: 0, width: 1, height: 1 };

  private held = false;
  private pullFrames = 0;
  private shotFrames = 0;

  /** Point it at a place on the picture shown, or away from it (null). */
  aim(point: { readonly x: number; readonly y: number } | null): void {
    this.aimX = point === null ? -1 : this.shown.x + point.x * this.shown.width;
    this.aimY = point === null ? -1 : this.shown.y + point.y * this.shown.height;
  }

  /** The machine draws a `width` by `height` picture and shows it with `cropX` and
   *  `cropY` pixels of border off each side. */
  crop(cropX: number, cropY: number, width: number, height: number): void {
    this.shown.x = cropX / width;
    this.shown.y = cropY / height;
    this.shown.width = 1 - 2 * this.shown.x;
    this.shown.height = 1 - 2 * this.shown.y;
  }

  get onScreen(): boolean {
    return this.aimX >= 0 && this.aimX < 1 && this.aimY >= 0 && this.aimY < 1;
  }

  setTrigger(pulled: boolean): void {
    this.held = pulled;
    if (!pulled) return;
    this.pullFrames = this.minPullFrames;
    this.shotFrames = SHOT_FRAMES;
  }

  get triggerPulled(): boolean { return this.held || this.pullFrames > 0; }

  /** True from a pull until the software has had time to look for the shot. */
  get shooting(): boolean { return this.held || this.shotFrames > 0; }

  /** Called at the end of every frame while something is plugged in. */
  endFrame(): void {
    if (this.pullFrames > 0) this.pullFrames--;
    if (this.shotFrames > 0) this.shotFrames--;
  }

  /** What is plugged in is a user setting and the aim is the player's hand:
   *  neither resets. */
  reset(): void {
    this.held = false;
    this.pullFrames = 0;
    this.shotFrames = 0;
  }
}
