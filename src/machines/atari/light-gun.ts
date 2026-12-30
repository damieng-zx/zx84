/**
 * The light gun and light pen of the Atari computers: the XG-1 (1987, sold with the
 * XEGS and its Bug Hunt) and the CX-75 pen (1984, sold with AtariGraphics). Both
 * have a joystick plug and pull the port's trigger line low as the beam passes the
 * spot they see. ANTIC latches the beam's position on that edge (PENH and PENV).
 * The gun's trigger, or the pen's switch, is the line a joystick uses for up.
 *
 * The delay between the beam and the latch is the sensor's own, and software takes
 * it off again:
 *
 * - XG-1: Analog Computing 75 (August 1989, "Use Atari Lightgun in your Programs")
 *   measured PENH 90 at the left edge of the playfield, which is colour clock 48,
 *   and PENV 17 at its top line, where VCOUNT is 16. Bug Hunt, Barnyard Blaster
 *   and Crossbow subtract 44, 41 and 46 for the same 42.
 * - CX-75: Atari's own figures put a white pixel at colour clock $80 at PENH $96 to
 *   $9C.
 */

import type { LightSensorTypeInfo } from '@/machines/machine.ts';
import { PointedSensor, SENSOR_LUMA } from '@/machines/shared/pointed-sensor.ts';

/** Colour clocks in a line: PENH counts to 227 and starts again. */
const LINE_CLOCKS = 228;

interface AtariSensor {
  /** Colour clocks from the beam passing the aim to the latch. */
  readonly delay: number;
  /** Scan lines above and below the aim that it sees. Each one latches, so the
   *  last of them is the one left to read. */
  readonly halfHeight: number;
  /** Picture pixels to each side of the aim that it sees. */
  readonly halfWidth: number;
  /** How many of those have to be bright. The gun wants a bright area (the
   *  article: "your screens must be bright"), a pen touches a single pixel. */
  readonly litPixels: number;
  /** The least luminance (0-255) a pixel is bright at. AtariGraphics draws on a blue
   *  screen (colour $74), so the pen sold with it sees that; the gun games all
   *  flash the screen white. */
  readonly leastLuma: number;
  /** The switch line at rest: the gun's trigger opens a contact, the pen's switch
   *  closes one. */
  readonly restLine: 0 | 1;
}

const SENSORS: Readonly<Partial<Record<string, AtariSensor>>> = {
  xg1: { delay: 42, halfHeight: 2, halfWidth: 4, litPixels: 5, leastLuma: SENSOR_LUMA, restLine: 0 },
  cx75: { delay: 25, halfHeight: 1, halfWidth: 3, litPixels: 1, leastLuma: 40, restLine: 1 },
};

/** The pane entries, for the joystick port named (1-4). */
export function atariLightSensorTypes(port: number): readonly LightSensorTypeInfo[] {
  return [
    {
      id: 'xg1', label: 'XG-1 light gun', kind: 'gun',
      hint: 'Point at the screen and click to fire.',
      title: `Atari XG-1 in joystick port ${port}. It takes the place of a joystick there.`,
    },
    {
      id: 'cx75', label: 'CX-75 light pen', kind: 'pen',
      hint: 'Touch the screen with the pointer. Click to press the switch.',
      title: `Atari CX-75 in joystick port ${port}. It takes the place of a joystick there.`,
    },
  ];
}

export class AtariLightGun extends PointedSensor {
  private sensor: AtariSensor | null = null;

  /** Where the last latch fell: PENH, and the line it was on. */
  clock = 0;
  line = 0;

  /** Plug in what the `light-sensor` setting names, or nothing. */
  fit(id: string): void { this.sensor = SENSORS[id] ?? null; }

  get fitted(): boolean { return this.sensor !== null; }

  /** The port's four direction lines: the switch is on the first of them. */
  get stickLines(): number {
    const rest = this.sensor?.restLine ?? 1;
    return 0x0E | (this.triggerPulled ? rest ^ 1 : rest);
  }

  /**
   * Whether the beam lit the sensor on a line just drawn; `clock` and `line` then
   * say where it latches.
   *
   * @param row       the picture row (0 is the top one)
   * @param width     the picture's size in pixels, two to a colour clock
   * @param line      ANTIC's number for the row's scan line
   * @param firstClock the colour clock of the picture's left edge
   * @param litPixels how many pixels of a row, from one x to another, have at least
   *                  a luminance
   */
  latches(row: number, width: number, height: number, line: number, firstClock: number,
    litPixels: (row: number, left: number, right: number, least: number) => number): boolean {
    const s = this.sensor;
    if (s === null || !this.onScreen) return false;
    const aimY = Math.floor(this.aimY * height);
    if (row < aimY - s.halfHeight || row > aimY + s.halfHeight) return false;
    const aimX = Math.floor(this.aimX * width);
    const left = Math.max(0, aimX - s.halfWidth);
    const right = Math.min(width - 1, aimX + s.halfWidth);
    if (litPixels(row, left, right, s.leastLuma) < s.litPixels) return false;
    const clock = firstClock + (aimX >> 1) + s.delay;
    this.clock = clock % LINE_CLOCKS;
    this.line = clock >= LINE_CLOCKS ? line + 1 : line;
    return true;
  }
}
