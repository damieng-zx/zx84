import { describe, it, expect } from 'vitest';
import {
  legacyMonitorSettings, matches, MONITOR_PRESETS, MONITOR_RANGES, PRESET_KEYS, type MonitorSettingKey, type NumericMonitorKey,
} from '@/display/monitor-presets.ts';
import { isTubeMask, MASK_NONE, parseSignal } from '@/display/look.ts';
import { parsePhosphor } from '@/display/phosphor.ts';

/** Every preset the settings `read` gives amount to. */
const matching = (read: (k: MonitorSettingKey) => unknown) =>
  MONITOR_PRESETS.filter(p => matches(p.settings, read, PRESET_KEYS)).map(p => p.id);

const SLIDERS = ['scanlines', 'smoothing', 'mask-strength', 'glow', 'persistence', 'convergence', 'curvature', 'noise', 'black-level'] as const;

describe('monitor presets', () => {
  it('every one is recognised as itself, so no two are the same but for the signal', () => {
    for (const { id, settings } of MONITOR_PRESETS) expect(matching(k => settings[k])).toEqual([id]);
  });

  it('every value is one its control can show', () => {
    for (const { id, settings: s } of MONITOR_PRESETS) {
      for (const k of (Object.keys(MONITOR_RANGES) as NumericMonitorKey[]).filter(k => k in s)) {
        const v = s[k as keyof typeof s] as number, [min, max] = MONITOR_RANGES[k];
        expect(Number.isInteger(v) && v >= min && v <= max, `${id} ${k} = ${v}`).toBe(true);
      }
      expect(parseSignal(s.signal)).toBe(s.signal);
      expect(parsePhosphor(s.phosphor)).toBe(s.phosphor);
    }
  });

  it('raw pixels adds nothing', () => {
    const s = MONITOR_PRESETS.find(p => p.id === 'raw')!.settings;
    for (const k of SLIDERS.filter(k => k !== 'mask-strength')) expect(s[k], k).toBe(0);
    expect(s['mask-type']).toBe(MASK_NONE);
    expect([s.signal, s.phosphor]).toEqual(['rgb', 'color']);
    expect([s['light-output'], s['white-point']]).toEqual([100, 65]);
  });

  it('a monochrome tube has one phosphor all over, so no mask and nothing to misalign', () => {
    const mono = MONITOR_PRESETS.filter(p => p.settings.phosphor !== 'color');
    expect(mono.length).toBeGreaterThan(0);
    for (const { id, settings: s } of mono) {
      expect(isTubeMask(s['mask-type']), id).toBe(false);
      expect(s.convergence, id).toBe(0);
    }
  });

  it('matches a saved value only when it is exactly the preset', () => {
    const cub = MONITOR_PRESETS.find(p => p.id === 'cub-1431')!.settings;
    expect(matching(k => cub[k])).toEqual(['cub-1431']);
    expect(matching(k => (k === 'glow' ? cub.glow + 1 : cub[k]))).toEqual([]);
  });

  it('is the same monitor on a different lead', () => {
    const c64 = MONITOR_PRESETS.find(p => p.id === 'commodore-1702')!.settings;
    expect(c64.signal).toBe('svideo');
    expect(matching(k => (k === 'signal' ? 'composite' : c64[k]))).toEqual(['commodore-1702']);
  });
});

describe('legacyMonitorSettings', () => {
  it('finds every monitor 0.13 offered, bar raw, whose sliders are the user\'s own', () => {
    const old = ['lcd', 'microvitec-cub', 'philips-cm8833', 'commodore-1080', 'amstrad-cm14', 'sony-trinitron', 'atari-sc1224', 'cheap-tv'];
    for (const id of old) expect(legacyMonitorSettings(id), id).not.toBeNull();
    expect(legacyMonitorSettings('raw')).toBeNull();
    expect(legacyMonitorSettings('toString')).toBeNull();
  });
});
