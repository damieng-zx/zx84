/**
 * The TRS-80's Hardware-pane fit (options.ts): RAM, the Expansion Interface
 * or disk drives, the Model I lowercase modification, and the field rate the
 * browser paces frames at.
 *
 * Expectations: Radio Shack sold the Model I with 4K or 16K in the keyboard
 * unit and 16K or 32K more in the Expansion Interface (so 32K and 48K need
 * the interface), and the Model III with 16K, 32K or 48K; RAM that is not
 * fitted reads 0xFF, which is how the ROM's power-up probe finds the top.
 * A stock Model I video RAM makes bit 6 NOT(bit 5 OR bit 7) (Technical
 * Reference Handbook), so 0x61 reads back 0x21; the lowercase modification
 * stores it. Both models scan 264 lines of 15.84 kHz: 60 fields a second.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SettingsView } from '@/machines/machine.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import type { Trs80Model } from '@/machines/trs80/models.ts';
import { trs80ScreenText } from '@/ocr/trs80.ts';

function view(settings: Record<string, unknown>): SettingsView {
  return { get: <T>(key: string, fallback: T) => (key in settings ? settings[key] as T : fallback) };
}

function fitted(model: Trs80Model, settings: Record<string, unknown> = {}): Trs80Machine {
  const m = new Trs80Machine(model, null);
  m.prepare(view(settings));
  return m;
}

/** The highest address from 0x4000 that keeps what is written to it. */
function ramTop(m: Trs80Machine): number {
  let top = 0x3FFF;
  for (let a = 0x4000; a <= 0xFFFF; a += 0x400) {
    m.memory.writeByte(a, 0x5A);
    if (m.memory.readByte(a) !== 0x5A) break;
    top = a + 0x3FF;
  }
  return top;
}

describe('field rate', () => {
  for (const model of ['trs80m1', 'trs80m3'] as const) {
    it(`paces the ${model} at 60 fields a second`, () => {
      const hz = (new Trs80Machine(model, null) as unknown as { frameHz: number }).frameHz;
      expect(hz).toBeCloseTo(60, 1);
    });
  }
});

describe('RAM', () => {
  it('gives a Model I as shipped 16K, and 48K once the Expansion Interface is in', () => {
    const m = fitted('trs80m1');
    expect(ramTop(m)).toBe(0x7FFF);
    expect(m.disksFitted).toBe(false);
    expect(ramTop(fitted('trs80m1', { 'trs80-expansion': true }))).toBe(0xFFFF);
  });

  it('fits 4K on a Model I', () => {
    expect(ramTop(fitted('trs80m1', { 'trs80-ram': '4' }))).toBe(0x4FFF);
  });

  it('plugs the Expansion Interface in for 32K or 48K on a Model I', () => {
    const m32 = fitted('trs80m1', { 'trs80-ram': '32' });
    expect(m32.disksFitted).toBe(true);
    expect(ramTop(m32)).toBe(0xBFFF);
    const m48 = fitted('trs80m1', { 'trs80-ram': '48' });
    expect(m48.disksFitted).toBe(true);
    expect(ramTop(m48)).toBe(0xFFFF);
  });

  it('keeps 16K with an Expansion Interface that has no RAM', () => {
    const m = fitted('trs80m1', { 'trs80-ram': '16', 'trs80-expansion': true });
    expect(m.disksFitted).toBe(true);
    expect(ramTop(m)).toBe(0x7FFF);
  });

  it('gives a Model III 48K as shipped, and 16K or 32K when chosen', () => {
    expect(ramTop(fitted('trs80m3'))).toBe(0xFFFF);
    expect(ramTop(fitted('trs80m3', { 'trs80-ram': '16' }))).toBe(0x7FFF);
    expect(ramTop(fitted('trs80m3', { 'trs80-ram': '32' }))).toBe(0xBFFF);
  });

  it('takes a size the model was not sold with as shipped (4K on a Model III)', () => {
    expect(ramTop(fitted('trs80m3', { 'trs80-ram': '4' }))).toBe(0xFFFF);
  });

  it('fits the Model III disk drives from the setting', () => {
    expect(fitted('trs80m3').disksFitted).toBe(false);
    expect(fitted('trs80m3', { 'trs80-expansion': true }).disksFitted).toBe(true);
  });
});

describe('the lowercase modification', () => {
  it('makes a stock Model I store 0x61 as 0x21', () => {
    const m = fitted('trs80m1');
    m.memory.writeByte(0x3C00, 0x61);
    expect(m.memory.readByte(0x3C00)).toBe(0x21);
  });

  it('stores all of 0x61 with the modification', () => {
    const m = fitted('trs80m1', { 'trs80-lowercase': true });
    m.memory.writeByte(0x3C00, 0x61);
    expect(m.memory.readByte(0x3C00)).toBe(0x61);
  });
});

const CACHE = join(import.meta.dirname, '../../mcp/.cache/trs80');

describe.skipIf(!existsSync(join(CACHE, 'level2.rom')))('the Level II ROM on a 4K Model I', () => {
  it('sizes memory under 4K', () => {
    const m = fitted('trs80m1', { 'trs80-ram': '4' });
    m.loadROM(new Uint8Array(readFileSync(join(CACHE, 'level2.rom'))));
    m.reset();
    const type = (s: string) => {
      for (const ch of s) { m.keyboard.charDown(ch); m.runUntil(3); m.keyboard.charUp(ch); m.runUntil(3); }
    };
    m.runUntil(30);
    type('\n');
    m.runUntil(60);
    type('PRINT MEM\n');
    m.runUntil(10);
    const screen = trs80ScreenText(m.memory.getVram(), false);
    const mem = Number(/^\s*(\d+)\s*$/m.exec(screen.split('READY').slice(-2)[0] ?? '')?.[1]);
    expect(mem, screen).toBeGreaterThan(2000);
    expect(mem, screen).toBeLessThan(4096);
  });
});
