/** The Color map setting on the two machines with a VIC-II. */

import { factoryFor } from '../machine-factories.ts';
import { describe, expect, it } from 'vitest';
import { registry } from '@/machines/registry.ts';
import type { MachineModel } from '@/models.ts';
import { SETTINGS } from '@/store/settings.ts';

const create = (model: MachineModel) => factoryFor(registry.find(e => e.models.includes(model))!)(model, null);
const withMap = (map: string) => ({
  get: <T>(key: string, fallback: T): T => (key === 'c64-color-map' ? map as T : fallback),
});

it('starts a fresh install in Lemon64', () => {
  expect(SETTINGS['c64-color-map'].def).toBe('lemon64');
});

describe.each(['c64', 'c128'] as const)('%s colours', (model) => {
  // Red (colour 2) as an ABGR word: of the RRGGBB in VICE's palette file, or for
  // Magazine, which is ZX84's own, of its brick red 9A4732.
  it.each([
    ['colodore', 0xFF2E2896], ['lemon64', 0xFF423E8B], ['c64hq', 0xFF021F85], ['frodo', 0xFF0000CC],
    ['magazine', 0xFF32479A],
  ])('draws the picture in %s', (map, red) => {
    const m = create(model);
    m.applySettings(withMap(map));
    const colours = Array.from(m.hardwareColors as Uint32Array);
    expect(colours[2]).toBe(red);
    m.tick();
    m.tick();
    if (model === 'c64') {
      expect([...new Set(new Uint32Array(m.pixels.buffer))].every(c => colours.includes(c))).toBe(true);
    }
  });

  it('is in Lemon64 until another is picked, and for a name it does not know', () => {
    const red = 0xFF423E8B;
    const m = create(model);
    expect((m.hardwareColors as Uint32Array)[2], 'before any setting is read').toBe(red);
    m.applySettings({ get: <T>(_key: string, fallback: T): T => fallback });
    expect((m.hardwareColors as Uint32Array)[2], 'no colour map saved').toBe(red);
    m.applySettings(withMap('frodo'));
    m.applySettings(withMap('nonsense'));
    expect((m.hardwareColors as Uint32Array)[2], 'an unknown name').toBe(red);
  });
});
