/**
 * The mice of the BBC range, seen from the program's side of the User VIA. The pins
 * are from the AMX Mouse support ROM 2.1 (CB1 and CB2 interrupts, PB0 and PB2 the
 * direction, PB5-7 the buttons) and from the driver on the Master Compact's Welcome
 * disc (PB3 and PB4, PB0-2).
 */

import { describe, expect, it } from 'vitest';
import { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import { bbcDescriptor } from '@/machines/bbc/descriptor.ts';
import type { BbcModel } from '@/machines/bbc/models.ts';
import { createFrameIndicators } from '@/machines/machine.ts';

interface Pins { right: number; up: number; buttons: readonly number[] }
const AMX: Pins = { right: 0x01, up: 0x04, buttons: [0x20, 0x40, 0x80] };
const COMPACT: Pins = { right: 0x08, up: 0x10, buttons: [0x01, 0x02, 0x04] };

const MICE: readonly (readonly [BbcModel, string, Pins])[] = [
  ['bbc-b', 'amx', AMX],
  ['bbc-b-plus', 'amx', AMX],
  ['bbc-master', 'amx', AMX],
  ['bbc-compact', 'compact', COMPACT],
];

/** The machine with no ROM to speak of, and a driver on CB1 and CB2 (falling edges,
 *  as the MOS sets them) that counts the steps. */
function driver(model: BbcModel, pins: Pins, answers = true) {
  const m = new BbcMachine(model, null);
  m.prepare({ get: (_key, fallback) => fallback });
  m.reset();
  const via = m.userVia;
  const at = { x: 0, y: 0 };
  let now = 0;
  const run = (cycles: number): void => {
    for (const end = now + cycles; now < end; now += 4) {
      m.mouse!.tick(now);
      const flags = via.read(13);
      if (!answers || (flags & 0x18) === 0) continue;
      const b = via.read(0);
      if (flags & 0x10) at.x += (b & pins.right) ? 1 : -1;
      if (flags & 0x08) at.y += (b & pins.up) ? 1 : -1;
    }
  };
  return { m, via, at, run, mice: m.services.input.mice! };
}

describe.each(MICE)('the mouse of the %s', (model, id, pins) => {
  it('is offered by the Mouse pane', () => {
    const { ui } = bbcDescriptor(model);
    expect(ui.mouseTypes.map(t => t.id)).toEqual([id]);
    expect(ui.hiddenPanes).not.toContain('mouse-panel');
    expect(ui.statusLeds).toContain('mouse');
  });

  it.each([[7, 0], [-7, 0], [0, 5], [0, -5], [12, 9], [-9, 12]])('steps CB1 and CB2 once for each of %i, %i', (dx, dy) => {
    const d = driver(model, pins);
    d.mice.motion(dx, dy, id);
    d.run(60_000);
    // The host counts down the screen, and the mouse up it.
    expect(d.at).toEqual({ x: dx, y: 0 - dy });
    expect(d.m.mouse!.moving).toBe(false);
    d.m.destroy();
  });

  it('holds a line low for each of its left, middle and right buttons', () => {
    const d = driver(model, pins);
    const seen = [0, 1, 2].map(button => {
      d.mice.button(button, true, id);
      const low = ~d.via.read(0) & 0xFF;
      d.mice.button(button, false, id);
      return low;
    });
    expect(seen).toEqual(pins.buttons);
    d.m.destroy();
  });

  it('lets its buttons go when the host lets go of it, or of everything', () => {
    const d = driver(model, pins);
    d.mice.button(0, true, id);
    d.mice.setMode(null);
    expect(d.via.read(0)).toBe(0xFF);
    d.mice.button(2, true, id);
    d.m.services.input.releaseAll();
    expect(d.via.read(0)).toBe(0xFF);
    d.m.destroy();
  });

  it('looks like an empty port at rest', () => {
    const d = driver(model, pins);
    d.mice.motion(-3, 3, id);
    d.run(60_000);
    expect(d.via.read(0)).toBe(0xFF);
    d.m.destroy();
  });

  it('lights MOUSE for the frame it moves in, however often the lamp is read', () => {
    const d = driver(model, pins);
    const lamp = (): boolean => {
      const out = createFrameIndicators();
      d.m.services.probe.sample(out);
      return out.mouse > 0;
    };
    expect(lamp()).toBe(false);
    d.mice.motion(3, 0, id);
    d.run(5000);
    expect([lamp(), lamp()]).toEqual([true, true]);
    d.m.destroy();
  });

  it('forgets movement that no program answers', () => {
    const d = driver(model, pins, false);
    d.mice.motion(50, 50, id);
    d.run(40_000);
    expect(d.m.mouse!.moving).toBe(false);
    d.m.destroy();
  });
});

it('the Model A, with no user port, has no mouse', () => {
  const m = new BbcMachine('bbc-a', null);
  const { ui } = bbcDescriptor('bbc-a');
  expect(m.services.input.mice).toBeNull();
  expect(ui.mouseTypes).toEqual([]);
  expect(ui.hiddenPanes).toContain('mouse-panel');
  expect(ui.statusLeds).not.toContain('mouse');
  m.destroy();
});
