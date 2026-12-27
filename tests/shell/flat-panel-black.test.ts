/** A PCW's dark paper is the face of its own tube, so a flat panel has none. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PcwMachine } from '@/machines/pcw/pcw-machine.ts';
import { setMachine } from '@/shell/context.ts';
import { applyDisplaySettings, applyScreenLook } from '@/shell/settings.ts';
import { selectMonitor } from '@/store/monitors.ts';
import * as s from '@/store/settings.ts';

const BLACK = 0xFF000000, GREEN_TUBE = 0xFF0C1C0C;
let pcw: PcwMachine;
/** The border of the picture on screen, which no frame is run to redraw. */
const border = () => new Uint32Array(pcw.pixels.buffer)[0];
const choose = (monitor: string) => { selectMonitor(monitor); applyScreenLook(); };

beforeEach(() => {
  s.setRenderer('webgl');
  s.resetSettingsGroup('monitor');
  pcw = new PcwMachine('pcw8256');
  setMachine(pcw);
  applyDisplaySettings();
  pcw.tick();
});
afterEach(() => { setMachine(null); s.resetSettingsGroup('monitor'); });

describe('black on a flat panel', () => {
  it('follows the monitor chosen, with the machine paused', () => {
    expect(border()).toBe(GREEN_TUBE);
    for (const panel of ['toshiba-t3200', 'stn-laptop']) {
      choose(panel);
      expect(border(), panel).toBe(BLACK);
      choose('cub-1431');
      expect(border(), `${panel}, then a tube`).toBe(GREEN_TUBE);
    }
  });

  it('is there from the start on a machine built while a panel is chosen', () => {
    selectMonitor('toshiba-t3200');
    pcw = new PcwMachine('pcw8256');
    setMachine(pcw);
    applyDisplaySettings();
    pcw.tick();
    expect(border()).toBe(BLACK);
  });

  it('goes with the panel when the Canvas renderer, which has none, takes over', () => {
    choose('toshiba-t3200');
    s.setRenderer('canvas');
    applyDisplaySettings();
    expect(border()).toBe(GREEN_TUBE);
  });
});
