/**
 * A palette loaded from a file has to work on every machine: each one's list of
 * colours must be the ones it really draws, in the order its software numbers
 * them, or a palette made for it lands on the wrong colours.
 */

import { factoryFor } from './machine-factories.ts';
import { describe, expect, it } from 'vitest';
import { registry } from '@/machines/registry.ts';
import { packColors, Recolor } from '@/display/recolor.ts';
import type { MachineModel } from '@/models.ts';

const models = registry.flatMap(entry => entry.models.map(model => [model, entry] as const));

/** Machines whose software mixes its own colours, or that draw shades: no list. */
const NO_LIST = new Set<MachineModel>(['cpc464plus', 'cpc6128plus', 'gx4000', 'einstein-256', 'nms-8245', 'vectrex']);

/** How many colours each machine's software can number. */
const COUNT: Record<string, number> = {
  spectrum: 16, cpc: 27, einstein: 16, msx: 16, zx8x: 2, mtx: 16, lynx: 8, 'jupiter-ace': 2, pcw: 2, bbc: 8,
  electron: 8, 'acorn-system': 8, apple2: 16, apple1: 2, enterprise: 256, atari: 256, c64: 16, vic20: 16, c128: 16,
  atom: 9, oric: 8, plus4: 128, trs80: 2, dragon: 12, coco: 12, pet: 2,
  atari2600: 128, apple3: 16, osborne: 3, mz80: 2, colecovision: 16, ti99: 16, sg1000: 16, thomson: 16,
};

describe.each(models)('%s', (model, entry) => {
  const machine = factoryFor(entry)(model, null);
  const list = machine.hardwareColors;

  it('lists as many colours as its software can number', () => {
    expect(list?.length).toBe(NO_LIST.has(model) ? undefined : model === 'coco3' ? 64 : COUNT[entry.kind]);
  });

  it('draws in the colours of a loaded palette', () => {
    machine.tick();
    machine.tick();
    const palette = packColors([0x102030, 0xF0E0D0, 0x804020, 0x208040, 0x3050C0, 0xC0A020]);
    const shown = new Recolor(palette, list).apply(machine.pixels);
    expect(shown.length).toBe(machine.pixels.length);
    const words = new Set(new Uint32Array(shown.buffer));
    expect([...words].every(c => palette.includes(c))).toBe(true);
  });
});

describe('the order of the colours', () => {
  const colorsOf = (model: MachineModel) => {
    const list = factoryFor(registry.find(e => e.models.includes(model))!)(model, null).hardwareColors!;
    return Array.from(list, c => (typeof c === 'number' ? [c] : c).map(v => v >>> 0));
  };
  /** Which of red, green and blue are more than half lit. */
  const lit = (c: number) => [c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF].map(v => (v > 0x90 ? 'RGB'[[c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF].indexOf(v)] : '')).join('');

  it('is BASIC\'s INK numbering on a CPC, with every hardware value taken in', () => {
    const cpc = colorsOf('cpc6128');
    // From the user guide: 0 black, 6 bright red, 18 bright green, 2 bright blue, 13 white (grey), 26 bright white.
    expect(cpc[6].map(lit)).toEqual(['R']);
    expect(cpc[18].map(lit)).toEqual(['G']);
    expect(cpc[2].map(lit)).toEqual(['B']);
    expect(cpc[24][0] & 0xFFFF).toBeGreaterThan(0xF000);   // bright yellow: red and green
    expect(cpc.flat().length).toBe(32);
  });

  it('is blue, red, magenta, green, cyan, yellow on a Spectrum and red, green, yellow, blue, magenta, cyan on a BBC', () => {
    expect(colorsOf('zx48k').slice(8, 15).map(c => c[0])).toEqual(
      [...packColors([0x000000, 0x0000FF, 0xFF0000, 0xFF00FF, 0x00FF00, 0x00FFFF, 0xFFFF00])]);
    expect(colorsOf('bbc-b').map(c => c[0])).toEqual(
      [...packColors([0x000000, 0xFF0000, 0x00FF00, 0xFFFF00, 0x0000FF, 0xFF00FF, 0x00FFFF, 0xFFFFFF])]);
  });

  it('leaves out the see-through colour 0 of a TMS9918', () => {
    expect(colorsOf('hx-10')[0]).toEqual([0]);
  });
});
