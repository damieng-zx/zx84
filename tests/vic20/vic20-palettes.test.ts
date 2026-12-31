/** The Color map setting on the VIC-20. */

import { factoryFor } from '../machine-factories.ts';
import { describe, expect, it } from 'vitest';
import { registry } from '@/machines/registry.ts';

const create = () => factoryFor(registry.find(e => e.kind === 'vic20')!)('vic20', null);
const withMap = (map: string) => ({
  get: <T>(key: string, fallback: T): T => (key === 'vic20-color-map' ? map as T : fallback),
});

describe('VIC-20 colours', () => {
  // Red (colour 2) as an ABGR word: B61F21, B22A12 and A74F3A.
  it.each([
    ['mike', 0xFF211FB6], ['damieng', 0xFF122AB2], ['magazine', 0xFF3A4FA7],
  ])('draws the picture in %s', (map, red) => {
    const m = create();
    m.applySettings(withMap(map));
    const colours = Array.from(m.hardwareColors as Uint32Array);
    expect(colours).toHaveLength(16);
    expect(colours[2]).toBe(red);
    m.tick();
    m.tick();
    expect([...new Set(new Uint32Array(m.pixels.buffer))].every(c => colours.includes(c))).toBe(true);
  });

  it('keeps to Mike PAL for a name it does not know', () => {
    const m = create();
    m.applySettings(withMap('nonsense'));
    expect((m.hardwareColors as Uint32Array)[2]).toBe(0xFF211FB6);
  });
});
