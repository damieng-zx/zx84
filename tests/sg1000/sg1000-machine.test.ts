/**
 * The boards: port decode, interrupts, PAUSE and timing. Expectations are from
 * Charles MacDonald's SC-3000H hardware notes, the TI data manuals and, for the
 * SG-1000's ports, MAME's sg1000 driver.
 */

import { describe, expect, it } from 'vitest';
import type { Sg1000Model } from '@/machines/sg1000/models.ts';
import { IDLE, machineWith, rom } from './helpers.ts';

/** Turn on the VDP's frame interrupt: register 1 = E0. */
function enableFrameInterrupt(m: ReturnType<typeof machineWith>): void {
  m.vdp.writeControl(0xE0);
  m.vdp.writeControl(0x81);
}

describe('SG-1000 and SC-3000 timing', () => {
  it.each([['sg1000', 59_736], ['sc3000', 59_736], ['sc3000-pal', 71_364]] as const)(
    '%s runs %i T-states a frame', (model, frame) => {
      const m = machineWith(rom(0x2000, { 0: IDLE }), model);
      m.tick();
      expect(m.tStatesPerFrame).toBe(frame);
      expect(m.cpu.tStates).toBeGreaterThanOrEqual(frame);
      expect(m.cpu.tStates).toBeLessThan(frame + 12);
    });

  it('is held 30 T-states by the sound chip on a write', () => {
    // OUT (7F),A is 11 T-states.
    const m = machineWith(rom(0x2000, { 0: [0xD3, 0x7F] }));
    m.cpu.step();
    expect(m.cpu.tStates).toBe(41);
  });
});

describe('interrupts', () => {
  const counter = rom(0x2000, {
    0x0000: [0x31, 0x00, 0xC4, 0xED, 0x56, 0xFB, 0x18, 0xFE],              // LD SP,C400 : IM 1 : EI : JR $
    0x0038: [0xF5, 0xDB, 0xBF, 0x21, 0x00, 0xC0, 0x34, 0xF1, 0xFB, 0xC9],  // PUSH AF : IN A,(BF) : INC (C000) : POP AF : EI : RET
    0x0066: [0x21, 0x01, 0xC0, 0x34, 0xED, 0x45],                          // INC (C001) : RETN
  });

  it.each(['sg1000', 'sc3000', 'sc3000-pal'] as const)('takes one frame interrupt a frame on the %s', model => {
    const m = machineWith(counter, model);
    enableFrameInterrupt(m);
    for (let i = 0; i < 5; i++) m.tick();
    expect(m.memory.readByte(0xC000)).toBe(5);
    expect(m.memory.readByte(0xC001)).toBe(0);
  });

  it('takes one NMI for each press of Pause, however long it is held', () => {
    const m = machineWith(counter);
    const key = { code: 'Pause', key: 'Pause', shift: false, ctrl: false, alt: false };
    m.services.input.keyDown(key);
    m.services.input.keyDown(key);   // the host repeating it
    m.tick();
    m.tick();
    expect(m.memory.readByte(0xC001)).toBe(1);
    m.services.input.keyUp(key);
    m.services.input.keyDown(key);
    m.tick();
    expect(m.memory.readByte(0xC001)).toBe(2);
  });
});

describe('SC-3000 ports', () => {
  const sc = (image: Uint8Array | null = null) => machineWith(image ?? rom(0x2000, { 0: IDLE }), 'sc3000');
  const out = (m: ReturnType<typeof sc>, port: number, v: number) => m.cpu.portOut(port, v);

  /** Set the 8255 up as nearly all software does: A and B in, C out. */
  function setUp(m: ReturnType<typeof sc>, row: number): void {
    out(m, 0xDF, 0x92);
    out(m, 0xDE, row);
  }

  it('answers wherever the one address line it looks at is low', () => {
    const m = sc();
    out(m, 0x60, 0x9F);   // A7 low, A6 and A5 high: sound alone
    expect(m.psg.attenuation[0]).toBe(15);
    out(m, 0x60, 0x90);
    expect(m.psg.attenuation[0]).toBe(0);
    out(m, 0xA0, 0x55);   // A6 low: VDP data
    expect(m.vdp.vram[0]).toBe(0x55);
  });

  it('writes to every chip an address reaches', () => {
    const m = sc();
    out(m, 0xDF, 0x92);
    out(m, 0x02, 0x95);   // all three lines low: 8255 port C, VDP data, PSG
    expect(m.ppi.outputLatch(2)).toBe(0x95);
    expect(m.vdp.vram[0]).toBe(0x95);
    expect(m.psg.attenuation[0]).toBe(5);
  });

  it('reads the row port C selects', () => {
    const m = sc();
    m.keyboard.setKey([2, 1], true);    // E
    m.keyboard.setKey([5, 11], true);   // FUNC
    setUp(m, 2);
    expect(m.cpu.portIn(0xDC)).toBe(0xFD);
    expect(m.cpu.portIn(0xDD) & 0x0F).toBe(0x0F);
    out(m, 0xDE, 5);
    expect(m.cpu.portIn(0xDC)).toBe(0xFF);
    expect(m.cpu.portIn(0xDD) & 0x0F).toBe(0x07);
  });

  it('reads the joysticks, row 7, before the 8255 is set up', () => {
    const m = sc();
    m.keyboard.setJoystick('fire', true, 0);
    m.keyboard.setJoystick('left', true, 1);
    expect(m.cpu.portIn(0xDC)).toBe(0xEF);
    expect(m.cpu.portIn(0xDD)).toBe(0x7E);   // tape low, printer lines high
  });

  it('reads FF from the 8255\'s control port', () => {
    const m = sc();
    out(m, 0xDF, 0x92);
    expect(m.cpu.portIn(0xDF)).toBe(0xFF);
  });

  it('sees the 8255 where the VDP answers too, and still clears the VDP\'s status', () => {
    const m = sc();
    setUp(m, 0);
    m.vdp.raiseFrameInterrupt();
    expect(m.cpu.portIn(0x81)).toBe(m.cpu.portIn(0xDD));
    expect(m.vdp.statusRegister & 0x80).toBe(0);
  });

  it('reads the last byte on the bus where nothing answers', () => {
    // IN A,(E0) leaves its own operand; IN B,(C) the refreshed byte at I:R.
    const m = sc(rom(0x2000, { 0: [0xDB, 0xE0, 0x01, 0xE0, 0x00, 0x3E, 0x10, 0xED, 0x47, 0xED, 0x40], 0x1000: new Array(0x80).fill(0x5C) }));
    m.cpu.step();
    expect(m.cpu.a).toBe(0xE0);
    for (let i = 0; i < 4; i++) m.cpu.step();
    expect(m.cpu.b).toBe(0x5C);
  });
});

describe('SG-1000 ports', () => {
  it('has the joysticks at DC and DD, with nothing to select', () => {
    const m = machineWith(rom(0x2000, { 0: IDLE }));
    m.keyboard.setJoystick('up', true, 0);
    m.keyboard.setJoystick('down', true, 1);
    m.keyboard.setJoystick('fire2', true, 1);
    expect(m.cpu.portIn(0xDC)).toBe(0x7E);
    expect(m.cpu.portIn(0xDD)).toBe(0xF7);
  });

  it('gives sound 40-7F and video 80-BF, one chip to an address', () => {
    const m = machineWith(rom(0x2000, { 0: IDLE }));
    m.cpu.portOut(0x40, 0x92);
    expect(m.psg.attenuation[0]).toBe(2);
    m.cpu.portOut(0x80, 0x66);
    expect(m.vdp.vram[0]).toBe(0x66);
    expect(m.psg.attenuation[0]).toBe(2);
    m.cpu.portOut(0x00, 0x9F);   // reaches nothing
    expect(m.psg.attenuation[0]).toBe(2);
  });

  it('plays the first joystick from the arrow keys, Z and X', () => {
    const m = machineWith(rom(0x2000, { 0: IDLE }));
    const key = (code: string, down: boolean) => {
      const e = { code, key: '', shift: false, ctrl: false, alt: false };
      return down ? m.services.input.keyDown(e) : m.services.input.keyUp(e);
    };
    for (const code of ['ArrowRight', 'KeyZ', 'KeyX']) expect(key(code, true)).toBe(true);
    expect(m.cpu.portIn(0xDC)).toBe(0xC7);
    key('KeyZ', false);
    expect(m.cpu.portIn(0xDC)).toBe(0xD7);
    expect(key('KeyQ', true)).toBe(false);
  });
});

describe('media', () => {
  const mount = (model: Sg1000Model, data: Uint8Array, name: string) => {
    const m = machineWith(null, model);
    // Nothing here needs the frame loop.
    m.start = async () => {};
    return { m, result: m.services.media.mount(data, name) };
  };

  it('puts a cartridge in and says what board it is on', async () => {
    const { m, result } = mount('sg1000', rom(0x8000, { 0x1CC3: 'ASCII 1986' }), 'castle.sg');
    expect(await result).toMatchObject({ ok: true, target: 'cartridge', message: expect.stringContaining('8K RAM at 8000') });
    expect(m.services.roms.cartridge!.name).toBe('castle.sg');
    m.services.roms.cartridge!.eject();
    expect(m.memory.cartridgeRom).toBeNull();
  });

  it('refuses an image no cartridge can be and leaves the slot alone', async () => {
    const { m, result } = mount('sg1000', new Uint8Array(0x1E000), 'odd.sg');
    expect(await result).toMatchObject({ ok: false, message: expect.stringContaining('120K') });
    expect(m.memory.cartridgeRom).toBeNull();
  });

  it('has no cassette port on the console', async () => {
    const { m, result } = mount('sg1000', new Uint8Array([0x31]), 'game.bit');
    expect((await result).ok).toBe(false);
    expect(m.services.tape).toBeNull();
  });
});
