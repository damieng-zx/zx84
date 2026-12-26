/**
 * The Monitor pane's settings, as the renderer receives them. A control whose
 * setting never arrives still moves and still saves, so nothing else notices.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const setLook = vi.fn();
const machine = {
  refreshHz: 50, display: { setLook },
  descriptor: { screen: {} as { colorBlock?: readonly [number, number] } },
};
vi.mock('@/shell/context.ts', () => ({ get machine() { return machine; } }));

import * as s from '@/store/settings.ts';
import { applyScreenLook } from '@/shell/settings.ts';
import { MASK_LCD, RAW_LOOK, type ScreenLook } from '@/display/look.ts';

const look = (): ScreenLook => { applyScreenLook(); return setLook.mock.lastCall![0]; };

beforeEach(() => { s.setRenderer('webgl'); s.resetSettingsGroup('monitor'); machine.refreshHz = 50; });

describe('screen look', () => {
  it('a fresh install shows the pixels untouched', () => {
    // Mask and wires are waiting for a mask to be chosen; the tube is flat.
    expect(look()).toEqual({ ...RAW_LOOK, maskStrength: 0.6, wires: 0.12, tubeShape: -1 });
  });

  it('every Monitor control changes what the renderer is given', () => {
    s.setCurvatureMode(0);
    const controls: [string, (v: number) => unknown, number][] = [
      ['brightness', s.setBrightness, 10], ['contrast', s.setContrast, 60], ['saturation', s.setSaturation, 60],
      ['gamma', s.setGamma, 10], ['attrGrid', s.setAttrGrid, 10], ['noise', s.setNoise, 10], ['crossTalk', s.setCrossTalk, 10], ['chromaNoise', s.setChromaNoise, 10], ['ghost', s.setGhosting, 10], ['detune', s.setDetune, -10], ['scanlines', s.setScanlines, 10],
      ['drive', s.setLightOutput, 120], ['whitePoint', s.setWhitePoint, 93], ['blackLevel', s.setBlackLevel, 10],
      ['softness', s.setSmoothing, 10], ['glow', s.setGlow, 10], ['persistence', s.setPersistence, 10],
      ['convergence', s.setConvergence, 10], ['roll', s.setRoll, 10], ['mask', s.setMaskType, 2], ['maskStrength', s.setMaskStrength, 10],
      ['maskPitch', s.setMaskPitch, 70], ['wires', s.setWires, 30], ['wireCount', s.setWireCount, 2], ['curvature', s.setCurvature, 10], ['tubeShape', s.setCurvatureMode, 1],
    ];
    for (const [field, set, v] of controls) {
      const before = look();
      set(v);
      const after = look();
      const changed = (Object.keys(after) as (keyof ScreenLook)[]).filter(k => after[k] !== before[k]);
      expect(changed, field).toEqual([field]);
    }
  });

  it('every control of a panel does too', () => {
    s.setMaskType(MASK_LCD);
    const controls: [string, () => unknown][] = [
      ['drive', () => s.setLightOutput(120)], ['whitePoint', () => s.setWhitePoint(93)],
      ['blackLevel', () => s.setBlackLevel(10)], ['softness', () => s.setSmoothing(10)],
      ['maskStrength', () => s.setMaskStrength(10)], ['attrGrid', () => s.setAttrGrid(10)],
      ['panel', () => s.setPanel('blue')], ['subpixels', () => s.setSubpixels(2)],
      ['lag', () => s.setResponse(100)], ['viewAngle', () => s.setViewAngle(10)],
      ['edgeLight', () => s.setEdgeLight(-10)], ['unlit', () => s.setUnlit(10)], ['grain', () => s.setGrain(10)],
      ['invert', () => s.setInvert(1)], ['uneven', () => s.setUneven(10)], ['shadow', () => s.setShadow(10)],
    ];
    for (const [field, set] of controls) {
      const before = look();
      set();
      const after = look();
      expect((Object.keys(after) as (keyof ScreenLook)[]).filter(k => after[k] !== before[k]), field).toEqual([field]);
    }
  });

  it('a panel shows nothing of the tube settings hidden behind it, nor a tube of the panel\'s', () => {
    s.setMaskType(MASK_LCD);
    const panel = look();
    const tube = () => {
      s.setPhosphor('green'); s.setScanlines(50); s.setGlow(50); s.setPersistence(50); s.setConvergence(50);
      s.setRoll(50); s.setWires(50); s.setWireCount(2); s.setMaskPitch(90); s.setCurvatureMode(1); s.setCurvature(50);
    };
    tube();
    expect(look()).toEqual(panel);

    s.resetSettingsGroup('monitor');
    const flat = look();
    s.setPanel('green'); s.setInvert(1); s.setSubpixels(1); s.setResponse(100); s.setViewAngle(50);
    s.setEdgeLight(50); s.setUnlit(50); s.setGrain(50); s.setUneven(50); s.setShadow(50);
    expect(look()).toEqual(flat);
  });

  it('the Canvas renderer, which has no panels, keeps its phosphor', () => {
    s.setMaskType(MASK_LCD);
    s.setPhosphor('green');
    expect(look().phosphor).toBeNull();
    s.setRenderer('canvas');
    expect(look().phosphor).not.toBeNull();
  });

  it('a panel is as slow in milliseconds at 60 Hz as at 50', () => {
    s.setMaskType(MASK_LCD);
    s.setResponse(100);
    const [at50, at60] = [50, 60].map(hz => { machine.refreshHz = hz; return look().lag ** hz; });
    expect(at60).toBeCloseTo(at50, 10);
  });

  it('the machine says what blocks its colours come in, if they do', () => {
    expect(look().colorBlock).toBeNull();
    machine.descriptor.screen.colorBlock = [8, 8];
    expect(look().colorBlock).toEqual([8, 8]);
    delete machine.descriptor.screen.colorBlock;
  });

  it('a flat tube is flat whatever its curvature slider was left at', () => {
    s.setCurvature(80);
    s.setCurvatureMode(-1);
    expect(look().curvature).toBe(0);
  });

  it('60 Hz machines are encoded as NTSC and 50 Hz ones as PAL', () => {
    expect(look().ntsc).toBe(false);
    machine.refreshHz = 59.94;
    expect(look().ntsc).toBe(true);
  });
});
