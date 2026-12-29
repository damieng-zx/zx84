/** The PCW and NC100 draw in the tints of their own screens, which a flat panel does not have. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NC100_LCD_OFF } from '@/machines/nc100/constants.ts';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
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

describe('white on a flat panel', () => {
  it('replaces the NC100\'s grey-green while a panel is chosen, with the machine paused', () => {
    const nc100 = new Nc100Machine('nc100');
    setMachine(nc100);
    applyDisplaySettings();
    nc100.tick();
    const corner = () => nc100.video.pixels[0];
    expect(corner()).toBe(NC100_LCD_OFF);
    choose('toshiba-t3200');
    expect(corner()).toBe(0xFFFFFFFF);
    choose('cub-1431');
    expect(corner()).toBe(NC100_LCD_OFF);
  });
});
