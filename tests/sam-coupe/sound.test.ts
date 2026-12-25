import { describe, expect, it } from 'vitest';
import { createFrameIndicators } from '@/machines/machine.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';

function board() {
  const m = new SamCoupeMachine('sam-coupe', null, 256);
  m.reset();
  const left: number[] = [], right: number[] = [];
  m.audio.pushSample = (l, r) => { left.push(l); right.push(r); };
  function reg(address: number, value: number, t = 0) {
    // A8 selects address vs data. A9–15 are don't-care.
    writePort(m, 0x83ff, address, t);
    writePort(m, 0xa2ff, value, t);
  }
  return { m, reg, left, right };
}

function note() {
  const b = board();
  b.reg(0x1c, 2);
  b.reg(0, 15);
  b.reg(8, 11);
  b.reg(0x10, 6);
  b.reg(0x14, 1);
  b.reg(0x1c, 1);
  return b;
}

describe('SAM audio wiring (sam-coupe-spec/audio.md)', () => {
  it('plays a left-only 2 kHz tone while both read aliases still return ATTR', () => {
    const { m, left, right } = note();
    m.memory.ram[0][0x1800] = 0x53;
    expect(readPort(m, 0x00ff, 68 * 384 + 128)).toBe(0x53);
    expect(readPort(m, 0x01ff, 68 * 384 + 128)).toBe(0x53);
    m.advanceSound(60000); // 10 ms at 6 MHz
    expect(left.length).toBe(480);
    expect(left.filter((v, i) => v > 0 && left[i - 1] <= 0)).toHaveLength(20);
    expect(right.every(v => v === 0)).toBe(true);
    const out = createFrameIndicators();
    m.services.probe.sample(out);
    expect(out.psg).toBe(1);
    expect(out.beeper).toBe(0);
  });

  it('gives the analyzer the six channels, then the speaker', () => {
    const { m } = note();
    let taken: number[] = [];
    m.audio.pushSample = (_l, _r, channels) => { if (channels) taken = [...channels.slice(0, 7)]; };
    m.splitAudioChannels(true);
    m.advanceSound(60000);
    expect(m.mixer.channelList(true).map(c => c.name))
      .toEqual(['CH 0', 'CH 1', 'CH 2', 'CH 3', 'CH 4', 'CH 5', 'BEEPER']);
    expect(taken.map(v => v !== 0)).toEqual([true, false, false, false, false, false, false]);
  });

  it.each(['chip', 'speaker'])('weights a %s edge inside a 125-T sample', source => {
    function step(t: number) {
      const { m, reg, left, right } = board();
      if (source === 'chip') {
        reg(2, 15);
        reg(0x18, 0x82); // constant maximum on channel 2
        reg(0x1c, 1, t);
      } else {
        writePort(m, 0xfe, 0x10, t);
      }
      m.advanceSound(250);
      expect(right[1]).toBe(source === 'chip' ? 0 : left[1]);
      return left[1];
    }
    const full = step(125);
    expect(full).toBeGreaterThan(0);
    expect(step(200)).toBeCloseTo(full * 50 / 125, 10);
  });

  it('retains a sustained note across computer RESET until software mutes it', () => {
    const { m, left } = note();
    m.advanceSound(750);
    m.reset();
    m.advanceSound(6000);
    expect(left.some(v => v > 0)).toBe(true);
    // Register 1C remains selected.
    writePort(m, 0xff, 0, 6000);
    m.sound.active = false;
    m.advanceSound(12000);
    expect(m.sound.active).toBe(false);
  });

  it('advances the dividers and filters silently at turbo speed', () => {
    const normal = note();
    const turbo = note();
    turbo.m.setSpeedMultiplier(null);
    turbo.m.advanceSound(13456);
    expect(turbo.left).toHaveLength(0);
    turbo.m.setSpeedMultiplier(1);
    turbo.m.advanceSound(60000);
    normal.m.advanceSound(60000);
    expect(turbo.left).toEqual(normal.left.slice(107)); // floor(13456 / 125)
  });

  it.each([[48000, 119808], [44100, 110073]])(
    'carries fractional samples and OUT overshoot across 125 frames at %i Hz',
    (rate, count) => {
      const { m } = board();
      m.sound.setSampleRate(rate);
      let samples = 0;
      m.audio.pushSample = () => { samples++; };
      for (let i = 0; i < 125; i++) {
        if (i < 124) writePort(m, 0x1ff, 0, 119808 + 8);
        m.sound.finishFrame(0, false);
      }
      // floor(125 * 312 * 384 * rate / 6000000)
      expect(samples).toBe(count);
    },
  );
});
