/**
 * A colour map picked while the machine is paused shows on the picture already
 * there, without a frame being run or the picture being drawn from memory again.
 */

import { factoryFor } from '../../machine-factories.ts';
import { describe, expect, it } from 'vitest';
import { Mc6847 } from '@/cores/mc6847.ts';
import type { Mc6883 } from '@/cores/mc6883.ts';
import type { SettingsView } from '@/machines/machine.ts';
import { registry } from '@/machines/registry.ts';
import { SAM_BORDER_LEFT, SAM_BORDER_TOP, SAM_SCREEN_WIDTH } from '@/machines/shared/sam/constants.ts';
import { SamVideo } from '@/machines/shared/sam/video.ts';
import { Spectrum } from '@/machines/spectrum/spectrum.ts';
import type { MachineModel } from '@/models.ts';

const only = (setting: string, value: unknown): SettingsView => ({
  get: <T>(key: string, fallback: T): T => (key === setting ? value as T : fallback),
});
const words = (bytes: Uint8Array) => new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >> 2);

/** A paused 48K whose first picture lines are the 16 colours, which only the
 *  beam could have drawn there: memory holds nothing like it. */
function paused() {
  const s = new Spectrum('zx48k', null);
  const pick = (map: string) => { s.applySettings(only('color-map', map)); return s.refreshColors(); };
  pick('basic');
  const width = s.ula.screenWidth;
  // Basic's red at 0xCD and yellow at 0xFF, as ABGR words.
  words(s.pixels).fill(0xFF0000CD, 0, width).fill(0xFF00FFFF, width, width * 2).fill(0xFF000000, width * 2);
  const lines = () => [0, 1, 2].map(y => words(s.pixels)[y * width]);
  return { s, pick, lines };
}

describe('a colour map picked while paused', () => {
  it('shows at once, not at the next change', () => {
    const { pick, lines } = paused();
    expect(pick('vivid')).toBe(true);
    expect(lines()).toEqual([0xFF0000AA, 0xFF00FFFF, 0xFF000000]);   // red at 0xAA
    expect(pick('measured')).toBe(true);
    expect(lines()).toEqual([0xFF0000BF, 0xFF00FFFF, 0xFF000000]);   // red at 0xBF
    expect(pick('measured')).toBe(false);
  });

  it('keeps what the beam drew when the border size is set to what it was', () => {
    const { s, lines } = paused();
    s.setBorderSize(2);
    expect(lines()).toEqual([0xFF0000CD, 0xFF00FFFF, 0xFF000000]);
  });

  it('shows through frame blend', () => {
    const { s, pick } = paused();
    s.setFrameBlend(true);
    pick('vivid');
    expect(words(s.displayPixels())[0]).toBe(0xFF0000AA);
  });

  it('leaves a picture in the ULAplus palette alone', () => {
    const { s, pick, lines } = paused();
    s.ula.plus = s.ulaplus.rgba;
    pick('vivid');
    expect(lines()[0]).toBe(0xFF0000CD);
  });

  // The CPC Plus has a programmable palette, but draws in the colour map until
  // a program unlocks it. Black, all there is before a ROM is loaded, is 000201
  // from the Gate Array and 000000 in Basic.
  it.each(['cpc6128', 'cpc6128plus'] as MachineModel[])('shows on the %s', (model) => {
    const m = factoryFor(registry.find(e => e.models.includes(model))!)(model, null);
    m.applySettings(only('cpc-color-map', 'gate-array'));
    m.refreshColors();
    words(m.pixels).fill(0xFF010200);
    m.applySettings(only('cpc-color-map', 'basic'));
    m.refreshColors();
    expect(words(m.pixels)[0]).toBe(0xFF000000);
  });
});

describe('artifact colours picked while paused', () => {
  it('change the PMODE 4 lines already drawn', () => {
    const vdg = new Mc6847();
    vdg.ag = vdg.gm0 = vdg.gm1 = vdg.gm2 = vdg.css = true;
    const video = new SamVideo();
    // Pixel pairs: left lit, right lit, both, neither.
    const ram = new Uint8Array(65536).fill(0b10_01_11_00);
    const sam = { lineAddress: 0, endLine() {} } as unknown as Mc6883;
    for (let line = 0; line < 192; line++) video.activeLine(line, vdg, sam, ram);
    const first = (SAM_BORDER_TOP + 100) * SAM_SCREEN_WIDTH + SAM_BORDER_LEFT;
    const row = () => Array.from(video.pixels32.subarray(first, first + 8));

    const [left, , right, , both, , neither] = row();
    expect(new Set([left, right, both, neither]).size).toBe(4);
    expect(video.setArtifact('blue-red', vdg)).toBe(true);
    expect(row()).toEqual([right, right, left, left, both, both, neither, neither]);
    video.setArtifact('off', vdg);
    expect(row()).toEqual([both, neither, neither, both, both, both, neither, neither]);
  });
});
