/** The Color map setting on the Einstein TC-01. */

import { factoryFor } from '../machine-factories.ts';
import { describe, expect, it } from 'vitest';
import { registry } from '@/machines/registry.ts';

const entry = registry.find(e => e.kind === 'einstein')!;
const withMap = (map: string) => ({
  get: <T>(key: string, fallback: T): T => (key === 'einstein-color-map' ? map as T : fallback),
});

describe('Einstein TC-01 colours', () => {
  // Light red (colour 9) and white (15) as ABGR words: FE8A7E, F0A773 and
  // CC9A71, with Magazine's white the off-white CED3D9.
  it.each([
    ['accurate', 0xFF7E8AFE, 0xFFFFFFFF],
    ['damieng', 0xFF73A7F0, 0xFFFFFFFF],
    ['magazine', 0xFF719ACC, 0xFFD9D3CE],
  ])('are at the chip\'s own colour numbers in %s', (map, lightRed, white) => {
    const m = factoryFor(entry)('einstein-tc01', null);
    m.applySettings(withMap(map));
    const colours = m.hardwareColors as number[];
    expect([colours[9], colours[15]]).toEqual([lightRed, white]);
  });
});
