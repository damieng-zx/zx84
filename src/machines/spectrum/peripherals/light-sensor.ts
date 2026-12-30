/**
 * Light guns and pens: the Magnum Light Phaser, the Cheetah Defender, the MHT
 * Gunstick and the dk'tronics light pens.
 *
 * A gun has two outputs, its trigger and a light sensor that looks at a small
 * spot of the television. The software blanks the screen when the trigger is
 * pulled, lights the targets (or the whole screen), and times how long after the
 * frame interrupt the sensor sees the beam go by.
 *
 * The guns were sold in three wirings, which is all the software can tell apart.
 * The bits and their senses are from the games' own code (Rookie, Robot Attack,
 * Missile Ground Zero and The Living Daylights for the first, Billy the Kid and
 * Jungle Warfare for the other two):
 *
 *   aux       the 128K's AUX / KEYPAD socket, on the AY's I/O port (register 14):
 *             bit 5 low = trigger pulled, bit 4 high = light
 *   ear       the tape socket, port 0xFE bit 6: high until the trigger is
 *             pulled, then low except while the sensor sees light
 *   kempston  a joystick interface, port 0x1F: bit 3 low = trigger pulled,
 *             bit 4 high = light, every other bit low
 *
 * The Gunstick (Spain, 1988) is a gun on a joystick plug, so it speaks through the
 * joystick's lines: down = light and fire = trigger. From Target Plus (CBA8), Mike
 * Gunner (DD82), Solo (795A) and Shooting Range (E154):
 *
 *   gunstick-sinclair  port 0xEFFE: bit 2 low = light, bit 0 low = trigger
 *   gunstick-kempston  port 0x1F: bit 2 high = light, bit 4 high = trigger
 *
 * A pen has the light sensor alone: the software polls it once a scan line from
 * the top of the picture, and a key on the keyboard does the picking. dk'tronics
 * sold two, and the bits are from the programs that came with them:
 *
 *   pen-port  the later box on the expansion port (software v4.0 and v4.1):
 *             port 0x3F, bit 0 low = light
 *   pen-ear   the first one, a box with a timing knob in the EAR socket (the
 *             MK2/3 software): port 0xFE bit 6, low = light
 *
 * This class is the thing in the player's hand: which one is plugged in, where it
 * points and whether a trigger is pulled. What the sensor sees depends on the
 * beam, so `Spectrum.sensorSeesLight` works that out when a port is read.
 */

import type { LightSensorTypeInfo } from '@/machines/machine.ts';
import { GUNSTICK_PULL_FRAMES, PointedSensor } from '@/machines/shared/pointed-sensor.ts';
import { is128kClass, isTimexClass, type SpectrumModel } from '@/machines/spectrum/models.ts';

export type LightSensorWiring = 'aux' | 'ear' | 'kempston' | 'pen-port' | 'pen-ear'
  | 'gunstick-sinclair' | 'gunstick-kempston';

/** The guns and pens by `light-sensor` setting value. */
const WIRINGS: Readonly<Record<string, LightSensorWiring>> = {
  'magnum-aux': 'aux',
  'magnum-ear': 'ear',
  'defender': 'kempston',
  'gunstick-sinclair': 'gunstick-sinclair',
  'gunstick-kempston': 'gunstick-kempston',
  'dktronics-port': 'pen-port',
  'dktronics-ear': 'pen-ear',
};

const HINT = 'Point at the screen and click to fire.';
const PEN_HINT = 'Point at the screen, then press a key to pick.';

/** The guns and pens that can be plugged into `model`, for the Peripherals pane. */
export function lightSensorTypesFor(model: SpectrumModel): LightSensorTypeInfo[] {
  // The Timex board decodes only its own ports, and has no AUX socket.
  if (isTimexClass(model)) return [];
  const tape: LightSensorTypeInfo = {
    id: 'magnum-ear', label: 'Magnum (tape)',
    kind: 'gun', hint: HINT,
    title: 'Magnum Light Phaser for the 48K, read as the tape signal. It gives way while a tape plays.',
  };
  const defender: LightSensorTypeInfo = {
    id: 'defender', label: 'Defender',
    kind: 'gun', hint: HINT,
    title: 'Cheetah Defender for the 48K, on the Kempston joystick port. It takes the place of a Kempston joystick.',
  };
  const gunstick: LightSensorTypeInfo[] = [{
    id: 'gunstick-sinclair', label: 'Gunstick (Sinclair)',
    kind: 'gun', hint: HINT,
    title: 'MHT Gunstick on a Sinclair joystick port, or the socket on a +2 or +3. Every Gunstick game knows this one.',
  }, {
    id: 'gunstick-kempston', label: 'Gunstick (Kempston)',
    kind: 'gun', hint: HINT,
    title: 'MHT Gunstick on a Kempston interface, for the few games that ask for it. It takes the place of a Kempston joystick.',
  }];
  const pens: LightSensorTypeInfo[] = [{
    id: 'dktronics-port', label: "dk'tronics pen (edge)",
    kind: 'pen', hint: PEN_HINT,
    title: "The later dk'tronics light pen, on the expansion port, for its version 4 software.",
  }, {
    id: 'dktronics-ear', label: "dk'tronics pen (EAR)",
    kind: 'pen', hint: PEN_HINT,
    title: "The first dk'tronics light pen, in the EAR socket, for the MK2/3 software. It gives way while a tape plays.",
  }];
  if (!is128kClass(model)) return [tape, defender, ...gunstick, ...pens];
  return [{
    id: 'magnum-aux', label: 'Magnum (AUX)',
    kind: 'gun', hint: HINT,
    title: 'Magnum Light Phaser for the 128K, +2 and +3, on the AUX / keypad socket. The Cheetah Defender for those models plugs in here too.',
  }, tape, defender, ...gunstick, ...pens];
}

/** The wiring a `light-sensor` setting names, or null for none (or for one this
 *  model has nowhere to plug in). */
export function lightSensorWiring(setting: string, model: SpectrumModel): LightSensorWiring | null {
  return lightSensorTypesFor(model).some(t => t.id === setting) ? WIRINGS[setting] : null;
}

/** What a sensor sees and how fast it answers. */
export interface SensorOptics {
  /** How far from the aim point it sees, in pixels each way. */
  readonly halfWidth: number;
  readonly halfHeight: number;
  /** Scan lines from the beam passing to the light bit changing. */
  readonly delayLines: number;
  /** Scan lines the light bit stays changed after the last of the light. */
  readonly holdLines: number;
  /** A line of the spot counts as light when more than this share of it is lit. */
  readonly litShare: number;
}

/** The guns. The width is an assumption: the software tells targets apart by
 *  character cells or more. The height has a floor. Missile Ground Zero finds the
 *  column by lighting a block a scan line for eight lines from the first light it
 *  sees, so the sensor has to see that many lines or it misses the right-hand
 *  columns. The delay (about 0.2 ms) is from the same game, which turns the pass
 *  that sees light into a column with this much taken off (F9BD: lit on pass
 *  E = 8, column 0 when seen at E = 5): the columns come out right for 3 lines and
 *  for no other whole number. */
const GUN_OPTICS: SensorOptics = { halfWidth: 3, halfHeight: 5, delayLines: 3, holdLines: 1, litShare: 0.5 };

/** The Gunstick. Target Plus (CBA1) wants more than 40 looks out of 1400, 69 T
 *  apart, to find the light bit on: 12 scan lines and more. How long it stays on past
 *  that is an assumption. Shooting Range (9B31) lights one character square after
 *  another as the beam gets to it and looks twice, about 28 columns apart. It names
 *  the right square only if the light bit changes between 6 and 20 columns after the
 *  beam has passed. */
const GUNSTICK_OPTICS: SensorOptics = { halfWidth: 3, halfHeight: 5, delayLines: 0.25, holdLines: 16, litShare: 0.5 };

/** The pens, set so that their own software finds the place they point at with the
 *  calibration it was sold with (USR 62564 in v4.0, F85E in MK2/3). To find the
 *  column it narrows a lit strip until the light goes, and takes off 3 pixels: any
 *  light in the 7-pixel spot is enough. The first pen answers 18 lines late, which
 *  is where the knob on its box has to be for the MK2/3 software. */
const PEN_PORT_OPTICS: SensorOptics = { halfWidth: 3, halfHeight: 3, delayLines: 0, holdLines: 1, litShare: 0 };
const PEN_EAR_OPTICS: SensorOptics = { ...PEN_PORT_OPTICS, delayLines: 18 };

export class LightSensor extends PointedSensor {
  /** What is plugged in and where, or null for nothing. A user setting, not machine
   *  state, so a reset leaves it. */
  wiring: LightSensorWiring | null = null;

  protected override get minPullFrames(): number {
    return this.wiring === 'gunstick-sinclair' || this.wiring === 'gunstick-kempston'
      ? GUNSTICK_PULL_FRAMES : super.minPullFrames;
  }

  get optics(): SensorOptics {
    switch (this.wiring) {
      case 'pen-port': return PEN_PORT_OPTICS;
      case 'pen-ear': return PEN_EAR_OPTICS;
      case 'gunstick-sinclair': case 'gunstick-kempston': return GUNSTICK_OPTICS;
      default: return GUN_OPTICS;
    }
  }

  /** The AY I/O port's pins with the gun on them. The lines it does not drive
   *  are pulled up. */
  auxPins(light: boolean): number {
    return 0xCF | (this.triggerPulled ? 0 : 0x20) | (light ? 0x10 : 0);
  }

  /** The tape input (0 or 1). */
  earLevel(light: boolean): number {
    if (this.wiring === 'pen-ear') return light ? 0 : 1;
    return !this.triggerPulled || light ? 1 : 0;
  }

  /** The bits the Gunstick pulls low on the keyboard half-row (6 to 0) that a
   *  Sinclair joystick shares. */
  sinclairBits(light: boolean): number {
    return (this.triggerPulled ? 0x01 : 0) | (light ? 0x04 : 0);
  }

  /** The joystick port. */
  kempstonByte(light: boolean): number {
    if (this.wiring === 'gunstick-kempston') return (this.triggerPulled ? 0x10 : 0) | (light ? 0x04 : 0);
    return (this.triggerPulled ? 0 : 0x08) | (light ? 0x10 : 0);
  }

  /** The expansion-port pen's byte. The software looks at bit 0 alone; the rest
   *  are taken to be pulled up. */
  penByte(light: boolean): number {
    return light ? 0xFE : 0xFF;
  }
}
