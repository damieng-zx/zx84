/** The Color map setting on the MSX and the MTX, which share it. */

import { factoryFor } from '../machine-factories.ts';
import { describe, expect, it } from 'vitest';
import { registry } from '@/machines/registry.ts';
import { MSX_COLOR_MAP_CHOICE } from '@/machines/shared/msx-color-map.ts';
import type { MachineModel } from '@/models.ts';

const entry = (model: MachineModel) => registry.find(e => e.models.includes(model))!;
const withMap = (map: string) => ({
  get: <T>(key: string, fallback: T): T => (key === 'msx-color-map' ? map as T : fallback),
});

describe.each(['hx-10', 'mtx512'] as MachineModel[])('%s colours', (model) => {
  // Light red (colour 9) and white (15) as ABGR words: FE8A7E, FF8679, F0A773
  // and CC9A71, with Magazine's white the off-white CED3D9.
  it.each([
    ['pal', 0xFF7E8AFE, 0xFFFFFFFF], ['ntsc', 0xFF7986FF, 0xFFFFFFFF],
    ['damieng', 0xFF73A7F0, 0xFFFFFFFF], ['magazine', 0xFF719ACC, 0xFFD9D3CE],
  ])('are at the chip\'s own colour numbers in %s', (map, lightRed, white) => {
    const m = factoryFor(entry(model))(model, null);
    m.applySettings(withMap(map));
    const colours = m.hardwareColors as number[];
    expect([colours[9], colours[15]]).toEqual([lightRed, white]);
  });

  it('has them all in its Color map list', () => {
    expect(entry(model).descriptor(model).ui.colorMapChoice).toBe(MSX_COLOR_MAP_CHOICE);
  });
});
