/** A palette loaded from a file reaches the picture and the TEXT overlay. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Recolor } from '@/display/recolor.ts';

const display = { setLook: vi.fn(), setRecolor: vi.fn(), setScale: vi.fn(), scale: 2 };
const machine = {
  kind: 'zx8x', descriptor: { screen: {} }, refreshHz: 50, display, setRecolor: vi.fn(), refreshColors: vi.fn(() => false), setFrameBlend: vi.fn(), setEqualizer: vi.fn(), setBorderSize: vi.fn(),
  applySettings: vi.fn(), hardwareColors: [0xFF000000, 0xFFFFFFFF],
};
vi.mock('@/shell/context.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shell/context.ts')>()),
  get machine() { return machine; },
}));

import { applyDisplaySettings, recolorHtml } from '@/shell/settings.ts';
import { addPalettes, deletePalette, pickPalette } from '@/store/palettes.ts';

const kept = new Map<string, string>();
beforeEach(() => {
  (globalThis as any).localStorage = {
    getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); },
  };
  addPalettes([{ name: 'Amber', colors: [0x201000, 0xFFB000] }]);
  vi.clearAllMocks();
});
afterEach(() => { pickPalette('zx8x', null); deletePalette('Amber'); applyDisplaySettings(); });

const shown = () => machine.setRecolor.mock.lastCall![0] as Recolor | null;

describe('a loaded palette', () => {
  it('is used only by the kind of machine it was picked for', () => {
    pickPalette('c64', 'Amber');
    applyDisplaySettings();
    expect(shown()).toBeNull();
    pickPalette('c64', null);
  });

  it('goes to the machine and the display, and back off again', () => {
    pickPalette('zx8x', 'Amber');
    applyDisplaySettings();
    expect(shown()!.color(0xFFFFFFFF)).toBe(0xFF00B0FF);
    expect(display.setRecolor.mock.lastCall![0]).toBe(shown());
    expect(recolorHtml('color:#ffffff')).toBe('color:#ffb000');
    pickPalette('zx8x', null);
    applyDisplaySettings();
    expect(shown()).toBeNull();
    expect(recolorHtml('color:#ffffff')).toBe('color:#ffffff');
  });

  it('is the same one while nothing about it changes, so a frame blend is not restarted', () => {
    pickPalette('zx8x', 'Amber');
    applyDisplaySettings();
    const first = shown();
    applyDisplaySettings();
    expect(shown()).toBe(first);
  });
});
