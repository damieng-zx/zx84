/** The shell pushes the settings on every change to any of them; the MTX must
 *  only announce its CP/M option when that option actually changed. */

import { describe, it, expect } from 'vitest';
import { MtxMachine } from '@/machines/mtx/mtx-machine.ts';
import type { SettingsView } from '@/machines/machine.ts';

const viewOf = (settings: Record<string, unknown>): SettingsView => ({
  get: <T,>(key: string, def: T): T => (key in settings ? settings[key] as T : def),
});

describe('MTX option announcements', () => {
  it.each([false, true])('says nothing when only the volume changes (CP/M %s)', (cpm) => {
    const m = new MtxMachine('mtx512', null);
    m.applySettings(viewOf({ 'mtx-cpm': cpm }));
    const said: string[] = [];
    m.onStatus = (msg) => { said.push(msg); };
    m.applySettings(viewOf({ 'mtx-cpm': cpm, volume: 20 }));
    expect(said).toEqual([]);
  });

  it('announces CP/M being turned on', () => {
    const m = new MtxMachine('mtx512', null);
    const said: string[] = [];
    m.onStatus = (msg) => { said.push(msg); };
    m.applySettings(viewOf({ 'mtx-cpm': true }));
    expect(said.at(-1)).toBe('CP/M system enabled');
  });
});
