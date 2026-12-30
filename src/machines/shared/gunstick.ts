/**
 * The MHT Gunstick (Spain, 1988) on a machine that draws its picture a scan line at
 * a time: the CPC and the MSX. It has a joystick plug and speaks through two of the
 * joystick's lines, both low when on: DOWN is the light and the fire button is the
 * trigger. (The Spectrum's is in machines/spectrum/peripherals/light-sensor.ts,
 * where the light can be told to the character.)
 */

import type { LightSensorTypeInfo } from '@/machines/machine.ts';
import { GUNSTICK_PULL_FRAMES, PointedSensor, isBright } from '@/machines/shared/pointed-sensor.ts';

/** The `light-sensor` setting value that plugs it in. */
export const GUNSTICK_ID: string = 'gunstick';

/** Scan lines above and below the aim that the gun sees. */
const HALF_HEIGHT = 5;

/** Scan lines the light line stays low after the last of the light. Target Plus
 *  wants 12 and more on the Spectrum; the rest is an assumption. */
const HOLD_LINES = 16;

/** The pane entry, for a gun in the socket named. */
export function gunstickType(socket: string): LightSensorTypeInfo {
  return {
    id: GUNSTICK_ID, label: 'Gunstick', kind: 'gun',
    hint: 'Point at the screen and click to fire.',
    title: `MHT Gunstick in ${socket}. It takes the place of a joystick there.`,
  };
}

export class Gunstick extends PointedSensor {
  /** Plugged in (a user setting). */
  fitted = false;

  protected override get minPullFrames(): number { return GUNSTICK_PULL_FRAMES; }

  /**
   * Whether the light line is low now.
   *
   * @param pixels    the frame buffer the machine is drawing into
   * @param drawnRow  the last row of it the beam has drawn this frame (-1 for none)
   * @param halfWidth buffer pixels to each side of the aim that the gun sees
   */
  seesLight(pixels: Uint32Array, width: number, height: number, drawnRow: number, halfWidth: number): boolean {
    if (!this.onScreen) return false;
    const aimX = Math.floor(this.aimX * width);
    const aimY = Math.floor(this.aimY * height);
    const left = Math.max(0, aimX - halfWidth);
    const right = Math.min(width - 1, aimX + halfWidth);
    const top = Math.max(0, aimY - HALF_HEIGHT, drawnRow - HOLD_LINES + 1);
    const bottom = Math.min(height - 1, aimY + HALF_HEIGHT, drawnRow);
    for (let y = top; y <= bottom; y++) {
      let lit = 0;
      for (let x = left; x <= right; x++) if (isBright(pixels[y * width + x])) lit++;
      if (lit * 2 > right - left + 1) return true;
    }
    return false;
  }
}
