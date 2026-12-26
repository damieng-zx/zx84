/**
 * Einstein joysticks: the TC-01's ADC0844 at ports 0x38-0x3F, the fire
 * buttons on status port 0x20 (bits 0/1, active low) with their interrupt,
 * and the Einstein 256's digital ports 0x30/0x32 and pseudo-ADC.
 *
 * The ADC0844's MUX address (b2 set = single-ended, b1-b0 the channel) starts
 * a conversion; the result is read back once INTR has asserted (ADC0844 data
 * sheet). Two channels go to each analogue socket (TC-01 Hardware Manual, page
 * C.1). The 256's port bits (b0 up, b1 down, b2 left, b3 right, b4 fire) and
 * the pseudo-ADC are in Appendix K of the Einstein 256 Owners Manual, page xl,
 * and its channels again under ADC on page 105. The 256 mimics the TC-01, so
 * its axis directions stand for both: X 0 at left, Y 255 at up.
 *
 * Neither MOS 1.x nor MOS 2.1 has a joystick routine to run instead (MOS 2.1
 * touches 0x30 and 0x32 only for its printer).
 */

import { describe, it, expect } from 'vitest';
import { EinsteinMachine } from '@/machines/einstein/einstein-machine.ts';

function machine(model: 'einstein-tc01' | 'einstein-256'): EinsteinMachine {
  const m = new EinsteinMachine(model, null);
  m.turbo = true;
  const rom = new Uint8Array(0x4000);
  rom.set([0xF3, 0x18, 0xFE], 0);              // DI; JR $
  m.loadROM(rom);
  m.reset();
  return m;
}

/** Start a conversion on `channel`, let it finish, read the result. */
function convert(m: EinsteinMachine, channel: number): number {
  m.cpu.portOut(0x38, 0x04 | channel);
  m.tick();
  return m.cpu.portIn(0x38);
}

describe('Einstein TC-01 ADC0844 joysticks', () => {
  it('converts a centred stick to 0x80 on every channel', () => {
    const m = machine('einstein-tc01');
    expect([0, 1, 2, 3].map(c => convert(m, c))).toEqual([0x80, 0x80, 0x80, 0x80]);
  });

  it('player 1 is channels 1/2, player 2 channels 3/4: X 0 at left, Y 0xFF at up', () => {
    const m = machine('einstein-tc01');
    const joy = m.services.input.joystick!;
    joy.press('left', true, 'kempston', 0);
    joy.press('up', true, 'kempston', 0);
    joy.press('right', true, 'kempston', 1);
    joy.press('down', true, 'kempston', 1);
    expect([0, 1, 2, 3].map(c => convert(m, c))).toEqual([0x00, 0xFF, 0xFF, 0x00]);
  });

  it('a gamepad axis is proportional', () => {
    const m = machine('einstein-tc01');
    m.services.input.joystick!.analog!('x', 0.5, 0);    // (0.5 + 1) / 2 × 255
    expect(convert(m, 0)).toBe(191);
  });

  it('keeps the result latched until the next conversion ends', () => {
    const m = machine('einstein-tc01');
    const joy = m.services.input.joystick!;
    expect(convert(m, 0)).toBe(0x80);
    joy.press('right', true, 'kempston', 0);
    expect(m.cpu.portIn(0x3C)).toBe(0x80);             // A0-A2 mirror; not reconverted
    expect(convert(m, 0)).toBe(0xFF);
  });

  it('fire pulls status bit 0 (player 1) or bit 1 (player 2) low and raises the fire request', () => {
    const m = machine('einstein-tc01');
    const joy = m.services.input.joystick!;
    expect(m.cpu.portIn(0x20) & 0x03).toBe(0x03);
    joy.press('fire', true, 'kempston', 1);
    expect(m.cpu.portIn(0x20) & 0x03).toBe(0x01);
    joy.press('fire', true, 'kempston', 0);
    expect(m.cpu.portIn(0x20) & 0x03).toBe(0x00);
    m.scanBoardInterrupts();
    expect(m.boardIntPending & 0x04).toBe(0x04);
  });
});

describe('Einstein 256 joystick ports', () => {
  it('reads directions and fire, active low, player 1 on port 0x32 and player 2 on 0x30', () => {
    const m = machine('einstein-256');
    const joy = m.services.input.joystick!;
    expect(m.cpu.portIn(0x32) & 0x1F).toBe(0x1F);
    joy.press('up', true, 'kempston', 0);
    joy.press('right', true, 'kempston', 0);
    joy.press('fire', true, 'kempston', 0);
    expect(m.cpu.portIn(0x32) & 0x1F).toBe(0x1F & ~0x01 & ~0x08 & ~0x10);
    expect(m.cpu.portIn(0x30) & 0x1F).toBe(0x1F);
    expect(m.cpu.portIn(0x20) & 0x03).toBe(0x02);        // player 1's fire is status bit 0
    joy.press('left', true, 'kempston', 1);
    joy.press('down', true, 'kempston', 1);
    expect(m.cpu.portIn(0x30) & 0x1F).toBe(0x1F & ~0x02 & ~0x04);
  });

  /** The pseudo-ADC's data register for each control value, 4 to 7. */
  function readChannels(m: EinsteinMachine): number[] {
    return [4, 5, 6, 7].map((selection) => {
      m.cpu.portOut(0x38, selection);
      return m.cpu.portIn(0x38);
    });
  }

  it('the pseudo-ADC reads 127 on every channel with no joystick moved', () => {
    expect(readChannels(machine('einstein-256'))).toEqual([127, 127, 127, 127]);
  });

  // "0 represents left, or down, as appropriate; 127 the centre position; and
  // 255 right, or up". Left/right is the first of a joystick's two channels.
  it.each([
    ['left', 1, [0, 127, 127, 127]],
    ['right', 1, [255, 127, 127, 127]],
    ['down', 1, [127, 0, 127, 127]],
    ['up', 1, [127, 255, 127, 127]],
    ['left', 2, [127, 127, 0, 127]],
    ['right', 2, [127, 127, 255, 127]],
    ['down', 2, [127, 127, 127, 0]],
    ['up', 2, [127, 127, 127, 255]],
    ['fire', 1, [127, 127, 127, 127]],
  ])('the pseudo-ADC with %s held by player %i', (dir, player, expected) => {
    const m = machine('einstein-256');
    m.services.input.joystick!.press(dir, true, 'kempston', player - 1);
    expect(readChannels(m)).toEqual(expected);
  });

  it('the pseudo-ADC returns only its three values for a proportional stick', () => {
    const m = machine('einstein-256');
    const joy = m.services.input.joystick!;
    for (const [x, expected] of [[-1, 0], [-0.5, 0], [-0.4, 127], [0.4, 127], [0.5, 255], [1, 255]]) {
      joy.analog!('x', x, 0);
      expect(readChannels(m)[0]).toBe(expected);
    }
  });

  it('the pseudo-ADC reads the stick as it is at the time of the read', () => {
    const m = machine('einstein-256');
    m.cpu.portOut(0x38, 4);
    m.services.input.joystick!.press('right', true, 'kempston', 0);
    expect(m.cpu.portIn(0x38)).toBe(255);
  });
});
