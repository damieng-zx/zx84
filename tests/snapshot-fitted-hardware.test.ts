/**
 * RAM boards against the settings push. The shell calls applySettings() on every
 * settings change (a volume step included), so:
 *  - asking for the board that is already fitted must not touch its contents;
 *  - a snapshot that fits a different board must record it as the setting, or
 *    the next push takes the board out of the running program.
 */

import { describe, it, expect } from 'vitest';
import { Plus4Machine } from '@/machines/plus4/plus4-machine.ts';
import { Coco3Machine } from '@/machines/coco/coco3-machine.ts';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { AtomMachine } from '@/machines/atom/atom-machine.ts';
import { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';

type Settings = Record<string, unknown>;

const viewOf = (settings: Settings): SettingsView => ({
  get: <T,>(key: string, def: T): T => (key in settings ? settings[key] as T : def),
});

/** A host that stores a setting and pushes the whole set back at once, as the
 *  shell does. */
function hostFor(machine: { applySettings(view: SettingsView): void }, settings: Settings): MachineHost {
  const store = (key: string, value: unknown): void => {
    settings[key] = value;
    machine.applySettings(viewOf(settings));
  };
  return { setStatus: () => {}, setFlagSetting: store, setTextSetting: store } as unknown as MachineHost;
}

describe('Plus/4 256K expansion', () => {
  it('keeps its RAM and bank register when an unrelated setting changes', () => {
    const m = new Plus4Machine('plus4', null);
    m.applySettings(viewOf({ 'plus4-expansion': 'hannes', volume: 70 }));
    m.memory.writeByte(0xFD16, 0);        // Hannes register: bank 0 at $1000 up
    m.memory.writeByte(0x5000, 0xAA);
    m.applySettings(viewOf({ 'plus4-expansion': 'hannes', volume: 60 }));
    expect(m.memory.expansionRegister).toBe(0);
    expect(m.memory.readByte(0x5000)).toBe(0xAA);
  });

  it('stays fitted, with its RAM, after a snapshot that had it', async () => {
    const a = new Plus4Machine('plus4', null);
    a.applySettings(viewOf({ 'plus4-expansion': 'csory' }));
    a.memory.writeByte(0xFD16, 0);
    a.memory.writeByte(0x5000, 0x5A);

    const settings: Settings = { 'plus4-expansion': 'none' };
    const b = new Plus4Machine('plus4', null);
    b.applySettings(viewOf(settings));
    b.attachHost(hostFor(b, settings));
    expect(await b.services.snapshots.restoreSync!(a.services.snapshots.saveSync!()!)).toBe(true);
    b.applySettings(viewOf({ ...settings, volume: 10 }));

    expect(b.memoryExpansion).toBe('csory');
    expect(b.memory.readByte(0x5000)).toBe(0x5A);
  });
});

describe('CoCo 3 RAM', () => {
  it('stays at 512K, with its contents, after a snapshot of a 512K machine', async () => {
    const a = new Coco3Machine(null);
    a.applySettings(viewOf({ 'coco3-512k': true }));
    a.memory.ram[0x1234] = 0x77;

    const settings: Settings = { 'coco3-512k': false };
    const b = new Coco3Machine(null);
    b.applySettings(viewOf(settings));
    b.attachHost(hostFor(b, settings));
    expect(await b.services.snapshots.restoreSync!(a.services.snapshots.saveSync!()!)).toBe(true);
    b.applySettings(viewOf({ ...settings, volume: 10 }));

    expect(b.ramSize).toBe(512);
    expect(b.memory.ram[0x1234]).toBe(0x77);
  });
});

describe('SAM Coupé RAM', () => {
  it.each([['256k', '512k', 256], ['512k', '256k', 512]] as const)('of a %s snapshot stays fitted on a %s machine', async (saved, fitted, kb) => {
    const a = new SamCoupeMachine('sam-coupe');
    a.applySettings(viewOf({ 'sam-ram': saved, 'sam-one-meg': true }));
    a.memory.getRamBank(kb / 16 - 1)[5] = 0x77;
    a.memory.getRamBank(kb / 16 + 63)[5] = 0x78;

    const settings: Settings = { 'sam-ram': fitted, 'sam-one-meg': false };
    const b = new SamCoupeMachine('sam-coupe');
    b.applySettings(viewOf(settings));
    b.attachHost(hostFor(b, settings));
    expect(await b.services.snapshots!.restoreSync!(a.services.snapshots!.saveSync!()!)).toBe(true);
    b.applySettings(viewOf({ ...settings, volume: 10 }));

    expect(b.memory.ramKb).toBe(kb);
    expect(b.memory.getRamBank(kb / 16 - 1)[5]).toBe(0x77);
    expect(b.memory.getRamBank(kb / 16 + 63)[5]).toBe(0x78);
  });
});

describe('Atom RAM', () => {
  it.each([['2k', '12k', 2], ['12k', '2k', 12], ['40k', '12k', 40]] as const)('of a %s snapshot stays fitted on a %s machine', async (saved, fitted, kb) => {
    const a = new AtomMachine('atom', null);
    a.applySettings(viewOf({ 'atom-ram': saved }));

    const settings: Settings = { 'atom-ram': fitted };
    const b = new AtomMachine('atom', null);
    b.applySettings(viewOf(settings));
    b.attachHost(hostFor(b, settings));
    expect(await b.services.snapshots.restoreSync!(a.services.snapshots.saveSync!()!)).toBe(true);
    b.applySettings(viewOf({ ...settings, volume: 10 }));

    expect(b.memory.ramKb).toBe(kb);
  });
});

describe('TI-99/4A 32K expansion', () => {
  it('stays fitted, with its RAM, after a snapshot that had it', async () => {
    const a = new Ti99Machine('ti99-4a', null);
    a.applySettings(viewOf({ 'ti99-32k': true }));
    a.memory.writeByte(0xA123, 0x5A);

    const settings: Settings = { 'ti99-32k': false };
    const b = new Ti99Machine('ti99-4a', null);
    b.applySettings(viewOf(settings));
    b.attachHost(hostFor(b, settings));
    expect(await b.services.snapshots!.restoreSync!(a.services.snapshots!.saveSync!()!)).toBe(true);
    b.applySettings(viewOf({ ...settings, volume: 10 }));

    expect(settings['ti99-32k']).toBe(true);
    expect(b.memory.readByte(0xA123)).toBe(0x5A);
  });
});

describe('TI-99/4A speech synthesizer', () => {
  it('stays fitted after a snapshot that had it', async () => {
    const a = new Ti99Machine('ti99-4a', null);
    a.applySettings(viewOf({ 'ti99-speech': true }));

    const settings: Settings = { 'ti99-speech': false };
    const b = new Ti99Machine('ti99-4a', null);
    b.applySettings(viewOf(settings));
    b.attachHost(hostFor(b, settings));
    expect(await b.services.snapshots!.restoreSync!(a.services.snapshots!.saveSync!()!)).toBe(true);
    b.applySettings(viewOf({ ...settings, volume: 10 }));

    expect([settings['ti99-speech'], b.speech.fitted]).toEqual([true, true]);
  });
});
