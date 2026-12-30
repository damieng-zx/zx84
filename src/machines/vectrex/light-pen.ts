/**
 * The Vectrex light pen (GCE VT 3600).
 *
 * A phototransistor and a pulse shaper on a controller plug. It has no switch:
 * held to the glass, it pulls its port's button 4 line low each time the beam
 * draws under it, and the software works out which stroke, or how far along a
 * stroke, that was. Art Master, Animaction, Melody Master and Mail Plane take it
 * in port 2, whose button 4 is also VIA CA1; Engine Analyzer takes it in port 1,
 * whose button 4 is /FIRQ. The other port keeps its controller, and its buttons
 * are the ones the software asks for.
 *
 * The falling edge and the ports are documented (the PlayVectrex light pen FAQ
 * and the cartridges' own code); the size of the spot and the length of the pulse
 * are not.
 */

import type { LightSensorTypeInfo } from '@/machines/machine.ts';

/** Radius of the spot the pen sees, in half screen widths. */
export const PEN_RADIUS = 0.03;
/** Cycles the line stays low after the last light. */
export const PEN_HOLD = 100;

const HINT = 'Point at the screen. Controller 1\'s buttons 1-4 are A S D F.';

export const VECTREX_LIGHT_PENS: readonly LightSensorTypeInfo[] = [
  {
    id: 'vectrex-pen', label: 'Light pen (port 2)', kind: 'pen', hint: HINT,
    title: 'For Art Master, Animaction, Melody Master and Mail Plane. It takes the place of the second controller.',
  },
  {
    id: 'vectrex-pen-1', label: 'Light pen (port 1)', kind: 'pen', hint: 'Point at the screen.',
    title: 'For Engine Analyzer. It takes the place of the first controller\'s button 4.',
  },
];

/** The controller (0 or 1) a `light-sensor` setting puts the pen in, or null. */
export function lightPenPort(setting: string): 0 | 1 | null {
  return setting === 'vectrex-pen' ? 1 : setting === 'vectrex-pen-1' ? 0 : null;
}

export class VectrexLightPen {
  /** The controller port it is plugged into (0 or 1), or null for none. */
  port: 0 | 1 | null = null;
  /** Held to the screen. */
  onScreen = false;
  /** Where, in half screen widths from the centre: +x right, +y up. */
  x = 0;
  y = 0;
  /** It is pulling its button 4 line low. */
  low = false;
  /** Cycles until it lets go. */
  private hold = 0;

  /** Hold it to a place on the picture (fractions from the top left), or away. */
  aim(point: { readonly x: number; readonly y: number } | null, halfHeight: number): void {
    this.onScreen = point !== null;
    if (point) {
      this.x = point.x * 2 - 1;
      this.y = (1 - point.y * 2) * halfHeight;
    }
  }

  /** One cycle with the beam at (x, y), lit or not. Returns whether the line moved. */
  step(lit: boolean, x: number, y: number): boolean {
    if (lit && this.onScreen) {
      const dx = x - this.x;
      const dy = y - this.y;
      if (dx * dx + dy * dy <= PEN_RADIUS * PEN_RADIUS) this.hold = PEN_HOLD;
    }
    const low = this.hold > 0;
    if (low) this.hold--;
    if (low === this.low) return false;
    this.low = low;
    return true;
  }

  /** Let the line go (a reset, or the pen unplugged). */
  release(): void {
    this.low = false;
    this.hold = 0;
  }
}
