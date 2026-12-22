/**
 * The Vectrex analogue board, against the wiring in the repair manual and the
 * GCE programmer's notes (plan §1, §4.1):
 *
 *   - port A is the DAC, signed, $80 most negative; it always drives X;
 *   - PB0 = mux inhibit (0 = sample), PB1-2 = channel (0 Y, 1 offset, 2 Z,
 *     3 sound), PB7 = /RAMP, CA2 = /ZERO, CB2 = /BLANK (lit while high);
 *   - X integrates DAC - offset, Y integrates Y S/H - offset;
 *   - the comparator on PB5 is "selected pot above the DAC".
 *
 * Most tests use zero delays, an instant S/H and a linear gun (intensity
 * Z / 127) so each checks one rule; the delay and gun-curve tests use the
 * defaults.
 */

import { describe, expect, it } from 'vitest';
import { brightness, DEFAULT_ANALOG_TUNING, VectrexAnalog, type AnalogTuning } from '@/machines/vectrex/analog.ts';
import { createVectorFrame, VECTOR_SEGMENT_FLOATS } from '@/display/vector-frame.ts';

const IMMEDIATE: AnalogTuning = {
  ...DEFAULT_ANALOG_TUNING,
  rampOnDelay: 0, rampOffDelay: 0, dacXDelay: 0, shDelay: 0, zeroDelay: 0, blankDelay: 0,
  shRate: 1,
  zCutoff: 0, zGamma: 1,
};

// Port B values. PB0 = 1 inhibits the mux; PB7 = 0 runs the ramp.
const HOLD_RAMP = 0x01;      // mux off, ramp on
const HOLD_STILL = 0x81;     // mux off, ramp off
const SAMPLE = (ch: number, ramp: boolean) => ((ch & 3) << 1) | (ramp ? 0 : 0x80);

function board(tuning: AnalogTuning = IMMEDIATE, portA = 0, portB = HOLD_STILL) {
  const a = new VectrexAnalog(tuning);
  a.reset(portA, portB, true, false);
  const frame = createVectorFrame(1024, 30000, 1_500_000);
  let t = 0;
  const run = (n: number, portA: number, portB: number, ca2 = true, cb2 = false) => {
    for (let i = 0; i < n; i++) a.step(portA, portB, ca2, cb2, frame, t++);
  };
  const end = () => a.endFrame(frame, t);
  return { a, frame, run, end };
}

function seg(frame: ReturnType<typeof createVectorFrame>, n: number) {
  const s = frame.segments.subarray(n * VECTOR_SEGMENT_FLOATS, (n + 1) * VECTOR_SEGMENT_FLOATS);
  return { x0: s[0], y0: s[1], x1: s[2], y1: s[3], intensity: s[4], tStart: s[5], tEnd: s[6] };
}

describe('Vectrex analogue board', () => {
  it('reads port A as signed: $80 is -128, $7F is +127', () => {
    const b = board();
    b.run(10, 0x80, HOLD_RAMP);
    expect(b.a.x).toBe(-1280);
    const c = board();
    c.run(10, 0x7F, HOLD_RAMP);
    expect(c.a.x).toBe(1270);
  });

  it('drives X from the DAC with the mux inhibited, while Y holds still', () => {
    const b = board();
    b.run(5, 0x40, HOLD_RAMP);
    expect(b.a.x).toBe(5 * 64);
    expect(b.a.y).toBe(0);
  });

  it('moves Y only through its sample-and-hold', () => {
    const b = board();
    b.run(1, 0x20, SAMPLE(0, false)); // sample Y = 32, ramp off
    expect(b.a.ySH).toBe(32);
    expect(b.a.y).toBe(0);
    b.run(4, 0x00, HOLD_RAMP);        // DAC 0 on X, Y from its S/H
    expect(b.a.y).toBe(4 * 32);
    expect(b.a.x).toBe(0);
  });

  it('holds the S/Hs while the mux is inhibited (PB0 = 1)', () => {
    const b = board();
    b.run(1, 0x30, SAMPLE(0, false));
    b.run(10, 0x99, HOLD_STILL);
    expect(b.a.ySH).toBe(0x30);
  });

  it('subtracts the zero-reference S/H from both integrators', () => {
    const b = board();
    b.run(1, 10, SAMPLE(1, false));   // offset = 10
    expect(b.a.offsetSH).toBe(10);
    b.run(3, 10, HOLD_RAMP);          // X: 10 - 10; Y: 0 - 10
    expect(b.a.x).toBe(0);
    expect(b.a.y).toBe(-30);
  });

  it('settles a selected S/H 70% of the way each cycle by default', () => {
    const b = board({ ...IMMEDIATE, shRate: DEFAULT_ANALOG_TUNING.shRate });
    b.run(1, 100, SAMPLE(0, false));
    expect(b.a.ySH).toBeCloseTo(70, 10);
    b.run(5, 100, SAMPLE(0, false));
    // 1 - 0.3^6 of the way after six cycles: within 0.1%.
    expect(b.a.ySH).toBeCloseTo(100 * (1 - 0.3 ** 6), 10);
    expect(100 - b.a.ySH).toBeLessThan(0.1);
  });

  it('pulls both integrators back toward the origin while ZERO (CA2) is low', () => {
    const b = board();
    b.run(10, 100, HOLD_RAMP);
    b.run(1, 0, SAMPLE(0, false));
    b.run(1, 0, HOLD_RAMP);
    expect(b.a.x).toBe(1000);
    expect(b.a.y).toBe(0);
    b.run(1, 100, HOLD_RAMP, false);  // ZERO wins over a running ramp
    expect(b.a.x).toBeCloseTo(1000 * (1 - IMMEDIATE.zeroRate), 10);
    b.run(60, 100, HOLD_RAMP, false);
    expect(Math.abs(b.a.x)).toBeLessThan(0.01);
  });

  it('starts the integrators rampOnDelay cycles after PB7 falls', () => {
    // Port A steady since reset, so the X delay plays no part.
    const b = board(DEFAULT_ANALOG_TUNING, 0x10, HOLD_STILL);
    b.run(DEFAULT_ANALOG_TUNING.rampOnDelay, 0x10, HOLD_RAMP);
    expect(b.a.x).toBe(0);
    b.run(1, 0x10, HOLD_RAMP);
    expect(b.a.x).toBe(16);
  });

  it('stops the integrators rampOffDelay cycles after PB7 rises', () => {
    const b = board(DEFAULT_ANALOG_TUNING, 0x10, HOLD_STILL);
    b.run(40, 0x10, HOLD_RAMP);
    const before = b.a.x;
    b.run(DEFAULT_ANALOG_TUNING.rampOffDelay, 0x10, HOLD_STILL);
    expect(b.a.x).toBe(before + 16 * DEFAULT_ANALOG_TUNING.rampOffDelay);
    b.run(5, 0x10, HOLD_STILL);
    expect(b.a.x).toBe(before + 16 * DEFAULT_ANALOG_TUNING.rampOffDelay);
  });

  it('feeds X the port-A value from dacXDelay cycles ago', () => {
    const b = board(DEFAULT_ANALOG_TUNING, 0x00, HOLD_STILL);
    b.run(DEFAULT_ANALOG_TUNING.rampOnDelay, 0x00, HOLD_RAMP); // ramp now running at DAC 0
    b.run(DEFAULT_ANALOG_TUNING.dacXDelay, 0x08, HOLD_RAMP);   // new DAC not yet at X
    expect(b.a.x).toBe(0);
    b.run(1, 0x08, HOLD_RAMP);
    expect(b.a.x).toBe(8);
  });

  it('draws one segment for a lit constant-velocity ramp, with its dwell and Z', () => {
    const b = board();
    b.run(1, 64, SAMPLE(2, false));   // Z = 64
    b.run(1, 0, SAMPLE(0, false));    // Y = 0
    b.run(100, 50, HOLD_RAMP, true, true);
    b.end();
    expect(b.frame.count).toBe(1);
    const s = seg(b.frame, 0);
    const k = 1 / IMMEDIATE.unitsPerHalfWidth;
    expect(s.x0).toBe(0);
    expect(s.x1).toBeCloseTo(5000 * k, 6);
    expect(s.y1).toBe(0);
    expect(s.intensity).toBeCloseTo(64 / 127, 6);
    expect(s.tEnd - s.tStart).toBe(100);
  });

  it('draws a dot (no length, full dwell) when lit with the ramp stopped', () => {
    const b = board();
    b.run(1, 127, SAMPLE(2, false));
    b.run(50, 0, HOLD_STILL, true, true);
    b.end();
    expect(b.frame.count).toBe(1);
    const s = seg(b.frame, 0);
    expect(s.x1 - s.x0).toBe(0);
    expect(s.y1 - s.y0).toBe(0);
    expect(s.tEnd - s.tStart).toBe(50);
    expect(s.intensity).toBe(1);
  });

  it('draws nothing while BLANK (CB2) is low or Z is not 1..127', () => {
    const blanked = board();
    blanked.run(1, 100, SAMPLE(2, false));
    blanked.run(50, 40, HOLD_RAMP, true, false);
    blanked.end();
    expect(blanked.frame.count).toBe(0);

    const negativeZ = board();
    negativeZ.run(1, 0xC0, SAMPLE(2, false)); // Z = -64: dark
    negativeZ.run(50, 40, HOLD_RAMP, true, true);
    negativeZ.end();
    expect(negativeZ.frame.count).toBe(0);
  });

  it('splits the path where the velocity changes', () => {
    const b = board();
    b.run(1, 100, SAMPLE(2, false));
    b.run(10, 20, HOLD_RAMP, true, true);
    b.run(10, 0xEC, HOLD_RAMP, true, true); // -20: back again
    b.end();
    expect(b.frame.count).toBe(2);
    const first = seg(b.frame, 0);
    const second = seg(b.frame, 1);
    expect(first.x1).toBe(second.x0);
    expect(second.x1).toBeCloseTo(0, 10);
    expect(first.tEnd).toBe(second.tStart);
  });

  it('reports the selected pot above the DAC on the comparator', () => {
    const b = board();
    b.a.pots[1] = 50;                  // pot 1Y, mux channel 1
    b.run(1, 40, SAMPLE(1, false));
    expect(b.a.comparator).toBe(true);
    b.run(1, 60, SAMPLE(1, false));
    expect(b.a.comparator).toBe(false);
    b.run(1, 0xF0, SAMPLE(2, false)); // pot 2X = 0 against -16
    expect(b.a.comparator).toBe(true);
  });

  it('routes mux channel 3 to the speaker, not to an S/H', () => {
    const b = board();
    b.run(1, 0x90, SAMPLE(3, false));
    expect(b.a.soundLevel).toBe(-112);
    expect(b.a.ySH).toBe(0);
    expect(b.a.offsetSH).toBe(0);
    expect(b.a.zSH).toBe(0);
  });
});

describe('Vectrex gun curve', () => {
  it('is dark up to the cutoff, a power law above it, and 1 at Z = 127', () => {
    const tu: AnalogTuning = { ...IMMEDIATE, zCutoff: 27, zGamma: 2 };
    expect(brightness(0, tu)).toBe(0);
    expect(brightness(27, tu)).toBe(0);
    expect(brightness(77, tu)).toBeCloseTo(0.25, 12);   // (50 / 100)^2
    expect(brightness(127, tu)).toBe(1);
  });

  it('draws nothing for a lit beam at or below the cutoff', () => {
    const b = board({ ...IMMEDIATE, zCutoff: 40 });
    b.run(1, 40, SAMPLE(2, false));
    b.run(50, 20, HOLD_RAMP, true, true);
    b.end();
    expect(b.frame.count).toBe(0);
  });

  it('by default, like the tube: Z $10 draws nothing, $20 draws', () => {
    // Vectrex_EMU's brightness cart on real hardware: neither the bar nor the
    // dot at $10 shows; both show at $20.
    for (const [z, lit] of [[0x10, false], [0x20, true]] as const) {
      const b = board({ ...DEFAULT_ANALOG_TUNING, rampOnDelay: 0, rampOffDelay: 0, dacXDelay: 0, shDelay: 0, shRate: 1 });
      b.run(1, z, SAMPLE(2, false));
      b.run(50, 20, HOLD_RAMP, true, true);
      b.end();
      expect(b.frame.count > 0).toBe(lit);
    }
  });
});
