import { describe, expect, it } from 'vitest';
import {
  cleanName, cleanSettings, decodeMonitorFile, encodeMonitorFile, mergeMonitors, monitorFilename, type SavedMonitor,
} from '@/display/monitor-file.ts';

const monitor = (name: string, settings: Record<string, unknown> = {}): SavedMonitor =>
  ({ name, settings: cleanSettings(settings) });
const bytes = (v: unknown) => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));
const file = (monitors: unknown, more = {}) => bytes({ format: 'zx84-monitors', version: 1, monitors, ...more });

describe('monitor files', () => {
  it('come back as they were written', () => {
    const list = [
      monitor('Bedroom télé', { brightness: -12, signal: 'rf', phosphor: 'amber', 'mask-type': 3, 'curvature-mode': -1, 'white-point': 93 }),
      monitor('Second'),
    ];
    expect(decodeMonitorFile(encodeMonitorFile(list))).toEqual(list);
  });

  it('bring values into range, and give missing or unusable ones their defaults', () => {
    const [m] = decodeMonitorFile(file([{ name: 'Odd', settings: {
      scanlines: 5000, 'light-output': 0, glow: 12.6, 'mask-type': 99, 'curvature-mode': -7,
      contrast: '80', noise: null, signal: 'hdmi', phosphor: 'constructor', nonsense: 1,
    } }]));
    expect(m.settings).toMatchObject({
      scanlines: 100, 'light-output': 50, glow: 13, 'mask-type': 5, 'curvature-mode': -1,
      contrast: 50, noise: 0, signal: 'rgb', phosphor: 'color', 'white-point': 65,
    });
    expect(m.settings).not.toHaveProperty('nonsense');
  });

  it('skip entries that are not monitors', () => {
    const got = decodeMonitorFile(file([null, 7, 'x', [], { name: 'No settings' }, { settings: {} }, { name: ' \u0000 ', settings: {} }, { name: 'Good', settings: {} }]));
    expect(got.map(m => m.name)).toEqual(['Good']);
  });

  it.each([
    ['text', 'hello', /not a ZX84 monitor file/],
    ['nothing', '', /not a ZX84 monitor file/],
    ['null', 'null', /not a ZX84 monitor file/],
    ['some other JSON', { name: 'package' }, /not a ZX84 monitor file/],
    ['a later format', { format: 'zx84-monitors', version: 2, monitors: [] }, /newer version/],
    ['no monitors', { format: 'zx84-monitors', version: 1, monitors: [] }, /no monitors/],
    ['a list that is not one', { format: 'zx84-monitors', version: 1, monitors: { length: 1 } }, /no monitors/],
  ])('refuse %s, saying why', (_what, content, why) => {
    expect(() => decodeMonitorFile(bytes(content))).toThrow(why);
  });
});

describe('cleanName', () => {
  it('strips what would garble a menu and keeps other scripts', () => {
    expect(cleanName('  My\n\tset \u202Eevil  ')).toBe('My set evil');
    expect(cleanName('テレビ')).toBe('テレビ');
    expect(cleanName(42)).toBe('');
  });

  it('cuts at forty characters without splitting one', () => {
    expect(cleanName('📺'.repeat(50))).toBe('📺'.repeat(40));
  });
});

describe('mergeMonitors', () => {
  it('skips what is already there and numbers a different one of the same name', () => {
    const mine = [monitor('A', { glow: 1 })];
    const got = mergeMonitors(mine, [monitor('A', { glow: 1 }), monitor('A', { glow: 2 }), monitor('A', { glow: 3 }), monitor('B')]);
    expect(got.names).toEqual(['A (2)', 'A (3)', 'B']);
    expect(got.monitors.map(m => m.settings.glow)).toEqual([1, 2, 3, 0]);
  });

  it('keeps a numbered name within the limit', () => {
    const long = 'x'.repeat(40);
    expect(mergeMonitors([monitor(long)], [monitor(long, { glow: 9 })]).names).toEqual(['x'.repeat(36) + ' (2)']);
  });
});

describe('monitorFilename', () => {
  it('is safe on any system', () => {
    expect(monitorFilename([monitor('../My: TV?')])).toBe('my-tv.zx84-monitor.json');
    expect(monitorFilename([monitor('???')])).toBe('monitor.zx84-monitor.json');
    expect(monitorFilename([monitor('A'), monitor('B')])).toBe('my-monitors.zx84-monitor.json');
  });
});
