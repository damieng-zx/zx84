/**
 * Vectrex controllers and sound (Phase 6 of docs/plans/vectrex.md).
 *
 * The wiring is the plan's (§1, from the repair manual): each controller's
 * four buttons are the AY's I/O port A lines, active low (bits 0-3 controller
 * 1, bits 4-7 controller 2); controller 1's button 4 is also /FIRQ and
 * controller 2's is VIA CA1; the sticks are pots on the Y side of the 4052,
 * 1X, 1Y, 2X, 2Y, compared with the DAC (signed, right and up positive, as
 * the BIOS's Joy_Analog reports them).
 *
 * The boot tests run the real system ROM from `mcp/.cache/vectrex-system.rom`
 * (see vectrex.test.ts) and skip without it. Their expectations come from the
 * executive's code and its documented RAM: Joy_Digital leaves Vec_Joy_1_X at
 * $C81B (positive right, negative left), Read_Btns leaves Vec_Btn_State at
 * $C80F (bit n-1 set while button n is down), and the cold start sets the
 * music flag only when its frame counter reaches $0101.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, it, expect } from 'vitest';
import { VectrexMachine } from '@/machines/vectrex/vectrex-machine.ts';
import { vectrexEntry } from '@/machines/vectrex/descriptor.ts';
import { joystickFireButtonCount } from '@/machines/machine.ts';

const ROM_PATH = join(process.cwd(), 'mcp', '.cache', 'vectrex-system.rom');
const HAVE_ROM = existsSync(ROM_PATH);

function bare(): VectrexMachine {
  const m = new VectrexMachine('vectrex', null);
  const rom = new Uint8Array(0x2000).fill(0x12); // NOPs
  rom[0x1FFE] = 0xF0; rom[0x1FFF] = 0x00;
  m.loadROM(rom);
  m.reset();
  return m;
}

/** The PSG's I/O port A as a read of register 14 drives it onto the bus. */
function buttonPort(m: VectrexMachine): number {
  m.psg.ay.selectRegister(14);
  return m.psg.readSelected();
}

describe('buttons', () => {
  it('pull their PSG port line low while pressed: controller 1 bits 0-3, controller 2 bits 4-7', () => {
    const m = bare();
    expect(buttonPort(m)).toBe(0xFF);
    m.setButton(0, 1, true);
    expect(buttonPort(m)).toBe(0xFE);
    m.setButton(1, 3, true);
    expect(buttonPort(m)).toBe(0xFE & ~0x40);
    m.setButton(0, 1, false);
    m.setButton(1, 3, false);
    expect(buttonPort(m)).toBe(0xFF);
  });

  it('controller 1 button 4 holds /FIRQ asserted while it is down', () => {
    const m = bare();
    m.setButton(0, 4, true);
    expect(m.cpu.firqLine).toBe(true);
    m.setButton(0, 4, false);
    expect(m.cpu.firqLine).toBe(false);
  });

  it('controller 2 button 4 is CA1: pressing it is a falling edge', () => {
    const m = bare();
    // PCR bit 0 = 0 (reset): CA1 flags a falling edge, IFR bit 1.
    m.setButton(1, 4, true);
    expect(m.via.ifr & 0x02).toBe(0x02);
  });

  it('the joystick path: fire, fire 2, fire 3 and fire 4 are buttons 4, 3, 2 and 1', () => {
    const m = bare();
    const cases: Array<[string, number, number]> = [
      ['fire', 0, 0xF7], ['fire2', 0, 0xFB], ['fire3', 0, 0xFD], ['fire4', 0, 0xFE],
      ['fire', 1, 0x7F], ['fire2', 1, 0xBF], ['fire3', 1, 0xDF], ['fire4', 1, 0xEF],
    ];
    for (const [dir, player, port] of cases) {
      m.joystickPress(dir, true, player);
      expect(buttonPort(m)).toBe(port);
      m.joystickPress(dir, false, player);
      expect(buttonPort(m)).toBe(0xFF);
    }
  });

  it('declares four labelled fire buttons for the Joysticks pane', () => {
    const ui = vectrexEntry.descriptor('vectrex').ui;
    expect(joystickFireButtonCount(ui)).toBe(4);
    expect(ui.joystickButtonLabels).toEqual(['B4', 'B3', 'B2', 'B1']);
  });
});

describe('sticks', () => {
  it('full deflection is ±127 on the stick\'s pots, right and up positive', () => {
    const m = bare();
    m.joystickPress('right', true, 0);
    m.joystickPress('up', true, 0);
    m.joystickPress('left', true, 1);
    m.joystickPress('down', true, 1);
    expect(Array.from(m.analog.pots)).toEqual([127, 127, -127, -127]);
  });

  it('a gamepad axis is proportional', () => {
    const m = bare();
    m.joystickAnalog('x', 0.5, 0);       // half right: 63.5 rounds to 64
    m.joystickAnalog('y', -0.25, 1);     // a quarter up: 31.75 rounds to 32
    expect(Array.from(m.analog.pots)).toEqual([64, 0, 0, 32]);
  });

  it('releasing everything centres the pots and lifts every button', () => {
    const m = bare();
    m.joystickPress('right', true, 0);
    m.setButton(0, 4, true);
    m.releaseJoysticks();
    expect(Array.from(m.analog.pots)).toEqual([0, 0, 0, 0]);
    expect(buttonPort(m)).toBe(0xFF);
    expect(m.cpu.firqLine).toBe(false);
  });
});

describe.skipIf(!HAVE_ROM)('the executive reads them', () => {
  let m: VectrexMachine;
  beforeAll(() => {
    m = new VectrexMachine('vectrex', null);
    m.loadROM(new Uint8Array(readFileSync(ROM_PATH)));
    m.reset();
    m.runUntil(1600);                    // past the logo, into Mine Storm
  }, 60_000);
  const s8 = (v: number) => (v & 0x80 ? v - 256 : v);

  it('Joy_Digital sees the stick: Vec_Joy_1_X positive for right, negative for left', () => {
    m.joystickPress('right', true, 0);
    m.runUntil(3);
    expect(s8(m.memory.ram[0x01B])).toBeGreaterThan(0);
    m.joystickPress('right', false, 0);
    m.joystickPress('left', true, 0);
    m.runUntil(3);
    expect(s8(m.memory.ram[0x01B])).toBeLessThan(0);
  });

  it('Read_Btns sees button 4: Vec_Btn_State bit 3', () => {
    m.releaseJoysticks();
    m.runUntil(2);
    m.joystickPress('fire', true, 0);
    m.runUntil(2);
    expect(m.memory.ram[0x00F] & 0x0F).toBe(0x08);
  });
});

describe.skipIf(!HAVE_ROM)('sound', () => {
  it('the cold start is silent until its frame counter reaches $0101, then the AY plays', () => {
    const m = new VectrexMachine('vectrex', null);
    m.loadROM(new Uint8Array(readFileSync(ROM_PATH)));
    let peak = 0;
    m.audio.pushSample = (l: number) => { peak = Math.max(peak, Math.abs(l)); };
    m.mixer.init(48000);
    m.psg.ay.setSampleRate(48000);
    m.reset();
    m.runUntil(60);                      // the DC filter settles from reset
    peak = 0;
    m.runUntil(180);                     // frame 240: still before $0101
    expect(peak).toBeLessThan(0.001);
    m.runUntil(60);                      // frame 300: the tune has started
    expect(peak).toBeGreaterThan(0.1);
  }, 60_000);
});
