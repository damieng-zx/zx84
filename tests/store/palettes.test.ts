import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let kept: Map<string, string>;
let full = false;

beforeEach(() => {
  kept = new Map();
  full = false;
  (globalThis as any).localStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => { if (full) throw new Error('quota'); kept.set(k, String(v)); },
    removeItem: (k: string) => { kept.delete(k); },
  };
  vi.resetModules();
});
afterEach(() => { delete (globalThis as any).localStorage; });

const load = () => { vi.resetModules(); return import('@/store/palettes.ts'); };
const DUSK = { name: 'Dusk', colors: [0x000000, 0x112233] };

describe('loaded palettes', () => {
  it('are kept with the machine they were picked for, across a reload', async () => {
    const p = await load();
    expect(p.addPalettes([DUSK])).toBe(true);
    p.pickPalette('c64', 'Dusk');
    const again = await load();
    expect(again.pickedPalette('c64')).toEqual(DUSK);
    expect(again.pickedPalette('spectrum')).toBeNull();
  });

  it('are replaced by a file of the same name, so an edited one can be loaded again', async () => {
    const p = await load();
    p.addPalettes([DUSK]);
    p.addPalettes([{ name: 'Dusk', colors: [1, 2, 3] }]);
    expect(p.myPalettes()).toEqual([{ name: 'Dusk', colors: [1, 2, 3] }]);
  });

  it('go from every machine showing them when deleted', async () => {
    const p = await load();
    p.addPalettes([DUSK, { name: 'Dawn', colors: [4, 5] }]);
    p.pickPalette('c64', 'Dusk');
    p.pickPalette('msx', 'Dawn');
    p.deletePalette('Dusk');
    expect(p.pickedPalette('c64')).toBeNull();
    // Loading it again must not switch the C64 back to it.
    p.addPalettes([DUSK]);
    expect(p.pickedPalette('c64')).toBeNull();
    expect(p.pickedPalette('msx')?.name).toBe('Dawn');
  });

  it('say so when the browser will not keep them', async () => {
    const p = await load();
    full = true;
    expect(p.addPalettes([DUSK])).toBe(false);
    expect(p.myPalettes()).toEqual([]);
  });

  it('survive a damaged store', async () => {
    kept.set('zx84-my-palettes', JSON.stringify([DUSK, { name: 'Bad', colors: ['red', 2] }, null, { name: '', colors: [1, 2] }]));
    kept.set('zx84-my-palette-picked', '[]');
    const p = await load();
    expect(p.myPalettes()).toEqual([DUSK]);
    expect(p.pickedPalette('constructor')).toBeNull();
  });

  it('take their name from the file, without the ending', async () => {
    const p = await load();
    expect(p.paletteName('su3.pal')).toBe('su3');
    expect(p.paletteName('My C64.v2.VPL')).toBe('My C64.v2');
    expect(p.paletteName('.pal')).toBe('Palette');
  });
});
