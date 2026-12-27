/**
 * The SAA1099 sound card on a real Spectrum. Ports, control code and the 8 MHz
 * clock are from the ZXM-SoundCard's page (micklab.ru); pitches are from the
 * SAA1099 datasheet: f = 15625 · 2^octave / (511 − N) at 8 MHz.
 */

import { describe, it, expect } from 'vitest';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import { createFrameIndicators, type SettingsView } from '@/machines/machine.ts';
import { spectrumDescriptor } from '@/machines/spectrum/descriptor.ts';
import type { SpectrumModel } from '@/models.ts';

const SELECT = 0x01FF, DATA = 0x00FF, CONTROL = 0xFFFD;
const ON = 0xF6, OFF = 0xFE;

function view(values: Record<string, unknown>): SettingsView {
  return { get<T>(key: string, fallback: T): T { return (key in values ? values[key] : fallback) as T; } };
}

/** A machine looping on `JR $`, with its output captured. */
function rig(model: SpectrumModel = 'zx48k', settings: Record<string, unknown> = {}) {
  const s = new Spectrum(model, null);
  s.loadROM(new Uint8Array(64 * 1024));
  s.applySettings(view({ saa1099: true, ...settings }));
  s.memory.writeByte(0x8000, 0x18);
  s.memory.writeByte(0x8001, 0xFE);
  s.cpu.pc = 0x8000;
  const left: number[] = [], right: number[] = [];
  s.audio.pushSample = (l: number, r: number) => { left.push(l); right.push(r); };
  const out = (port: number, val: number) => s.cpu.portOutHandler!(port, val);
  const reg = (r: number, val: number) => { out(SELECT, r); out(DATA, val); };
  const frames = (n: number) => {
    left.length = right.length = 0;
    for (let i = 0; i < n; i++) (s as unknown as { runFrame(): void }).runFrame();
  };
  /** Channel 0 at 15625·8/256 = 488.28 Hz, left only. */
  const note = () => { reg(0x00, 0x0F); reg(0x08, 255); reg(0x10, 3); reg(0x14, 1); reg(0x1C, 1); };
  return { s, out, reg, frames, note, left, right };
}

const loudest = (samples: number[]) => samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);

describe('SAA1099 card — ports', () => {
  it('selects on 0x01FF and writes on 0x00FF', () => {
    const { s, out } = rig();
    out(SELECT, 0x05);
    out(DATA, 0xA7);
    expect(s.saaCard.chip.selectedRegister).toBe(5);
    expect(s.saaCard.chip.getRegisters()[5]).toBe(0xA7);
  });

  it('leaves A9-A13 free but needs A14 and A15 low and the whole low byte', () => {
    const { s, out } = rig();
    out(0x3FFF, 7);                       // A8 set: select
    out(0x3EFF, 0x55);                    // A8 clear: data
    expect(s.saaCard.chip.getRegisters()[7]).toBe(0x55);
    for (const port of [0x40FF, 0x80FF, 0xFFFF, 0x00FE, 0x007F, 0x00DF]) out(port, 0x66);
    expect(s.saaCard.chip.getRegisters()[7]).toBe(0x55);
    expect(s.saaCard.chip.selectedRegister).toBe(7);
  });

  it('is not there when not fitted, and its ports are not readable', () => {
    const { s, reg } = rig('zx48k', { saa1099: false });
    reg(0x00, 0xFF);
    expect(s.saaCard.chip.getRegisters()[0]).toBe(0);
    const fitted = rig('pentagon128'), bare = rig('pentagon128', { saa1099: false });
    expect(fitted.s.cpu.portInHandler!(DATA)).toBe(bare.s.cpu.portInHandler!(DATA));
  });

  it('gives port 0xFF to the Beta Disk while TR-DOS is paged in', () => {
    const { s, out } = rig('pentagon128');
    out(SELECT, 3);
    s.betaDisk.enabled = true;
    s.betaDisk.pagedIn = true;
    out(SELECT, 9);
    expect(s.saaCard.chip.selectedRegister).toBe(3);
  });

  it('cannot be fitted to a Timex, whose own SCLD is at 0xFF', () => {
    for (const model of ['tc2048', 'ts2068'] as const) {
      const { s, out } = rig(model);
      expect(s.saaCard.fitted, model).toBe(false);
      out(DATA, 0x02);
      expect(s.timex!.dec, model).toBe(0x02);
      expect(spectrumDescriptor(model).ui.peripherals!.map(p => p.id), model).not.toContain('saa1099');
    }
  });
});

describe('SAA1099 card — the clock switch', () => {
  it('starts stopped, and only a control code with bit 3 low starts it', () => {
    const { s, out } = rig('zx128k');
    expect(s.saaCard.clocked).toBe(false);
    out(CONTROL, 0x06);                   // an AY register number, not a control code
    expect(s.saaCard.clocked).toBe(false);
    expect(s.ay.selectedReg).toBe(6);
    for (const [code, runs] of [[ON, true], [OFF, false], [0xF7, true], [0xFF, false], [0xF0, true]] as const) {
      out(CONTROL, code);
      expect(s.saaCard.clocked, code.toString(16)).toBe(runs);
    }
    expect(s.ay.selectedReg).toBe(6);     // no AY answers to a control code
    out(0xBFFD, OFF);                     // the AY's data port is not the switch
    expect(s.saaCard.clocked).toBe(true);
  });

  it('is silent until started, though the chip takes writes meanwhile', () => {
    const { out, note, frames, left } = rig();
    note();
    frames(3);
    expect(loudest(left)).toBe(0);
    out(CONTROL, ON);
    frames(3);
    expect(loudest(left)).toBeGreaterThan(0.05);
  });

  it('falls silent when stopped, and on a machine reset', () => {
    const { s, out, note, frames, left } = rig();
    out(CONTROL, ON); note();
    frames(3);
    out(CONTROL, OFF);
    frames(20);                           // let the DC blocker settle
    expect(loudest(left.slice(-100))).toBeLessThan(1e-3);
    out(CONTROL, ON);
    s.reset();
    expect(s.saaCard.clocked).toBe(false);
  });
});

describe('SAA1099 card — sound', () => {
  // 48K: 3.5 MHz, 69888 T a frame. 128K: 3.5469 MHz, 70908. Pentagon: 3.5 MHz, 71680.
  it.each([['zx48k', 69888 / 3_500_000], ['zx128k', 70908 / 3_546_900], ['pentagon128', 71680 / 3_500_000]] as const)(
    'plays the datasheet pitch on a %s, whatever the CPU clock', (model, frameTime) => {
      const { out, note, frames, left } = rig(model);
      out(CONTROL, ON); note();
      frames(2);
      frames(50);
      let rises = 0;
      for (let i = 1; i < left.length; i++) if (left[i - 1] <= 0 && left[i] > 0) rises++;
      expect(Math.abs(rises - 488.28 * 50 * frameTime)).toBeLessThanOrEqual(1);
    });

  it('is stereo: the low nibble is left, the high nibble right', () => {
    const { out, reg, note, frames, left, right } = rig();
    out(CONTROL, ON); note();
    frames(3);
    expect(loudest(left)).toBeGreaterThan(0.05);
    expect(loudest(right)).toBe(0);
    reg(0x00, 0xF0);
    frames(30);
    expect(loudest(left.slice(-100))).toBeLessThan(1e-3);
    expect(loudest(right)).toBeGreaterThan(0.05);
  });

  it('follows its own volume slider and no other', () => {
    const at = (settings: Record<string, unknown>) => {
      const { out, note, frames, left } = rig('zx128k', settings);
      out(CONTROL, ON); note();
      frames(3);
      return loudest(left);
    };
    const full = at({});
    expect(at({ 'saa1099-volume': 50 }) / full).toBeCloseTo(0.5, 6);
    expect(at({ 'saa1099-volume': 200 }) / full).toBeCloseTo(2, 6);
    expect(at({ 'psg-volume': 10 })).toBeCloseTo(full, 12);
  });

  it('leaves the rest of the mix alone while it is quiet', () => {
    const beep = (saa1099: boolean) => {
      const { s, frames, left } = rig('zx48k', { saa1099 });
      frames(1);
      s.cpu.portOutHandler!(0xFE, 0x10);
      frames(2);
      return left;
    };
    expect(beep(true)).toEqual(beep(false));
  });

  it('a write part-way through a sample sounds for the rest of it', () => {
    const { s, out, reg } = rig();
    const card = s.saaCard;
    card.ensureRates(3_500_000, 35_000);  // 100 T a sample
    out(CONTROL, ON);
    reg(0x02, 0x0F); reg(0x18, 0x82);     // channel 2 held at its envelope's top
    card.advance(100); card.generateSampleStereo();
    const step = (t: number) => {
      reg(0x1C, 0);
      card.advance(t);
      reg(0x1C, 1);
      card.advance(100 - t);
      return card.generateSampleStereo().left;
    };
    const whole = step(0);
    expect(whole).toBeGreaterThan(0);
    expect(step(75)).toBeCloseTo(whole / 4, 9);
    // More than one sample falling due at once gives each a full sample.
    card.advance(200);
    expect(card.generateSampleStereo().left).toBeCloseTo(whole, 9);
    expect(card.generateSampleStereo().left).toBeCloseTo(whole, 9);
  });
});

describe('SAA1099 card — what the panes see', () => {
  it('lists its channels only while its clock runs', () => {
    const { s, out, note, frames } = rig();
    note();
    frames(1);
    expect(s.mixer.channelList(true).map(c => c.name)).toEqual(['BEEPER']);
    out(CONTROL, ON);
    frames(1);
    expect(s.mixer.channelList(true).map(c => c.name)).toEqual(['CH 0', 'CH 1', 'CH 2', 'CH 3', 'CH 4', 'CH 5', 'BEEPER']);
  });

  it('lights the sound chip LED, or BEEP on a 48K, which has no chip LED', () => {
    for (const [model, lit] of [['zx128k', { psg: 1, beeper: 0 }], ['zx48k', { psg: 0, beeper: 1 }]] as const) {
      const { s, reg } = rig(model);
      const out = createFrameIndicators();
      reg(0, 0);
      s.services.probe.sample(out);
      expect({ psg: out.psg, beeper: out.beeper }, model).toEqual(lit);
    }
  });

  it('has a volume slider only while fitted, and cannot share port 0xFF with a VTX-5000', () => {
    const ui = spectrumDescriptor('zx48k').ui;
    expect(ui.soundDevices!.find(d => d.id === 'saa1099')?.enabledSetting).toBe('saa1099');
    expect(ui.peripherals!.find(p => p.id === 'saa1099')?.excludes).toEqual(['vtx5000']);
  });
});
