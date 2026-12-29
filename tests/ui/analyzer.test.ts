/**
 * Spectrum analyzer: band maths, bar ballistics, layout and the audio tap.
 * Expected bins are worked by hand from 48000 / 2048 = 23.4375 Hz per bin.
 */

import { describe, it, expect } from 'vitest';
import { bandLevels, bandRanges, BandMeter, frequencyLabel } from '@/ui/analyzer/bands.ts';
import { layoutAnalyzer } from '@/ui/analyzer/layout.ts';
import { ANALYZER_STYLES, analyzerStyle, isMirrored, segmentColor } from '@/ui/analyzer/styles.ts';
import { channelModes, channelSources, resolveMode } from '@/ui/analyzer/channels.ts';
import { AudioTap } from '@/ui/analyzer/tap.ts';

const CLASSIC = [60, 170, 310, 600, 1000, 3000, 6000, 12000];

describe('bandRanges', () => {
  it('puts the band edges at the geometric midpoints', () => {
    // 1 kHz: sqrt(600·1000) = 774.6 Hz → first bin 34; sqrt(1000·3000) = 1732 Hz → up to 74.
    expect(bandRanges(CLASSIC, 48000)[4]).toEqual({ start: 34, end: 74 });
  });

  it.each([44100, 48000, 96000])('gives a tone at a label to that label alone at %i Hz', (rate) => {
    const ranges = bandRanges(CLASSIC, rate);
    CLASSIC.forEach((freq, i) => {
      const bin = Math.round(freq / (rate / 2048));
      const hit = ranges.flatMap((r, band) => (bin >= r.start && bin < r.end ? [band] : []));
      expect(hit, `${freq} Hz`).toEqual([i]);
    });
  });

  it('gives bands narrower than a bin their nearest bin, never DC', () => {
    // 25 Hz and 32 Hz are 1.07 and 1.37 bins up.
    const ranges = bandRanges([25, 32, 40, 50], 48000);
    expect(ranges[0]).toEqual({ start: 1, end: 2 });
    expect(ranges[1]).toEqual({ start: 1, end: 2 });
  });

  it('stays inside the spectrum when a band is above Nyquist', () => {
    const top = bandRanges([1000, 16000], 22050)[1];
    expect(top.end).toBeLessThanOrEqual(1024);
    expect(top.end).toBeGreaterThan(top.start);
  });
});

describe('bandLevels', () => {
  const level = (value: number, freq: number, boost: number, gain: number) => {
    const out = new Float32Array(1);
    bandLevels(new Uint8Array(1024).fill(value), [{ start: 10, end: 20 }], [freq], boost, gain, out);
    return out[0];
  };

  it('squares the level', () => expect(level(51, 1000, 1.1, 1)).toBeCloseTo(0.04));       // 0.2²
  it('shows a lone tone in a wide band at its own level', () => {
    const spectrum = new Uint8Array(1024);
    spectrum[400] = 204;                                                                   // 0.8² = 0.64
    const out = new Float32Array(1);
    bandLevels(spectrum, [{ start: 200, end: 800 }], [1000], 0, 1, out);
    expect(out[0]).toBeCloseTo(0.64);
  });
  it('ignores bins outside the band', () => {
    const spectrum = new Uint8Array(1024);
    spectrum[9] = spectrum[20] = 255;
    const out = new Float32Array(1);
    bandLevels(spectrum, [{ start: 10, end: 20 }], [1000], 0, 1, out);
    expect(out[0]).toBe(0);
  });
  it('applies gain before squaring', () => expect(level(51, 1000, 0, 2)).toBeCloseTo(0.16)); // 0.4²
  it('boosts by dB per octave', () => expect(level(51, 4000, 3.0103, 1)).toBeCloseTo(0.16)); // 2 oct = ×2
  it('cuts below 1 kHz', () => expect(level(51, 250, 3.0103, 1)).toBeCloseTo(0.01));         // ×½
  it('clamps at full scale', () => expect(level(255, 16000, 2, 3)).toBe(1));
});

describe('BandMeter', () => {
  it('jumps up at once and falls 0.08 a frame', () => {
    const m = new BandMeter(1);
    m.update([0.9], 1);
    expect(m.levels[0]).toBeCloseTo(0.9);
    m.update([0], 1);
    expect(m.levels[0]).toBeCloseTo(0.82);
  });

  it('does not fall past the target', () => {
    const m = new BandMeter(1);
    m.update([0.5], 1);
    m.update([0.45], 1);
    expect(m.levels[0]).toBeCloseTo(0.45);
  });

  it('falls as far in two 120 Hz frames as in one at 60 Hz', () => {
    const m = new BandMeter(1);
    m.update([1], 1);
    m.update([0], 0.5);
    m.update([0], 0.5);
    expect(m.levels[0]).toBeCloseTo(0.92);
    expect(m.peaks[0]).toBeCloseTo(0.995);
  });

  it('holds a peak only for a level over half', () => {
    const m = new BandMeter(2);
    m.update([0.5, 0.6], 1);
    expect(m.peaks[0]).toBe(0);
    expect(m.peaks[1]).toBeCloseTo(0.6);
  });
});

describe('styles', () => {
  it('falls back to Classic for an unknown or inherited name', () => {
    expect(analyzerStyle('nope')).toBe(ANALYZER_STYLES.classic);
    expect(analyzerStyle('toString')).toBe(ANALYZER_STYLES.classic);
  });

  it('changes colour above the thresholds, not on them', () => {
    const s = ANALYZER_STYLES.classic;   // 16 segments: 8 is exactly 0.5, 12 exactly 0.75
    expect([8, 9, 12, 13].map(i => segmentColor(s, i)))
      .toEqual([s.colors.low, s.colors.mid, s.colors.mid, s.colors.high]);
  });

  it('mirrors only the channels a mode names', () => {
    expect(isMirrored('left', 'left')).toBe(true);
    expect(isMirrored('left', 'right')).toBe(false);
    expect(isMirrored('both', 'mono')).toBe(true);
    expect(isMirrored('none', 'mono')).toBe(false);
  });

  it('labels frequencies in the short form', () => {
    expect([60, 1000, 1760, 2500, 14080].map(frequencyLabel)).toEqual(['60', '1k', '1.8k', '2.5k', '14.1k']);
  });
});

describe('layoutAnalyzer', () => {
  const sizes = [[260, 120], [261, 140], [640, 200], [1600, 700]];
  for (const [id, style] of Object.entries(ANALYZER_STYLES)) {
    it(`keeps every ${id} bar inside the face without overlap`, () => {
      for (const [w, h] of sizes) for (const dpr of [1, 1.5, 2]) for (const channels of [1, 2, 4, 9]) for (const labels of [true, false]) {
        const W = Math.round(w * dpr), H = Math.round(h * dpr);
        const l = layoutAnalyzer(W, H, dpr, style, channels, labels);
        const span = l.bandStep * (style.frequencies.length - 1) + l.bandWidth;
        const at = `${w}x${h} @${dpr} ×${channels} labels ${labels}`;
        expect(l.barsTop, at).toBeGreaterThanOrEqual(0);
        expect(l.channelX[0], at).toBeGreaterThanOrEqual(0);
        expect(l.channelX[channels - 1] + span, at).toBeLessThanOrEqual(W);
        if (channels === 2) expect(l.channelX[1], at).toBeGreaterThan(l.channelX[0] + span);
        expect(l.barsTop + l.barsHeight, at).toBeLessThanOrEqual(H);
        // Bars touch only when there is not a pixel each to put between them.
        if (W > 2.6 * channels * style.frequencies.length) expect(l.bandStep, at).toBeGreaterThan(l.bandWidth);
        else expect(l.bandStep, at).toBeGreaterThanOrEqual(l.bandWidth);
        const { count, width, step } = l.pixels;
        expect((count - 1) * step + width, at).toBeLessThanOrEqual(l.bandWidth);
        expect(width, at).toBeGreaterThan(0);
      }
    });
  }
});

describe('glow size', () => {
  const { sonySeq711 } = ANALYZER_STYLES;
  it('shrinks with the bars, but by less than they do', () => {
    // Fixed, halos pile up between narrow bars; in proportion, they vanish.
    const at = (w: number) => layoutAnalyzer(w, 1000, 1, sonySeq711, 2, true);
    const [narrow, wide] = [at(277), at(1200)];
    const bars = narrow.bandStep / wide.bandStep, glow = narrow.glowSize / wide.glowSize;
    expect(glow).toBeLessThan(0.75);
    expect(glow).toBeGreaterThan(bars * 1.25);
  });
  it('is measured in device pixels like everything else', () => {
    const at = (dpr: number) => layoutAnalyzer(600 * dpr, 180 * dpr, dpr, sonySeq711, 2, true).glowSize;
    expect(at(2) / at(1)).toBeGreaterThan(1.8);
    expect(at(2) / at(1)).toBeLessThan(2.2);
  });
});

describe('layoutAnalyzer without labels', () => {
  for (const [id, style] of Object.entries(ANALYZER_STYLES)) {
    it(`gives ${id} bars the lettering's space`, () => {
      for (const [w, h] of [[277, 140], [640, 180], [900, 180], [1200, 500]]) {
        const on = layoutAnalyzer(w, h, 1, style, 2, true);
        const off = layoutAnalyzer(w, h, 1, style, 2, false);
        // Lettering takes 18 above and 20 below; an even margin of 8 replaces it.
        expect(on.barsTop, `${w}x${h}`).toBeGreaterThanOrEqual(18);
        expect(on.barsTop + on.barsHeight, `${w}x${h}`).toBe(h - 20);
        expect(off.barsHeight, `${w}x${h}`).toBeGreaterThan(on.barsHeight);
        // Never more unused than a pixel per segment, split above and below.
        const above = off.barsTop, below = h - off.barsTop - off.barsHeight;
        expect(above).toBeGreaterThanOrEqual(8);
        expect(Math.abs(above - below), `${w}x${h}`).toBeLessThanOrEqual(1);
        expect(above + below - 16, `${w}x${h}`).toBeLessThan(style.segments);
      }
    });
  }
});

describe('channel choices', () => {
  const chip = (...names: string[]) => names.map(name => ({ name, chip: true }));
  const other = (...names: string[]) => names.map(name => ({ name, chip: false }));
  const labels = (channels: { name: string; chip: boolean }[]) => channelModes(channels).map(m => m.label);
  const spectrum128 = [...chip('A', 'B', 'C'), ...other('BEEPER')];

  it('offers the chip alone and with the beeper', () => {
    expect(labels(spectrum128)).toEqual(['Stereo', 'Mono', 'A-B-C', 'A-B-C-Beeper']);
  });
  it('offers only what the machine has', () => {
    expect(labels(chip('A', 'B', 'C'))).toEqual(['Stereo', 'Mono', 'A-B-C']);        // CPC
    expect(labels(other('BEEPER'))).toEqual(['Stereo', 'Mono']);                      // 48K: that is mono
    expect(labels([])).toEqual(['Stereo', 'Mono']);
    expect(labels(other('BEEPER', 'DAC'))).toEqual(['Stereo', 'Mono', 'Beeper-DAC']); // 48K with a SpecDrum
  });
  it('names a chip\'s channels as it does, a repeated word once', () => {
    expect(labels(chip('VOICE 1', 'VOICE 2', 'VOICE 3')).at(-1)).toBe('Voice 1-2-3');
    expect(labels(chip('TONE 1', 'TONE 2', 'TONE 3', 'NOISE')).at(-1)).toBe('Tone 1-2-3-Noise');
    expect(labels(chip('A', 'B', 'C', 'SCC 1', 'SCC 2')).at(-1)).toBe('A-B-C-SCC 1-2');
    expect(labels(chip('L A', 'L B', 'R A', 'R B')).at(-1)).toBe('L A-B-R A-B');
  });
  it('shows the nearest thing a machine has to the saved choice', () => {
    expect(resolveMode('all', spectrum128)).toBe('all');
    expect(resolveMode('all', chip('A'))).toBe('chip');
    expect(resolveMode('chip', other('BEEPER'))).toBe('mono');
    expect(resolveMode('chip', other('BEEPER', 'DAC'))).toBe('all');
    expect(resolveMode('junk', spectrum128)).toBe('stereo');
  });
  it('keeps each channel\'s number when some are left out', () => {
    const channels = [...chip('A'), ...other('SPEECH'), ...chip('X')];
    expect(channelSources('chip', channels)).toEqual([{ name: 'A', source: 0 }, { name: 'X', source: 2 }]);
    expect(channelSources('all', channels).map(s => s.source)).toEqual([0, 1, 2]);
    expect(channelSources('stereo', channels).map(s => s.source)).toEqual(['left', 'right']);
    expect(channelSources('mono', channels).map(s => s.source)).toEqual(['mono']);
  });
});

// ── Tap ─────────────────────────────────────────────────────────────────

class FakeNode {
  outs: FakeNode[] = [];
  fftSize = 0;
  smoothingTimeConstant = 0;
  /** Which output each connection came from. */
  from: (number | undefined)[] = [];
  constructor(readonly context: FakeContext, readonly fill = 0) {}
  connect(n: FakeNode, output?: number) { this.outs.push(n); this.from.push(output); return n; }
  disconnect(n?: FakeNode) {
    if (!n) { this.outs = []; this.from = []; return; }
    const at = this.outs.indexOf(n);
    if (at < 0) throw new Error('InvalidAccessError');
    this.outs.splice(at, 1);
    this.from.splice(at, 1);
  }
  getByteFrequencyData(out: Uint8Array) { out.fill(this.fill); }
}
class FakeContext {
  made = 0;
  constructor(readonly sampleRate: number) {}
  createAnalyser() { return new FakeNode(this, ++this.made); }
  createChannelSplitter() { return new FakeNode(this); }
}
const fakeSource = (rate: number) => new FakeNode(new FakeContext(rate));
const asNode = (n: FakeNode) => n as unknown as AudioNode;

describe('AudioTap', () => {
  it('reads each channel from its own analyser', () => {
    const tap = new AudioTap();
    tap.follow(asNode(fakeSource(48000)));
    // Analysers are made left, right, mono and report 1, 2, 3.
    expect([tap.read('left')[0], tap.read('right')[0], tap.read('mono')[0]]).toEqual([1, 2, 3]);
  });

  it('moves to a new machine and leaves the old output as it found it', () => {
    const tap = new AudioTap();
    const speaker = fakeSource(48000);
    const first = fakeSource(48000), second = fakeSource(44100);
    first.connect(speaker);
    expect(tap.follow(asNode(first))).toBe(true);
    expect(tap.follow(asNode(first))).toBe(false);
    expect(tap.follow(asNode(second))).toBe(true);
    expect(first.outs).toEqual([speaker]);
    expect(tap.sampleRate).toBe(44100);
  });

  it('survives a machine that was destroyed first, then reads silence', () => {
    const tap = new AudioTap();
    const source = fakeSource(48000);
    tap.follow(asNode(source));
    tap.read('mono');
    source.disconnect();
    expect(() => tap.follow(null)).not.toThrow();
    expect(tap.sampleRate).toBe(0);
    expect(tap.read('mono').every(v => v === 0)).toBe(true);
  });

  it('reads the separate channels from the second output, and follows their number', () => {
    const tap = new AudioTap();
    const source = fakeSource(48000);
    tap.follow(asNode(source), 3);
    const splitter = source.outs[source.from.indexOf(1)];
    expect(splitter.from).toEqual([0, 1, 2]);
    // The first three analysers are left, right and mono.
    expect([0, 1, 2].map(c => tap.read(c)[0])).toEqual([4, 5, 6]);

    expect(tap.follow(asNode(source), 5)).toBe(false);
    expect(source.from.filter(o => o === 1).length).toBe(1);
    expect(tap.read(4)[0]).toBeGreaterThan(0);

    tap.follow(asNode(source), 0);
    expect(source.from).not.toContain(1);
    expect(tap.read(0)[0]).toBe(0);
  });

  it('takes the mix after the equalizer and the channels before it', () => {
    const tap = new AudioTap();
    const source = fakeSource(48000), equalized = new FakeNode(source.context);
    tap.follow(asNode(source), 2, asNode(source));
    // The equalizer goes in while the analyzer is running.
    expect(tap.follow(asNode(equalized), 2, asNode(source))).toBe(true);
    expect(equalized.from).toEqual([undefined, undefined]);
    expect(source.from).toEqual([1]);

    tap.detach();
    expect([source.outs, equalized.outs]).toEqual([[], []]);
  });
});
