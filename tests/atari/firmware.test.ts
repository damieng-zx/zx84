/**
 * The choice between Atari's own firmware and Altirra's, on every model.
 *
 * Which Atari revision belongs to which model follows the images' own headers
 * (the XL OS keeps its date at $C002 and its revision at $C00B) and the
 * machines' release dates. The boots need the images, named as the ROM host
 * names them, in ATARI_ROM_DIR or mcp/.cache/atari, and are skipped without.
 */

import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AtariMachine } from '@/machines/atari/atari-machine.ts';
import { atariEntry } from '@/machines/atari/descriptor.ts';
import { ATARI_MODELS, atariFirmwareChoice, atariInfo, type AtariFirmware, type AtariModel } from '@/machines/atari/models.ts';
import { registry } from '@/machines/registry.ts';
import type { SettingsView } from '@/machines/machine.ts';
import { effectiveROMKey, selectedFirmware } from '@/shell/context.ts';
import * as settings from '@/store/settings.ts';

const SETS: readonly AtariFirmware[] = ['altirra', 'atari'];
const COMPUTERS = ATARI_MODELS.filter(m => m !== 'atari5200');

const ATARI_OS: Record<AtariModel, string> = {
  atari400: 'atari/os-rev-b.rom',
  atari800: 'atari/os-rev-b.rom',
  atari600xl: 'atari/xl-os-rev1.rom',
  atari800xl: 'atari/xl-os-rev2.rom',
  atari1200xl: 'atari/xl-os-rev10.rom',
  atari65xe: 'atari/xl-os-rev3.rom',
  atari130xe: 'atari/xl-os-rev3.rom',
  atari800xe: 'atari/xl-os-rev3.rom',
  atari5200: 'atari/5200-bios.rom',
};

afterEach(() => {
  settings.setTextSetting('atari-firmware', 'altirra');
  settings.setTextSetting('atari5200-firmware', 'atari');
});

describe('Atari firmware sets', () => {
  it.each(ATARI_MODELS)('gives the %s its own Atari OS revision', (model) => {
    const builtin = ['atari600xl', 'atari800xl', 'atari65xe', 'atari130xe', 'atari800xe'].includes(model);
    expect(atariEntry.romSources(model, undefined, 'atari'))
      .toEqual(builtin ? [ATARI_OS[model], 'atari/basic-rev-c.rom'] : [ATARI_OS[model]]);
  });

  it('puts BASIC of the same set in the 400, 800 and 1200XL\'s cartridge slot', () => {
    for (const model of ['atari400', 'atari800', 'atari1200xl'] as const) {
      expect(atariEntry.bootCartridgeSource(model, undefined, 'atari')).toBe('atari/basic-rev-c.rom');
      expect(atariEntry.bootCartridgeSource(model, undefined, 'altirra')).toBe('atari/altirra-basic.rom');
    }
    expect(atariEntry.bootCartridgeSource('atari5200', undefined, 'atari')).toBeUndefined();
  });

  it('starts the computers on Altirra\'s and the 5200 on Atari\'s until told otherwise', () => {
    for (const model of COMPUTERS) {
      expect(atariEntry.romSources(model)).toEqual(atariEntry.romSources(model, undefined, 'altirra'));
    }
    expect(atariEntry.romSources('atari5200')).toEqual(['atari/5200-bios.rom']);
    expect(atariEntry.romSources('atari5200', undefined, 'altirra')).toEqual(['atari/altirra-5200.rom']);
  });

  it('names the sockets after the set that is in', () => {
    const labels = (model: AtariModel, set: AtariFirmware) => {
      const m = new AtariMachine(model);
      const { setting } = atariFirmwareChoice(model);
      const view: SettingsView = { get: <T,>(key: string, fallback: T) => (key === setting ? set as T : fallback) };
      m.prepare(view);
      const out = m.services.roms.sidewaysSlots.map(s => s.label);
      m.destroy();
      return out;
    };
    expect(labels('atari800xl', 'atari')).toEqual(['Atari XL OS rev 2', 'Atari BASIC rev C']);
    expect(labels('atari800', 'altirra')).toEqual(['AltirraOS 3.44 (400/800)', 'Altirra BASIC 1.59']);
    expect(labels('atari5200', 'altirra')).toEqual(['Altirra 5200 OS']);
  });
});

describe('storing each firmware set apart', () => {
  it('keeps the key an existing user\'s ROMs are under for the default set', () => {
    for (const model of ATARI_MODELS) expect(effectiveROMKey(model, 'us')).toBe(model);
  });

  it('keys the other set separately, and the 5200 by its own setting', () => {
    settings.setTextSetting('atari-firmware', 'atari');
    expect(effectiveROMKey('atari800', 'uk')).toBe('atari800-atari');
    expect(effectiveROMKey('atari800', 'us')).toBe('atari800-atari');
    expect(effectiveROMKey('atari5200', 'us')).toBe('atari5200');
    settings.setTextSetting('atari5200-firmware', 'altirra');
    expect(effectiveROMKey('atari5200', 'us')).toBe('atari5200-altirra');
  });

  it('falls back to the default for a value that is no set', () => {
    settings.setTextSetting('atari-firmware', 'nonsense');
    expect(selectedFirmware('atari800')).toBe('altirra');
    expect(effectiveROMKey('atari800')).toBe('atari800');
  });

  it('leaves machines with one firmware set as they were', () => {
    for (const entry of registry) {
      if (entry.kind === 'atari') continue;
      for (const model of entry.models) expect(selectedFirmware(model)).toBeUndefined();
    }
    expect(effectiveROMKey('zx128kplus3', 'es')).toBe('zx128kplus2a-es');
  });
});

// ── Boots ────────────────────────────────────────────────────────────────────

const DIRS = [process.env.ATARI_ROM_DIR, resolve(__dirname, '../../mcp/.cache/atari')].filter((d): d is string => !!d);
function image(source: string): Uint8Array | null {
  const path = DIRS.map(d => resolve(d, source.split('/').pop()!)).find(p => existsSync(p));
  return path ? new Uint8Array(readFileSync(path)) : null;
}

describe.each(SETS)('booting on %s firmware', { timeout: 30_000 }, (set) => {
  const ready = set === 'atari' ? 'READY' : 'Ready';
  for (const model of COMPUTERS) {
    const roms = atariEntry.romSources(model, undefined, set).map(image);
    const cartSource = atariEntry.bootCartridgeSource(model, undefined, set);
    const cart = cartSource ? image(cartSource) : null;
    const have = roms.every(r => r !== null) && (!cartSource || cart !== null);
    it.skipIf(!have).each(['ntsc', 'pal'] as const)(`brings the ${atariInfo(model).name} to BASIC (%s)`, (region) => {
      const m = new AtariMachine(model, null, region);
      try {
        m.services.roms.installSystemRom(new Uint8Array(roms.flatMap(r => [...r!])));
        m.reset();
        if (cart) m.services.roms.cartridge.insert(cart, '');
        m.setSpeedMultiplier(0);
        for (let f = 0; f < 200; f++) m.tick();
        expect(m.ocrScreenForMcp().split('\n').map(r => r.trim())).toContain(ready);
      } finally {
        m.destroy();
      }
    });
  }

  const bios = image(atariEntry.romSources('atari5200', undefined, set)[0]);
  it.skipIf(!bios)('starts a cartridge on the 5200', () => {
    const cart = new Uint8Array(0x8000);
    cart.set([0x4C, 0x00, 0x40], 0); // JMP $4000
    cart.set([0x00, 0x40], 0x7FFE);
    const m = new AtariMachine('atari5200', null, 'ntsc');
    try {
      m.services.roms.installSystemRom(bios!);
      m.reset();
      m.services.roms.cartridge.insert(cart, 'test.a52');
      for (let f = 0; f < 700 && m.cpu.pc !== 0x4000; f++) m.tick();
      expect(m.cpu.pc).toBe(0x4000);
    } finally {
      m.destroy();
    }
  });
});
