/**
 * Tape auto play/stop, from simulated streams of ULA port reads.
 *
 * Timings are worked out from the 48K ROM listing. LD-SAMPLE (05ED) is a
 * 59 T-state loop that counts B up; LD-EDGE-1 spends 358 T-states before it;
 * KEY-SCAN (028E) reads the eight half-rows 59 T-states apart through BC. Tape
 * pulses are the ROM's: pilot 2168, bits of two 855s or two 1710s.
 */

import { describe, it, expect } from 'vitest';
import { LoaderDetector } from '@/media/tape/loader-detector.ts';

const FRAME = 69888;

/** Plays reads into a detector as a Spectrum does: ends frames as the clock
 *  passes them, and acts on what the detector asks for. */
class Rig {
  readonly d = new LoaderDetector();
  /** The clock runs on across frames, as the CPU cores' do. */
  readonly cpu = { tStates: 0, b: 0 };
  private frameEnd = FRAME;
  events: string[] = [];
  ay = false;

  constructor(public playing = false) {}

  wait(t: number): void {
    this.cpu.tStates += t;
    while (this.now >= this.frameEnd) {
      this.d.onFrameEnd(FRAME, this.ay);
      this.frameEnd += FRAME;
    }
  }

  /** T-states since the rig was made. */
  get now(): number { return this.cpu.tStates; }

  read(b: number): void {
    this.cpu.b = b & 0xFF;
    const event = this.d.onULARead(this.cpu, this.playing);
    if (event === null) return;
    this.events.push(event);
    this.playing = event === 'start';
    this.d.onTapePlayStateChange();
  }

  /** Sampling loop: `passes` reads, `t` apart, B moving by `step`. */
  loop(passes: number, t: number, b: number, step: number): void {
    for (let i = 1; i <= passes; i++) {
      this.wait(t);
      this.read(b + i * step);
    }
  }

  /** Time tape pulses with a loop: `lead` T-states from each edge to the loop. */
  pulses(lengths: Iterable<number>, o: { t: number; lead: number; b: number; step: number }): void {
    let edge = this.now;
    for (const length of lengths) {
      edge += length;
      this.wait(o.lead);
      let b = o.b;
      do {
        this.wait(o.t);
        this.read(b += o.step);
      } while (this.now < edge);
    }
  }

  /** The ROM's KEY-SCAN, once a frame. */
  keyScan(frames: number): void {
    for (let f = 0; f < frames; f++) {
      let b = 0xFE;
      for (let row = 0; row < 8; row++) {
        this.read(b);
        b = ((b << 1) | (b >> 7)) & 0xFF;
        this.wait(59);
      }
      this.wait(FRAME - 8 * 59);
    }
  }
}

const ROM = { t: 59, lead: 412, b: 0xB0, step: 1 };

function* pilot(count: number): Generator<number> {
  for (let i = 0; i < count; i++) yield 2168;
}

/** Bytes as pairs of pulses, most significant bit first. */
function* data(bytes: number, zero = 855, one = 1710): Generator<number> {
  let x = 0x5A;
  for (let i = 0; i < bytes; i++) {
    x = (x * 29 + 17) & 0xFF;
    for (let bit = 7; bit >= 0; bit--) {
      const length = (x >> bit) & 1 ? one : zero;
      yield length;
      yield length;
    }
  }
}

/** A detector that has just seen the ROM load a block. */
function loaded(): Rig {
  const rig = new Rig();
  rig.loop(100, 59, 0, 1);
  rig.pulses(pilot(600), { ...ROM, b: 0x9C });
  rig.pulses(data(600), ROM);
  expect(rig.events).toEqual(['start']);
  return rig;
}

describe('starting the deck', () => {
  it('starts within 0.5 ms of the ROM loader looking for a pilot', () => {
    const rig = new Rig();
    rig.wait(1000);
    const began = rig.now;
    for (let i = 1; rig.events.length === 0 && i < 256; i++) rig.loop(1, 59, i - 1, 1);
    expect(rig.events).toEqual(['start']);
    expect(rig.now - began).toBeLessThan(1750);
    expect(rig.d.loaderActive).toBe(true);
  });

  it.each([
    ['a faster loop', 40, 0x80, 1],
    ['a slower loop', 110, 0x20, 1],
    ['a loop counting down', 54, 0x00, -1],
  ])('starts for %s', (_name, t, b, step) => {
    const rig = new Rig();
    rig.loop(60, t, b, step);
    expect(rig.events).toEqual(['start']);
  });

  it('starts when the loop times out early the first time', () => {
    const rig = new Rig();
    rig.loop(4, 59, 0xFB, 1);
    rig.wait(412);
    rig.loop(255, 59, 0, 1);
    expect(rig.events).toEqual(['start']);
  });

  it('starts across a frame boundary in mid-loop', () => {
    const rig = new Rig();
    rig.wait(FRAME - 10 * 59);
    rig.loop(40, 59, 0, 1);
    expect(rig.events).toEqual(['start']);
  });

  it('starts though the ULA holds up some passes of the loop', () => {
    const rig = new Rig();
    for (let i = 0; i < 40; i++) rig.loop(1, 59 + [0, 5, 6, 1, 3, 0, 12][i % 7], i, 1);
    expect(rig.events).toEqual(['start']);
  });

  it('does nothing while the user has stopped the tape', () => {
    const rig = new Rig();
    rig.d.userOverride = true;
    rig.loop(255, 59, 0, 1);
    expect(rig.events).toEqual([]);
    expect(rig.d.loaderActive).toBe(false);
  });

  it('counts afresh after a change of play state', () => {
    const rig = new Rig();
    rig.loop(8, 59, 0, 1);
    rig.d.onTapePlayStateChange();
    rig.loop(8, 59, 8, 1);
    expect(rig.events).toEqual([]);
  });
});

describe('leaving the deck alone for the keyboard', () => {
  it('ignores the ROM scanning keys once a frame', () => {
    const rig = new Rig();
    rig.keyScan(500);
    expect(rig.events).toEqual([]);
    expect(rig.d.loaderActive).toBe(false);
  });

  it('ignores KEY-SCAN called without a pause', () => {
    const rig = new Rig();
    for (let i = 0; i < 2000; i++) {
      for (const b of [0xFE, 0xFD, 0xFB, 0xF7, 0xEF, 0xDF, 0xBF, 0x7F]) {
        rig.wait(b === 0xFE ? 130 : 59);
        rig.read(b);
      }
    }
    expect(rig.events).toEqual([]);
  });

  it('ignores a tight wait for one half-row', () => {
    // XOR A : IN A,(FE) : CPL : AND 1F : JR Z is 38 T-states.
    const rig = new Rig();
    rig.loop(20_000, 38, 0x12, 0);
    expect(rig.events).toEqual([]);
    expect(rig.d.loaderActive).toBe(false);
  });

  it('ignores a scan of eight half-rows or ten keys counted in B', () => {
    const rig = new Rig();
    for (let f = 0; f < 200; f++) {
      rig.loop(8, 70, 9, -1);
      rig.wait(3000);
      rig.loop(10, 85, 11, -1);
      rig.wait(3000);
    }
    expect(rig.events).toEqual([]);
  });

  it('ignores a game polling five keys in its main loop', () => {
    const rig = new Rig();
    for (let i = 0; i < 2000; i++) {
      for (const t of [2100, 47, 47, 52, 61]) {
        rig.wait(t);
        rig.read(i >> 3);
      }
    }
    expect(rig.events).toEqual([]);
  });
});

describe('keeping the deck running through a load', () => {
  it('runs through pilot, bits and byte boundaries of a ROM block', () => {
    const rig = loaded();
    rig.pulses(data(3000), ROM);
    expect(rig.events).toEqual(['start']);
    expect(rig.d.loaderActive).toBe(true);
  });

  it('runs through the second the ROM lets the tape settle', () => {
    const rig = loaded();
    rig.wait(3_500_000);
    rig.pulses(pilot(300), { ...ROM, b: 0x9C });
    expect(rig.events).toEqual(['start']);
    expect(rig.d.loaderActive).toBe(true);
  });

  it('runs while the ROM hunts for a pilot in a block it does not want', () => {
    // One edge, a second's wait, then a few edges too short for a pilot.
    const rig = loaded();
    for (let i = 0; i < 30; i++) {
      rig.pulses([1710], ROM);
      rig.wait(3_500_000);
      rig.pulses([855, 855, 1710, 1710], { ...ROM, b: 0x9C });
    }
    expect(rig.events).toEqual(['start']);
  });

  it('runs through a turbo load with only a pass or two in short pulses', () => {
    const rig = loaded();
    rig.pulses(data(6000, 300, 600), { t: 48, lead: 170, b: 0xD0, step: 1 });
    expect(rig.events).toEqual(['start']);
    expect(rig.d.loaderActive).toBe(true);
  });

  it('runs through heavy work and a BREAK test after every byte', () => {
    const rig = loaded();
    for (let i = 0; i < 1500; i++) {
      rig.pulses(data(1), { t: 54, lead: 250, b: 0xC0, step: -1 });
      rig.wait(900);
      rig.read(0x31);
      rig.wait(700);
    }
    expect(rig.events).toEqual(['start']);
  });

  it('runs through long silent work between blocks', () => {
    const rig = loaded();
    rig.wait(40 * FRAME);
    expect(rig.d.loaderActive).toBe(false);
    rig.pulses(pilot(200), ROM);
    expect(rig.events).toEqual(['start']);
    expect(rig.d.loaderActive).toBe(true);
  });

  it('runs on while BASIC scans the keys between two parts', () => {
    const rig = loaded();
    rig.keyScan(50);
    rig.pulses(pilot(300), { ...ROM, b: 0x9C });
    expect(rig.events).toEqual(['start']);
  });

  it('recognises a loader that does not count in B, and lets it wait out a pause', () => {
    const rig = loaded();
    rig.wait(2000);
    const other = { t: 52, lead: 300, b: 0x40, step: 0 };
    rig.loop(60_000, 52, 0x40, 0);           // nearly a second for its pilot
    rig.pulses(pilot(400), other);
    rig.pulses(data(1500), other);
    rig.loop(300_000, 52, 0x40, 0);          // over four seconds between blocks
    rig.pulses(data(1500), other);
    expect(rig.events).toEqual(['start']);
    expect(rig.d.loaderActive).toBe(true);
  });
});

describe('stopping the deck', () => {
  it('stops within two seconds of KEY-SCAN taking over', () => {
    const rig = loaded();
    rig.keyScan(100);
    expect(rig.events).toEqual(['start', 'stop']);
    expect(rig.d.loaderActive).toBe(false);
  });

  it('stops for a game reading a few keys a frame', () => {
    const rig = loaded();
    for (let f = 0; f < 100; f++) {
      rig.loop(5, 47, 0x10 + f, 0);
      rig.wait(FRAME - 5 * 47);
    }
    expect(rig.events).toEqual(['start', 'stop']);
  });

  it('stops, though later, for a tight wait for a key', () => {
    const rig = loaded();
    rig.loop(Math.ceil((5 * 3_500_000) / 38), 38, 0x12, 0);
    expect(rig.events).toEqual(['start', 'stop']);
  });

  it('starts again for the next load', () => {
    const rig = loaded();
    rig.keyScan(100);
    rig.loop(100, 59, 0, 1);
    expect(rig.events).toEqual(['start', 'stop', 'start']);
  });

  it('does not stop a deck the user started before typing LOAD', () => {
    const rig = new Rig(true);
    rig.keyScan(500);
    expect(rig.events).toEqual([]);
  });

  it('forgets a load that ended with the deck already stopped', () => {
    const rig = loaded();
    rig.playing = false;
    rig.d.onTapePlayStateChange();
    rig.keyScan(100);
    rig.playing = true;
    rig.d.onTapePlayStateChange();
    rig.keyScan(200);
    expect(rig.events).toEqual(['start']);
  });
});

describe('loaderActive', () => {
  it('turns on for a deck started some other way', () => {
    const rig = new Rig(true);
    rig.pulses(pilot(3), ROM);
    expect(rig.d.loaderActive).toBe(true);
    expect(rig.events).toEqual([]);
  });

  it('lasts about half a second without polling', () => {
    const rig = loaded();
    rig.wait(20 * FRAME);
    expect(rig.d.loaderActive).toBe(true);
    rig.wait(8 * FRAME);
    expect(rig.d.loaderActive).toBe(false);
  });

  it('lasts only a few frames once AY music plays', () => {
    const rig = loaded();
    rig.ay = true;
    rig.wait(FRAME);
    expect(rig.d.loaderActive).toBe(true);
    rig.wait(6 * FRAME);
    expect(rig.d.loaderActive).toBe(false);
  });

  it('survives AY music while the loader keeps polling', () => {
    const rig = loaded();
    rig.ay = true;
    rig.pulses(data(1000), ROM);
    expect(rig.d.loaderActive).toBe(true);
  });

  it('copes with the clock going back, as a snapshot load sets it', () => {
    const rig = loaded();
    rig.cpu.tStates = 500;
    rig.loop(40, 59, 0, 1);
    expect(rig.events).toEqual(['start']);
    expect(rig.d.loaderActive).toBe(true);
  });

  it('is cleared by reset, with the user override', () => {
    const rig = loaded();
    rig.d.userOverride = true;
    rig.d.reset();
    expect(rig.d.loaderActive).toBe(false);
    expect(rig.d.userOverride).toBe(false);
  });
});

describe('windowEndT', () => {
  it('moves only on the first read at or after it', () => {
    const rig = new Rig(true);
    rig.wait(1000); rig.read(0x80);
    const end = rig.d.windowEndT;
    rig.wait(end - 1 - rig.now); rig.read(0x81);
    expect(rig.d.windowEndT).toBe(end);
    rig.wait(1); rig.read(0x82);
    expect(rig.d.windowEndT).toBeGreaterThan(end);
  });
});
