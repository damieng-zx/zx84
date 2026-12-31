/**
 * Status-bar LED declarations per machine.
 *
 * Each machine's descriptor lists the activity indicators its hardware actually
 * has (and its frame probe drives) via `ui.statusLeds`; StatusBar renders only
 * those. These tests lock in that no machine advertises an indicator for absent
 * hardware — the ZX80/81 have no AY or disk, the CPC has no beeper, a 48K
 * Spectrum has no AY, and so on.
 */

import { factoryFor } from './machine-factories.ts';
import { describe, it, expect } from 'vitest';
import { entryForModel, registry } from '@/machines/registry.ts';
import type { MachineModel } from '@/models.ts';
import type { StatusLedId } from '@/machines/machine.ts';

function leds(model: MachineModel): readonly StatusLedId[] {
  return entryForModel(model).descriptor(model).ui.statusLeds;
}

describe('status-bar LED declarations', () => {
  // The TEXT light is also the only button that turns the screen reader on.
  it.each(registry.flatMap(entry => entry.models))('%s has the TEXT button exactly when it can read its screen', (model) => {
    const machine = factoryFor(entryForModel(model))(model, null);
    const reads = machine.services.probe.transcribe !== undefined;
    machine.destroy();
    expect(leds(model).includes('text')).toBe(reads);
  });

  it('ZX80/ZX81 show the cassette and the ZON X-81 chip, but no disk, mouse, joystick or beeper', () => {
    for (const model of ['zx80', 'zx81'] as const) {
      const l = leds(model);
      for (const present of ['kbd', 'text', 'ear', 'load', 'chip'] as const) expect(l).toContain(present);
      for (const absent of ['dsk', 'beep', 'mouse', 'kemp', 'rainbow'] as const) {
        expect(l).not.toContain(absent);
      }
    }
  });

  it('Spectrum shows AY only on 128K-class models', () => {
    expect(leds('zx16k')).not.toContain('chip');
    expect(leds('zx48k')).not.toContain('chip');
    expect(leds('zx128k')).toContain('chip');
    expect(leds('zx128kplus2')).toContain('chip');
    expect(leds('zx128kplus2a')).toContain('chip');
    expect(leds('zx128kplus3')).toContain('chip');
  });

  it('Spectrum shows the DISK indicator only on the +3', () => {
    expect(leds('zx48k')).not.toContain('dsk');
    expect(leds('zx128k')).not.toContain('dsk');
    expect(leds('zx128kplus3')).toContain('dsk');
  });

  it('every Spectrum keeps its Kempston/EAR/rainbow/beep indicators', () => {
    for (const led of ['kemp', 'ear', 'rainbow', 'beep'] as const) {
      expect(leds('zx48k')).toContain(led);
    }
  });

  it('CPC shows AY but never the (absent) beeper', () => {
    for (const model of ['cpc464', 'cpc6128', 'gx4000'] as const) {
      expect(leds(model)).toContain('chip');
      expect(leds(model)).not.toContain('beep');
    }
  });

  it('CPC gates TAPE/DISK by cassette and drive fitment', () => {
    // 6128: drive + cassette; 464: cassette, and the disk LED for a DDI-1 (it
    // stays dark until one is fitted); 464 Plus: cassette alone, as the DDI-1
    // does not work on it; GX4000: neither.
    expect(leds('cpc6128')).toEqual(expect.arrayContaining(['load', 'dsk']));
    expect(leds('cpc464')).toEqual(expect.arrayContaining(['load', 'dsk']));
    expect(leds('cpc464plus')).toContain('load');
    expect(leds('cpc464plus')).not.toContain('dsk');
    expect(leds('gx4000')).not.toContain('load');
    expect(leds('gx4000')).not.toContain('dsk');
  });

  it('MSX shows PSG + cassette, Einstein shows PSG + disk', () => {
    expect(leds('hx-10')).toEqual(expect.arrayContaining(['chip', 'load']));
    expect(leds('hx-10')).not.toContain('dsk');
    expect(leds('einstein-tc01')).toEqual(expect.arrayContaining(['chip', 'dsk']));
    expect(leds('einstein-tc01')).not.toContain('load');
  });

  it('the sound-chip LED is named after its chip', () => {
    const chip = (m: MachineModel) => entryForModel(m).descriptor(m).ui.soundChip;
    expect(chip('zx128k')).toBe('AY-3-8912');
    expect(chip('cpc6128')).toBe('AY-3-8912');
    expect(chip('hx-10')).toBe('AY-3-8910');
    expect(chip('einstein-tc01')).toBe('AY-3-8910');
    expect(chip('zx48k')).toBeUndefined();
    for (const m of ['zx16k', 'zx48k', 'zx128k', 'zx128kplus3', 'cpc6128', 'hx-10', 'einstein-tc01'] as const) {
      const ui = entryForModel(m).descriptor(m).ui;
      expect(ui.statusLeds.includes('chip')).toBe(ui.soundChip !== undefined);
    }
  });
});
