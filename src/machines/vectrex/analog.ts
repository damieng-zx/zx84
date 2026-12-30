/**
 * The Vectrex's analogue board (plan §4.1): DAC, 4052 mux, sample-and-holds,
 * the X/Y integrators, ZERO, BLANK and the joystick comparator.
 *
 * It is stepped once per CPU cycle with the VIA's pin levels after that
 * cycle's tick, and turns them into the beam's path as segments (see
 * `@/display/vector-frame.ts`).
 *
 * The wiring, from the repair manual and the GCE programmer's notes:
 *
 *   - Port A feeds the MC1408 DAC, signed ($80 most negative). The DAC
 *     always drives the X integrator's input, and through the X half of the
 *     4052 it can be sampled into one S/H: 0 = Y, 1 = zero reference
 *     (offset), 2 = Z (brightness), 3 = sound (no S/H; the speaker).
 *   - PB0 is the mux inhibit (0 = the selected channel follows the DAC),
 *     PB1-2 the channel, PB7 /RAMP (integrators run while low), CA2 /ZERO
 *     (low shorts the integrators back to the origin), CB2 /BLANK (beam on
 *     while high).
 *   - Velocity: X integrates DAC - offset, Y integrates Y S/H - offset.
 *   - The Y half of the 4052 routes pot 1X, 1Y, 2X or 2Y to the comparator,
 *     whose output (pot > DAC) reads on PB5.
 *
 * Each signal reaches the board some cycles after the VIA changes it; the
 * measured delays differ by source (the plan's table), so all of them live
 * in AnalogTuning. A signal's delayed level is read back from a 32-cycle
 * history ring, so a delay is any whole number of cycles up to 31.
 *
 * Brightness is the Z S/H, lit for 1..127; negative values are dark. The
 * gun turns Z into beam current through `brightness()`: nothing up to a
 * cutoff, then a power law (see `zCutoff`).
 */

import { pushSegment, type VectorFrame } from '@/display/vector-frame.ts';

export interface AnalogTuning {
  /** Cycles from PB7 falling to the integrators starting. */
  rampOnDelay: number;
  /** Cycles from PB7 rising to the integrators stopping. */
  rampOffDelay: number;
  /** Cycles from a port-A change to the X integrator's input. */
  dacXDelay: number;
  /** Cycles from a port-A or mux (PB0-2) change to the S/Hs. */
  shDelay: number;
  /** Cycles from CA2 to the integrators' reset switch. */
  zeroDelay: number;
  /** Cycles from CB2 to the beam turning on or off. */
  blankDelay: number;
  /** Fraction of the gap to the DAC an S/H closes each cycle it is selected. */
  shRate: number;
  /** Fraction of each integrator discharged per cycle while ZERO is low. */
  zeroRate: number;
  /** Integrator drift per cycle, in DAC units, X and Y. */
  driftX: number;
  driftY: number;
  /** Integrator units (DAC value × cycles) from the centre to the screen's
   *  left or right edge. */
  unitsPerHalfWidth: number;
  /** The gun's cutoff: Z at or below it draws nothing. */
  zCutoff: number;
  /** Beam current above the cutoff grows as ((Z - cutoff) / (127 - cutoff))^zGamma. */
  zGamma: number;
}

/** Defaults: the ramp, X and S/H delays follow Vectrex_EMU's hardware
 *  measurements (ramp 12, X 15, S/H 14), and ZERO is about 6 cycles quicker
 *  than the ramp, as in VIDE.
 *
 *  BLANK is immediate. Calibrated on Clean Sweep, which draws its maze as
 *  long ramps with the walls cut out by shift-register patterns. A
 *  horizontal wall's ends therefore sit at (BLANK delay - ramp delay) × the
 *  sweep speed from where the vertical walls meet them. With BLANK 12 the
 *  maze missed by 12 cycles' travel (about 20 px); with BLANK 0 every corner
 *  closes and the BIOS logo text centres in its frame.
 *
 *  The gun curve (cutoff $14, gamma 2.3) is fitted to Vectrex_EMU's
 *  brightness cart and its owner's photo: bars of equal length and speed at
 *  Z $02..$7F, and a dot under each. On the tube the bars show from $20 (very
 *  faint), the dots clearly from $20 with a trace at $18, and the photo's
 *  $30 / $38 bars peak at 0.37 / 0.64 of the $40 one; this curve gives 0.38 /
 *  0.61 through the raster's tone map. */
export const DEFAULT_ANALOG_TUNING: AnalogTuning = {
  rampOnDelay: 12,
  rampOffDelay: 12,
  dacXDelay: 15,
  shDelay: 14,
  zeroDelay: 6,
  blankDelay: 0,
  shRate: 0.7,
  zeroRate: 0.3,
  driftX: 0,
  driftY: 0,
  unitsPerHalfWidth: 16500,
  zCutoff: 0x14,
  zGamma: 2.3,
};

const RING = 32;
const MASK = RING - 1;
/** Integrators saturate on their rails well outside the screen. */
const RAIL = 3;

/** The gun's beam current for Z 0..127, 0..1 (1 at Z = 127). */
export function brightness(z: number, tuning: AnalogTuning): number {
  const c = tuning.zCutoff;
  if (z <= c) return 0;
  return Math.pow((Math.min(z, 127) - c) / (127 - c), tuning.zGamma);
}

function signed8(v: number): number { return v & 0x80 ? (v & 0xFF) - 256 : v & 0xFF; }

export class VectrexAnalog {
  tuning: AnalogTuning;

  // VIA pin histories, indexed by cycle & MASK.
  private readonly ringA = new Uint8Array(RING);
  private readonly ringB = new Uint8Array(RING);
  private readonly ringCa2 = new Uint8Array(RING);
  private readonly ringCb2 = new Uint8Array(RING);
  /** Cycles stepped since reset. */
  private t = 0;

  /** Integrators, in DAC × cycle units; +x right, +y up. */
  x = 0;
  y = 0;
  /** Sample-and-holds, in DAC units. */
  ySH = 0;
  offsetSH = 0;
  zSH = 0;
  /** The beam is drawing this cycle: unblanked, and above the gun's cutoff. */
  lit = false;
  /** The DAC level while the mux routes it to the speaker (channel 3). */
  soundLevel = 0;
  /** Pots on the Y half of the mux, signed like the DAC: 1X, 1Y, 2X, 2Y. */
  readonly pots = new Int16Array(4);
  /** Comparator output: the selected pot above the DAC. */
  comparator = false;

  // The open segment.
  private segOpen = false;
  private segX = 0;
  private segY = 0;
  private segT = 0;
  private segVX = 0;
  private segVY = 0;
  private segZ = 0;
  /** True while the integrators are being reset: the path curves, so every
   *  lit cycle is its own segment. */
  private segCurved = false;
  /** brightness() for each Z, from the tuning. */
  private readonly zLevel = new Float32Array(128);

  constructor(tuning: AnalogTuning = DEFAULT_ANALOG_TUNING) {
    this.tuning = { ...tuning };
    this.retune();
  }

  /** Rebuild what depends on the tuning (call after changing it). */
  retune(): void {
    for (let z = 0; z < 128; z++) this.zLevel[z] = brightness(z, this.tuning);
  }

  reset(portA: number, portB: number, ca2: boolean, cb2: boolean): void {
    this.ringA.fill(portA & 0xFF);
    this.ringB.fill(portB & 0xFF);
    this.ringCa2.fill(ca2 ? 1 : 0);
    this.ringCb2.fill(cb2 ? 1 : 0);
    this.t = 0;
    this.x = this.y = 0;
    this.ySH = this.offsetSH = this.zSH = 0;
    this.soundLevel = 0;
    this.comparator = false;
    this.lit = false;
    this.segOpen = false;
  }

  /** The beam's intensity now, 0..127 (0 = dark). */
  private litZ(cb2: number): number {
    if (!cb2) return 0;
    const z = Math.round(this.zSH);
    return z > 0 ? (z > 127 ? 127 : z) : 0;
  }

  /**
   * One CPU cycle. The pin levels are the VIA's after this cycle's tick;
   * `frameT` is the cycle's offset in the frame (for the segment stamps).
   */
  step(portA: number, portB: number, ca2: boolean, cb2: boolean, frame: VectorFrame, frameT: number): void {
    const tu = this.tuning;
    const t = this.t;
    const i = t & MASK;
    this.ringA[i] = portA;
    this.ringB[i] = portB;
    this.ringCa2[i] = ca2 ? 1 : 0;
    this.ringCb2[i] = cb2 ? 1 : 0;
    this.t = t + 1;

    // The sample-and-holds follow the DAC through the mux.
    const muxB = this.ringB[(t - tu.shDelay) & MASK];
    const shDac = signed8(this.ringA[(t - tu.shDelay) & MASK]);
    if ((muxB & 0x01) === 0) {
      switch ((muxB >> 1) & 3) {
        case 0: this.ySH += (shDac - this.ySH) * tu.shRate; break;
        case 1: this.offsetSH += (shDac - this.offsetSH) * tu.shRate; break;
        case 2: this.zSH += (shDac - this.zSH) * tu.shRate; break;
        default: this.soundLevel = shDac; break;
      }
    }

    // The comparator sees the DAC as it is now against the selected pot.
    const sel = (portB >> 1) & 3;
    this.comparator = this.pots[sel] > signed8(portA);

    // /RAMP: on `rampOnDelay` after PB7 falls, off `rampOffDelay` after it
    // rises. A pulse shorter than the difference merges or vanishes.
    const lowOn = (this.ringB[(t - tu.rampOnDelay) & MASK] & 0x80) === 0;
    const lowOff = (this.ringB[(t - tu.rampOffDelay) & MASK] & 0x80) === 0;
    const ramp = tu.rampOffDelay >= tu.rampOnDelay ? lowOn || lowOff : lowOn && lowOff;
    const zero = this.ringCa2[(t - tu.zeroDelay) & MASK] === 0;
    const z = this.litZ(this.ringCb2[(t - tu.blankDelay) & MASK]);
    this.lit = z > tu.zCutoff;

    let vx = 0;
    let vy = 0;
    if (zero) {
      vx = -this.x * tu.zeroRate;
      vy = -this.y * tu.zeroRate;
    } else if (ramp) {
      const dacX = signed8(this.ringA[(t - tu.dacXDelay) & MASK]);
      vx = dacX - this.offsetSH;
      vy = this.ySH - this.offsetSH;
    }
    vx += tu.driftX;
    vy += tu.driftY;

    // A change of velocity or brightness ends the open segment.
    if (this.segOpen && (z !== this.segZ || vx !== this.segVX || vy !== this.segVY || zero || this.segCurved)) {
      this.closeSegment(frame, frameT);
    }
    if (!this.segOpen) {
      this.segOpen = true;
      this.segX = this.x;
      this.segY = this.y;
      this.segT = frameT;
      this.segVX = vx;
      this.segVY = vy;
      this.segZ = z;
      this.segCurved = zero;
    }

    const rail = RAIL * tu.unitsPerHalfWidth;
    const nx = this.x + vx;
    const ny = this.y + vy;
    this.x = nx > rail ? rail : nx < -rail ? -rail : nx;
    this.y = ny > rail ? rail : ny < -rail ? -rail : ny;
  }

  /** End the open segment at `frameT` (the start of the cycle not in it),
   *  recording it if the beam was lit. */
  private closeSegment(frame: VectorFrame, frameT: number): void {
    this.segOpen = false;
    const level = this.zLevel[this.segZ];
    if (level === 0 || frameT <= this.segT) return;
    const k = 1 / this.tuning.unitsPerHalfWidth;
    pushSegment(frame, this.segX * k, this.segY * k, this.x * k, this.y * k,
      level, this.segT, frameT);
  }

  /** The frame ends after `frameCycles`: close the open segment into it. The
   *  next frame's first step opens a new one at the same place. */
  endFrame(frame: VectorFrame, frameCycles: number): void {
    if (this.segOpen) this.closeSegment(frame, frameCycles);
  }
}
