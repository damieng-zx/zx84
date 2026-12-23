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

async function load() {
  return { m: await import('@/store/monitors.ts'), s: await import('@/store/settings.ts') };
}
const reload = () => { vi.resetModules(); return load(); };

describe('the selected monitor', () => {
  it('is the preset picked, Custom once a control moves, and the preset again when it moves back', async () => {
    const { m, s } = await load();
    expect(m.currentMonitor()).toBe('raw');
    m.selectMonitor('arcade');
    expect(m.currentMonitor()).toBe('arcade');
    const was = s.scanlines();
    s.setScanlines(was - 1);
    expect(m.currentMonitor()).toBe('custom');
    s.setScanlines(was);
    expect(m.currentMonitor()).toBe('arcade');
  });

  it('survives a reload', async () => {
    (await load()).m.selectMonitor('seventies-tv');
    expect((await reload()).m.currentMonitor()).toBe('seventies-tv');
  });

  it('switching between built-ins leaves the picture controls to the user', async () => {
    const { m, s } = await load();
    s.setBrightness(20);
    m.selectMonitor('sony-pvm');
    expect([m.currentMonitor(), s.brightness()]).toEqual(['sony-pvm', 20]);
  });
});

describe('saved monitors', () => {
  it('bring back every control, the picture and signal included, after a reload', async () => {
    const { m, s } = await load();
    m.selectMonitor('cub-1431');
    s.setBrightness(-12);
    s.setSignalType('composite');
    s.setGlow(33);
    expect(m.saveMonitor('Bedroom')).toBe(true);
    const saved = m.currentSettings();
    m.selectMonitor('raw');

    const again = await reload();
    again.m.selectMonitor('my:Bedroom');
    expect(again.m.currentMonitor()).toBe('my:Bedroom');
    expect(again.m.currentSettings()).toEqual(saved);
    expect([again.s.brightness(), again.s.signalType(), again.s.glow()]).toEqual([-12, 'composite', 33]);
  });

  it('do not leave their brightness behind on a built-in', async () => {
    const { m, s } = await load();
    s.setBrightness(-12);
    m.saveMonitor('Dim');
    m.selectMonitor('sony-pvm');
    expect([s.brightness(), s.contrast(), s.saturation(), s.gamma()]).toEqual([0, 50, 50, 0]);
  });

  it('identical to a built-in, whichever was picked is the one shown', async () => {
    const { m } = await load();
    m.selectMonitor('arcade');
    m.saveMonitor('Mine');
    expect(m.currentMonitor()).toBe('my:Mine');
    m.selectMonitor('arcade');
    expect(m.currentMonitor()).toBe('arcade');
  });

  it('adjusted, are remembered as where the adjustment started, and can be saved over', async () => {
    const { m, s } = await load();
    m.saveMonitor('Mine');
    s.setGlow(40);
    expect(m.currentMonitor()).toBe('custom');
    expect(m.pickedMonitor()?.name).toBe('Mine');
    m.saveMonitor('Mine');
    expect(m.myMonitors().map(x => [x.name, x.settings.glow])).toEqual([['Mine', 40]]);
  });

  it('deleted, are gone for good but leave the picture as it was', async () => {
    const { m, s } = await load();
    s.setGlow(40);
    m.saveMonitor('Mine');
    m.deleteMonitor('Mine');
    expect([m.currentMonitor(), s.glow()]).toEqual(['custom', 40]);
    expect((await reload()).m.myMonitors()).toEqual([]);
  });

  it('are not cleared by resetting the pane', async () => {
    const { m, s } = await load();
    m.saveMonitor('Mine');
    s.resetSettingsGroup('monitor');
    expect(m.myMonitors()).toHaveLength(1);
  });

  it('keep one saved meanwhile in another tab', async () => {
    const { m } = await load();
    const other = await reload();
    other.m.saveMonitor('Theirs');
    m.saveMonitor('Ours');
    expect(m.myMonitors().map(x => x.name)).toEqual(['Ours', 'Theirs']);
  });

  it('say so when the browser will not store them', async () => {
    const { m } = await load();
    full = true;
    expect(m.saveMonitor('Mine')).toBe(false);
    expect(m.addMonitors([{ name: 'X', settings: m.currentSettings() }])).toBeNull();
    expect(m.myMonitors()).toEqual([]);
  });

  it('start empty when what was stored is damaged', async () => {
    kept.set('zx84-my-monitors', '[{"name":');
    expect((await load()).m.myMonitors()).toEqual([]);
  });
});
