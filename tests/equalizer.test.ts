/**
 * Equalizer: the stereo maths, and where its nodes sit in the audio chain.
 *
 * The matrices are checked against the plain steps they stand for: swap, then
 * balance, then crossfeed, then mid/side width.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Audio } from '@/audio.ts';
import { EQ_FREQUENCIES, EQ_NEUTRAL, isNeutral, parseBands, stereoMatrix, type EqualizerSettings } from '@/equalizer.ts';
import { EQ_PRESETS, presetOf } from '@/ui/equalizer/presets.ts';

const eq = (over: Partial<EqualizerSettings>): EqualizerSettings => ({ ...EQ_NEUTRAL, ...over });
const flat = (m: number[][]) => m.flat().map(v => Math.round(v * 1000) / 1000 + 0);

describe('stereoMatrix', () => {
  // Each is [left from left, left from right, right from left, right from right].
  it('leaves the sound alone when neutral', () => {
    const { direct, delayed } = stereoMatrix(EQ_NEUTRAL);
    expect([flat(direct), flat(delayed)]).toEqual([[1, 0, 0, 1], [0, 0, 0, 0]]);
  });

  it('turns down only the side it is balanced away from', () => {
    expect(flat(stereoMatrix(eq({ balance: 100 })).direct)).toEqual([0, 0, 0, 1]);
    expect(flat(stereoMatrix(eq({ balance: -100 })).direct)).toEqual([1, 0, 0, 0]);
    // √2·cos(67.5°)
    expect(flat(stereoMatrix(eq({ balance: 50 })).direct)).toEqual([0.541, 0, 0, 1]);
  });

  it('balances the side heard, not the side it came from', () => {
    expect(flat(stereoMatrix(eq({ swap: true, balance: 100 })).direct)).toEqual([0, 0, 1, 0]);
  });

  it('narrows to mono, and widens by the difference between the sides', () => {
    expect(flat(stereoMatrix(eq({ width: 0 })).direct)).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect(flat(stereoMatrix(eq({ width: 200 })).direct)).toEqual([1.5, -0.5, -0.5, 1.5]);
  });

  it('crossfeeds up to 40% of each side into the other, late', () => {
    const { direct, delayed } = stereoMatrix(eq({ crossfeed: 50 }));
    expect([flat(direct), flat(delayed)]).toEqual([[1, 0, 0, 1], [0, 0.2, 0.2, 0]]);
  });

  it('applies width to the crossfed sound too', () => {
    // Swapped, full crossfeed: left late = 0.4 of left in; then 1.5 and -0.5 of the sides.
    expect(flat(stereoMatrix(eq({ swap: true, crossfeed: 100, width: 200 })).delayed))
      .toEqual([0.6, -0.2, -0.2, 0.6]);
  });
});

describe('isNeutral', () => {
  const loud = { preamp: 3, bands: [6, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  it('counts the tone controls only while the equalizer is on', () => {
    expect(isNeutral(eq(loud))).toBe(false);
    expect(isNeutral(eq({ preamp: -1 }))).toBe(false);
    expect(isNeutral(eq({ ...loud, enabled: false }))).toBe(true);
  });
  it('counts each stereo control whether it is on or not', () => {
    for (const s of [{ swap: true }, { balance: -5 }, { crossfeed: 5 }, { width: 95 }]) {
      expect(isNeutral(eq({ ...s, enabled: false })), JSON.stringify(s)).toBe(false);
    }
  });
});

describe('parseBands', () => {
  it('reads ten gains and holds them to the sliders\' range', () => {
    expect(parseBands('-12,-3,0,1.5,2,3,4,5,6,99')).toEqual([-12, -3, 0, 1.5, 2, 3, 4, 5, 6, 12]);
  });
  it('is flat for anything else', () => {
    for (const bad of ['', '1,2,3', '1,2,3,4,5,6,7,8,9,x', '1,,3,4,5,6,7,8,9,10', '0,0,0,0,0,0,0,0,0,0,0']) {
      expect(parseBands(bad), bad).toEqual(new Array(10).fill(0));
    }
  });
});

describe('presets', () => {
  it('each has a whole number for every band, in range, and is found again by its gains', () => {
    expect(Object.keys(EQ_PRESETS).length).toBe(23);
    for (const [name, gains] of Object.entries(EQ_PRESETS)) {
      expect(gains.length, name).toBe(EQ_FREQUENCIES.length);
      expect(gains.every(g => Number.isInteger(g) && Math.abs(g) <= 12), name).toBe(true);
      expect(presetOf(parseBands(gains.join()))).toBe(name);
    }
    expect(presetOf([1, 0, 0, 0, 0, 0, 0, 0, 0, 0])).toBeNull();
  });
});

// ── In the chain ────────────────────────────────────────────────────────

class Param {
  value = 1;
  automationRate = 'a-rate';
  sent: number[] = [];
  setTargetAtTime(v: number) { this.sent.push(v); }
}
class Node {
  outs: Node[] = [];
  gain = new Param(); frequency = new Param(); Q = new Param(); delayTime = new Param();
  bufferSize = 4096;
  constructor(readonly kind: string) {}
  connect(n: Node) { this.outs.push(n); return n; }
  disconnect(n?: Node) { this.outs = n ? this.outs.filter(o => o !== n) : []; }
}
class Context {
  sampleRate = 48000; currentTime = 0; state = 'running';
  destination = new Node('speakers');
  made: Node[] = [];
  private make(kind: string) { const n = new Node(kind); this.made.push(n); return n; }
  createGain() { return this.make('gain'); }
  createBiquadFilter() { return this.make('filter'); }
  createDelay() { return this.make('delay'); }
  createChannelSplitter() { return this.make('splitter'); }
  createChannelMerger() { return this.make('merger'); }
  createScriptProcessor() { return this.make('source'); }
  async close() {}
}

describe('Audio.setEqualizer', () => {
  let ctx: Context;
  beforeEach(() => { vi.stubGlobal('AudioContext', function () { return ctx = new Context(); }); });
  afterEach(() => { vi.unstubAllGlobals(); });
  const bass = eq({ bands: [6, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
  const nodes = (kind: string) => ctx.made.filter(n => n.kind === kind);
  const volume = () => ctx.made[0];

  it('stays out of the chain while it has nothing to do', async () => {
    const a = new Audio();
    await a.init();
    a.setEqualizer(eq({ ...bass, enabled: false }));
    expect(nodes('source')[0].outs).toEqual([volume()]);
    expect(nodes('filter')).toEqual([]);
    expect(a.mix).toBe(a.output);
  });

  it('goes between the source and the volume control, and stays when turned off', async () => {
    const a = new Audio();
    await a.init();
    a.setEqualizer(bass);
    const [source] = nodes('source'), [merger] = nodes('merger');
    expect(source.outs.length).toBe(1);
    expect(source.outs).not.toContain(volume());
    expect(merger.outs).toEqual([volume()]);
    expect(volume().outs).toEqual([ctx.destination]);
    expect(a.mix).toBe(merger);

    // Ten filters in a row, tuned in order, all flat until told otherwise.
    const filters = nodes('filter');
    expect(filters.map(f => f.frequency.value)).toEqual([32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
    filters.slice(1).forEach((f, i) => expect(filters[i].outs).toEqual([f]));
    expect(filters.every(f => f.gain.value === 0)).toBe(true);
    expect(filters[0].gain.sent).toEqual([6]);

    a.setEqualizer(eq({ ...bass, enabled: false }));
    expect(filters[0].gain.sent).toEqual([6, 0]);
    expect(a.mix).toBe(merger);
    expect(nodes('filter').length).toBe(10);
  });

  it('turns the preamp\'s dB into a gain, and drops it when off', async () => {
    const a = new Audio();
    await a.init();
    a.setEqualizer(eq({ preamp: -6 }));
    const preamp = nodes('source')[0].outs[0].gain;
    expect(preamp.sent.at(-1)).toBeCloseTo(0.501, 3);
    a.setEqualizer(eq({ preamp: -6, enabled: false }));
    expect(preamp.sent.at(-1)).toBe(1);
  });

  it('applies settings made before there was any audio, and to a new context', async () => {
    const a = new Audio();
    a.setEqualizer(bass);
    await a.init();
    expect(nodes('filter')[0].gain.sent).toEqual([6]);
    a.destroy();
    expect(a.mix).toBeNull();
    await a.init();
    expect(nodes('filter')[0].gain.sent).toEqual([6]);
  });
});
