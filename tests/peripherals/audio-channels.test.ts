/**
 * A sound chip's separate channels, as the spectrum analyzer shows them.
 *
 * Two things must hold for every chip: its channels add up to what it plays, and
 * keeping them apart changes nothing that is heard.
 */

import { describe, it, expect } from 'vitest';
import type { Audio } from '@/audio.ts';
import type { ChannelTap } from '@/cores/channel-tap.ts';
import { AY3891x } from '@/cores/ay-3-8910.ts';
import { Mos6581 } from '@/cores/mos6581.ts';
import { SAA1099 } from '@/cores/saa1099.ts';
import type { PsgAntialiasMode } from '@/cores/psg-output.ts';
import { Sn76489, type Sn76489StereoMode } from '@/cores/sn76489.ts';
import { Mockingboard } from '@/machines/apple2/peripherals/mockingboard.ts';
import { Pokey } from '@/machines/atari/pokey.ts';
import { einsteinDescriptor } from '@/machines/einstein/descriptor.ts';
import { Dave } from '@/machines/enterprise/dave.ts';
import { Scc } from '@/machines/msx/scc.ts';
import { TedSound } from '@/machines/plus4/ted-sound.ts';
import { AudioMixer, type MonoAudioSource, type StereoAudioSource } from '@/machines/shared/audio-mixer.ts';
import { VicSound } from '@/machines/vic20/vic-sound.ts';

const RATE = 48000;

/** A chip playing something on every channel, and how to get its next sample. */
interface Playing { channels: ChannelTap; next: () => number }

function ay(antialias: PsgAntialiasMode = 'none', path: 'stereo' | 'mono' = 'stereo'): Playing {
  const chip = new AY3891x(1773400, RATE, 'MONO');
  chip.dcBlocking = false;
  chip.antialias = antialias;
  // Tones on A and B, noise on C, all at different volumes.
  [[0, 0xFC], [1, 1], [2, 0x5F], [6, 9], [7, 0b011100], [8, 15], [9, 13], [10, 11]]
    .forEach(([r, v]) => chip.writeRegister(r, v));
  return { channels: chip.channels, next: () => path === 'mono' ? chip.generateSample() : chip.generateSampleStereo().left };
}

function sn(antialias: PsgAntialiasMode, stereo: Sn76489StereoMode = 'MONO'): Playing {
  const chip = new Sn76489(4_000_000, RATE);
  chip.setDcBlocking(false);
  chip.antialias = antialias;
  chip.setStereoMode(stereo);
  // Periods 0x0FE, 0x07F and 0x055 at attenuations 0, 2 and 4; white noise at 3.
  for (const b of [0x8E, 0x0F, 0x90, 0xAF, 0x07, 0xB2, 0xC5, 0x05, 0xD4, 0xE4, 0xF3]) chip.write(b);
  // The two sides of a stereo placement average to the mono mix.
  const middle = () => { const { left, right } = chip.generateSampleStereo(); return (left + right) / 2; };
  return { channels: chip.channels, next: () => stereo === 'MONO' ? chip.generateSample() : middle() };
}

function sid(): Playing {
  const chip = new Mos6581(985_248);
  chip.setSampleRate(RATE);
  chip.write(0x18, 0x0F);
  [[0x1C, 0x11], [0x2D, 0x21], [0x43, 0x41]].forEach(([freq, control], v) => {
    [0, freq, 0, 8, control, 0, 0xF0].forEach((value, r) => chip.write(v * 7 + r, value));
  });
  let t = 0;
  return { channels: chip.channels, next: () => { chip.advanceTo(t += 985_248 / RATE); return chip.generateSampleStereo().left; } };
}

function ted(): Playing {
  const regs = new Uint8Array(0x40);
  regs[0x0E] = 0x80; regs[0x12] = 3; regs[0x0F] = 0x40; regs[0x10] = 3; regs[0x11] = 0x38;
  const chip = new TedSound(regs, 886_724);
  chip.setSampleRate(RATE);
  let t = 0;
  return { channels: chip.channels, next: () => { chip.advanceTo(t += 886_724 / RATE); return chip.generateSampleStereo().left; } };
}

function vic(): Playing {
  const regs = new Uint8Array(16);
  regs[10] = 0xE1; regs[11] = 0xD7; regs[12] = 0xC9; regs[13] = 0xF0; regs[14] = 12;
  const chip = new VicSound(regs, 1_108_405);
  chip.setSampleRate(RATE);
  let t = 0;
  return { channels: chip.channels, next: () => { chip.advanceTo(t += 1_108_405 / RATE); return chip.generateSampleStereo().left; } };
}

function dave(dac = false): Playing {
  const chip = new Dave();
  [[0, 40], [2, 90], [4, 150], [7, dac ? 0x18 : 0]].forEach(([r, v]) => chip.write(r, v));
  for (let ch = 0; ch < 4; ch++) { chip.write(8 + ch, 63 - ch * 9); chip.write(12 + ch, 63 - ch * 9); }
  let n = 0;
  return { channels: chip.channels, next: () => { if (dac) { const v = n++ & 63; chip.write(8, v); chip.write(12, v); } chip.advance(4_000_000 / RATE, true); return chip.generateSampleStereo().left; } };
}

function scc(): Playing {
  const chip = new Scc();
  chip.clocksPerSample = 3_579_545 / RATE;
  for (let i = 0; i < 0x80; i++) chip.write(i, i * 37);
  for (let ch = 0; ch < 5; ch++) { chip.write(0x80 + ch * 2, 100 + ch * 45); chip.write(0x8A + ch, 15 - ch); }
  chip.write(0x8F, 0x1F);
  return { channels: chip.channels, next: () => chip.generateSampleMono() };
}

function saa(): Playing {
  const chip = new SAA1099();
  chip.setClockScale(RATE);
  const set = (r: number, v: number) => { chip.select(r); chip.write(v); };
  // Tones on 0 and 1, an envelope on 2, noise on 3, tone and noise on 4; the
  // same volume on both sides, so the mix is mono.
  [[0, 0xFF], [1, 0xBB], [2, 0xEE], [3, 0x99], [4, 0x77], [8, 40], [9, 90], [10, 140], [12, 200],
    [0x10, 0x54], [0x11, 0x05], [0x12, 0x04], [0x14, 0b010111], [0x15, 0b011000], [0x18, 0x86], [0x1C, 1]]
    .forEach(([r, v]) => set(r, v));
  return { channels: chip.channels, next: () => { chip.advance(8_000_000); return chip.generateSampleStereo().left; } };
}

const CHIPS: Record<string, () => Playing> = {
  'AY-3-8910': () => ay(), 'AY-3-8910, box filter': () => ay('box'),
  'AY-3-8910, band-limited': () => ay('bandlimited'), 'AY-3-8910, band-limited mono': () => ay('bandlimited', 'mono'),
  'SN76489': () => sn('none'), 'SN76489, box filter': () => sn('box'),
  'SN76489, band-limited': () => sn('bandlimited'), 'SN76489, band-limited stereo': () => sn('bandlimited', 'ABC'),
  'SID': sid, 'TED': ted, 'VIC': vic, 'Dave': () => dave(), 'Dave as a DAC': () => dave(true), 'SCC': scc, 'SAA1099': saa,
};

/** The AY's three channels at half scale make a mono mix of a quarter each. */
const mixShare = (name: string) => name.startsWith('AY-3-8910') ? 0.5 : 1;

describe.each(Object.entries(CHIPS))('%s channels', (name, make) => {
  it('add up to the mix', () => {
    const chip = make();
    chip.channels.on = true;
    const levels = new Float32Array(16);
    const heard: number[] = [], sums: number[] = [];
    for (let i = 0; i < 3000; i++) {
      heard.push(chip.next());
      chip.channels.read(levels, 0);
      sums.push(levels.reduce((a, b) => a + b, 0) * mixShare(name));
    }
    expect(Math.max(...heard) - Math.min(...heard)).toBeGreaterThan(0.05);   // it is playing
    const worst = Math.max(...heard.map((v, i) => Math.abs(v - sums[i])));
    expect(worst).toBeLessThan(1e-5);
  });

  it('leave the mix as it was', () => {
    const plain = make(), split = make();
    split.channels.on = true;
    for (let i = 0; i < 3000; i++) expect(split.next()).toBe(plain.next());
  });
});

describe('AY-3-8910 channels', () => {
  it('show a tone on B in B alone, at any stereo placement', () => {
    for (const mode of ['MONO', 'ABC', 'BAC', 'CAB'] as const) {
      const chip = new AY3891x(1773400, RATE, mode);
      chip.channels.on = true;
      [[2, 0x5F], [7, 0b111101], [9, 15]].forEach(([r, v]) => chip.writeRegister(r, v));
      const levels = new Float32Array(3);
      const seen = new Set<number>();
      for (let i = 0; i < 500; i++) {
        chip.generateSampleStereo();
        chip.channels.read(levels, 0);
        expect([levels[0], levels[2]]).toEqual([0, 0]);
        seen.add(levels[1]);
      }
      expect([...seen].sort(), mode).toEqual([0, 0.5]);
    }
  });
});

describe('SID channels', () => {
  it('put a routed voice through the filter', () => {
    const swing = (route: number) => {
      const chip = new Mos6581(985_248);
      chip.setSampleRate(RATE);
      // Voice 1: a sawtooth near 4 kHz, against a low-pass at its lowest cutoff.
      [0, 0x04, 0, 0, 0x21, 0, 0xF0].forEach((v, r) => chip.write(r, r === 1 ? 0xFF : v));
      chip.write(0x17, route); chip.write(0x18, 0x1F);
      chip.channels.on = true;
      const levels = new Float32Array(3), seen: number[] = [];
      let t = 0;
      for (let i = 0; i < 6000; i++) {
        chip.advanceTo(t += 985_248 / RATE);
        chip.generateSampleStereo();
        chip.channels.read(levels, 0);
        if (i > 3000) seen.push(levels[0]);
      }
      return Math.max(...seen) - Math.min(...seen);
    };
    expect(swing(1)).toBeLessThan(swing(0) * 0.2);
  });
});

describe('POKEY channels', () => {
  const pokey = () => {
    const chip = new Pokey(1_789_772);
    chip.setSampleRate(RATE);
    chip.writeReg(0x0F, 3);
    chip.writeReg(0x04, 60); chip.writeReg(0x05, 0xAF);   // channel 3, pure tone, full volume
    return chip;
  };
  it('show a tone on channel 3 in it alone', () => {
    const chip = pokey();
    chip.channels.on = true;
    const levels = new Float32Array(4), seen: number[] = [];
    for (let i = 0; i < 2000; i++) {
      chip.advance(37);
      chip.generateSampleStereo();
      chip.channels.read(levels, 0);
      expect([levels[0], levels[1], levels[3]]).toEqual([0, 0, 0]);
      seen.push(levels[2]);
    }
    expect(Math.min(...seen)).toBe(0);
    expect(Math.max(...seen)).toBeGreaterThan(0.2);
  });
  it('leave the mix as it was', () => {
    const plain = pokey(), split = pokey();
    split.channels.on = true;
    for (let i = 0; i < 2000; i++) {
      plain.advance(37); split.advance(37);
      expect(split.generateSampleStereo().left).toBe(plain.generateSampleStereo().left);
    }
  });
});

describe('SAA1099 channels', () => {
  /** Channel `ch` held high by its envelope at the volumes given, for one sample. */
  const held = (ch: 2 | 5, volumes: number, prepare?: (chip: SAA1099) => void) => {
    const chip = new SAA1099();
    chip.channels.on = true;
    for (const [r, v] of [[ch, volumes], [ch === 2 ? 0x18 : 0x19, 0x82], [0x1C, 1]]) { chip.select(r); chip.write(v); }
    prepare?.(chip);
    chip.advance(100);
    chip.generateSampleStereo();
    const levels = new Float32Array(6);
    chip.channels.read(levels, 0);
    return [...levels];
  };
  // Volume 14 of 15 (an envelope drops bit 0) at envelope level 15 of 16, over six channels.
  const LEVEL = 14 * 15 / 16 / 90;

  it('show a sound panned to either side, in its own channel alone', () => {
    for (const volumes of [0x0F, 0xF0]) {
      held(5, volumes).forEach((v, ch) => expect(v, `channel ${ch}`).toBeCloseTo(ch === 5 ? LEVEL : 0, 6));
    }
  });

  it('weigh a level by how long it lasted', () => {
    const quarter = held(2, 0x0F, chip => {
      chip.advance(100);
      chip.select(2); chip.write(0);
      chip.advance(200);
    });
    expect(quarter[2]).toBeCloseTo(LEVEL / 4, 6);
  });

  it('leave out a sample that was thrown away', () => {
    const after = held(2, 0x0F, chip => {
      chip.advance(100);
      chip.discardSample();
      chip.select(2); chip.write(0);
    });
    expect(after[2]).toBe(0);
  });
});

describe('Mockingboard channels', () => {
  it('list the left chip then the right, at the card\'s level', () => {
    const card = new Mockingboard(4, 1_020_484, RATE);
    card.channels.on = true;
    // Tone and noise both off on channel B of the right chip: a steady level.
    card.ay[1].writeRegister(7, 0xFF);
    card.ay[1].writeRegister(9, 15);
    card.generateSampleStereo();
    const levels = new Float32Array(6);
    card.channels.read(levels, 0);
    expect(card.channels.names).toEqual(['L A', 'L B', 'L C', 'R A', 'R B', 'R C']);
    expect([...levels]).toEqual([0, 0, 0, 0, 0.25, 0]);
  });
});

// ── Mixer ───────────────────────────────────────────────────────────────

/** A source whose channels hold the levels given, or swing about zero. */
function source(names: string[], swing: number[]) {
  let sign = 1;
  const channels: ChannelTap = {
    names, on: false,
    read: (out, at) => swing.forEach((v, i) => { out[at + i] = v * sign; }),
  };
  const next = () => { sign = -sign; };
  return {
    channels,
    generateSampleStereo: () => { next(); return { left: 0, right: 0 }; },
    generateSampleMono: () => { next(); return 0; },
  } satisfies StereoAudioSource & MonoAudioSource;
}

function recorder() {
  const taken: number[][] = [];
  const counts: number[] = [];
  const audio = {
    openChannels: (n: number) => { counts.push(n); },
    pushSample: (_l: number, _r: number, channels?: Float32Array) => { if (channels) taken.push([...channels]); },
  } as unknown as Audio;
  return { audio, taken, counts };
}

const names = (mixer: AudioMixer, speaker: boolean) => mixer.channelList(speaker).map(c => c.name);

describe('the Einstein', () => {
  it('claims no beeper: its AY is all it has', () => {
    for (const model of ['einstein-tc01', 'einstein-256'] as const) expect(einsteinDescriptor(model).ui.beeper).toBe(false);
  });
});

describe('AudioMixer.splitChannels', () => {
  const run = (mixer: AudioMixer, audio: Audio | null, psg: StereoAudioSource | null, aux: MonoAudioSource | null, samples: number) => {
    for (let i = 0; i < samples; i++) {
      mixer.accumulate(0, mixer.tStatesPerSample);
      mixer.generateSamples(audio, psg, psg !== null, aux);
    }
  };

  it('keeps chip channels in order when a board is removed on a machine without a speaker', () => {
    const { audio, counts } = recorder();
    const mixer = new AudioMixer(441_000);
    mixer.splitChannels(true, false);
    const chip = source(['A', 'B', 'C'], [0, 0, 0]);
    const card = source(['L', 'R'], [0, 0]);
    mixer.generateChipSamples(10, audio, chip, null, card);
    expect(names(mixer, false)).toEqual(['A', 'B', 'C', 'L', 'R']);
    mixer.generateChipSamples(10, audio, chip);
    expect(counts).toEqual([5, 3]);
    expect(card.channels.on).toBe(false);
  });

  it('lists the chip, then the add-on, then the speaker, and tells the output', () => {
    const { audio, counts } = recorder();
    const mixer = new AudioMixer(3_500_000);
    mixer.splitChannels(true, true);
    run(mixer, audio, source(['A', 'B', 'C'], [0, 0, 0]), source(['SPEECH'], [0]), 1);
    expect(names(mixer, true)).toEqual(['A', 'B', 'C', 'SPEECH', 'BEEPER']);
    expect(counts.at(-1)).toBe(5);
  });

  it('puts a sound card after the add-on, at its own volume', () => {
    const { audio, taken } = recorder();
    const mixer = new AudioMixer(3_500_000);
    mixer.psgGain = 0.5;
    mixer.boardGain = 2;
    mixer.splitChannels(true, true);
    const chip = source(['A'], [0.1]), speech = source(['SPEECH'], [0]), card = source(['CH 0', 'CH 1'], [0.1, 0]);
    for (let i = 0; i < 200; i++) {
      mixer.accumulate(0, mixer.tStatesPerSample);
      mixer.generateSamples(audio, chip, true, speech, card);
    }
    expect(names(mixer, true)).toEqual(['A', 'SPEECH', 'CH 0', 'CH 1', 'BEEPER']);
    const peak = (lane: number) => Math.max(...taken.map(s => Math.abs(s[lane])));
    expect(peak(2) / peak(0)).toBeCloseTo(4);
    expect(peak(3)).toBe(0);
    // Unplugged: its lanes go and it stops keeping its channels apart.
    mixer.accumulate(0, mixer.tStatesPerSample);
    mixer.generateSamples(audio, chip, true, speech);
    expect(names(mixer, true)).toEqual(['A', 'SPEECH', 'BEEPER']);
    expect(card.channels.on).toBe(false);
  });

  it('gives a DAC a lane once it is used', () => {
    const { audio } = recorder();
    const mixer = new AudioMixer(3_500_000);
    mixer.splitChannels(true, false);
    run(mixer, audio, null, null, 1);
    expect(names(mixer, false)).toEqual([]);
    mixer.accumulateAux(0, 10);
    run(mixer, audio, null, null, 1);
    expect(names(mixer, false)).toEqual(['DAC']);
  });

  it('applies each device\'s own volume', () => {
    const { audio, taken } = recorder();
    const mixer = new AudioMixer(3_500_000);
    mixer.psgGain = 0.5;
    mixer.monoGain = 2;
    mixer.splitChannels(true, false);
    run(mixer, audio, source(['A'], [0.2]), source(['X'], [0.2]), 200);
    const peak = (lane: number) => Math.max(...taken.map(s => Math.abs(s[lane])));
    expect(peak(1) / peak(0)).toBeCloseTo(4);
  });

  it('centres a channel that is parked at a level', () => {
    const { audio, taken } = recorder();
    const mixer = new AudioMixer(3_500_000);
    mixer.splitChannels(true, false);
    const parked = source(['A'], [0]);
    parked.channels.read = (out, at) => { out[at] = 0.5; };
    run(mixer, audio, parked, null, 10);
    expect(taken.every(s => s[0] === 0)).toBe(true);
  });

  it('switches chips\' channels on while split and off again after', () => {
    const { audio, taken } = recorder();
    const mixer = new AudioMixer(3_500_000);
    const first = source(['A'], [0]), second = source(['B'], [0]);
    run(mixer, audio, first, null, 1);
    expect([first.channels.on, taken.length]).toEqual([false, 0]);
    mixer.splitChannels(true, false);
    run(mixer, audio, first, null, 1);
    expect(first.channels.on).toBe(true);
    run(mixer, audio, second, null, 1);
    expect([first.channels.on, second.channels.on]).toEqual([false, true]);
    mixer.splitChannels(false, false);
    expect(second.channels.on).toBe(false);
  });

  it('keeps the channels moving, unheard, while there is no output to feed', () => {
    const heard = (muted: number) => {
      const { audio, taken } = recorder();
      const mixer = new AudioMixer(3_500_000);
      const chip = source(['A'], [0]);
      let level = 0;
      chip.channels.read = (out, at) => { out[at] = (level++ % 7) / 7; };
      mixer.splitChannels(true, false);
      run(mixer, null, chip, null, muted);
      expect(taken).toEqual([]);
      run(mixer, audio, chip, null, 50 - muted);
      return taken;
    };
    expect(heard(20)).toEqual(heard(0).slice(20));
  });

  it('lists the channels without splitting them, once per change', () => {
    const { audio, taken, counts } = recorder();
    const mixer = new AudioMixer(3_500_000);
    const chip = source(['A'], [0]), speech = source(['SPEECH'], [0]);
    run(mixer, audio, chip, { ...speech, channels: { ...speech.channels, aside: true } }, 1);
    const list = mixer.channelList(true);
    expect(list).toEqual([
      { name: 'A', chip: true }, { name: 'SPEECH', chip: false }, { name: 'BEEPER', chip: false }]);
    expect(mixer.channelList(true)).toBe(list);
    expect([taken, counts, chip.channels.on]).toEqual([[], [], false]);
    run(mixer, audio, null, null, 1);
    expect(mixer.channelList(true)).toEqual([{ name: 'BEEPER', chip: false }]);
  });
});
