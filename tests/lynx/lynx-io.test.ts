/**
 * The Lynx's port decode. The keyboard is the reason this is unusual: there is
 * no line-select register, so the line rides in A8-A11 of a read at port 0x80.
 */

import { describe, it, expect, vi } from 'vitest';
import { LynxMachine } from '@/machines/lynx/lynx-machine.ts';
import type { LynxModel } from '@/machines/lynx/models.ts';

function machine(model: LynxModel = 'lynx48'): LynxMachine {
  const m = new LynxMachine(model, null);
  m.loadROM(new Uint8Array(0x4000));
  m.reset();
  return m;
}

describe('Lynx port I/O', () => {
  it('reads the keyboard line named by A8-A11 of a read at 0x80', () => {
    const m = machine();
    m.keyboard.setKey(3, 5, true);
    expect(m.cpu.portIn(0x0380)).toBe(0xdf);   // line 3, bit 5 low
    expect(m.cpu.portIn(0x0480)).toBe(0xff);   // any other line is idle
    // A12-A15 are mirror, so the same line answers from the top of the map.
    expect(m.cpu.portIn(0xf380)).toBe(0xdf);
  });

  it('counts keyboard reads for the KEY activity light', () => {
    const m = machine();
    m.activity.kbdReads = 0;
    m.cpu.portIn(0x0080);
    m.cpu.portIn(0x0180);
    expect(m.activity.kbdReads).toBe(2);
  });

  it('takes the 48K bank port at 0xFF as well as 0x7F', () => {
    // The ROM writes FF7Fh; Centipede and Pengo (Play It!) write FFFFh.
    const m = machine();
    m.cpu.portOut(0xffff, 0x03);                 // d = 03h ^ 31h: blue and red take the writes
    m.memory.writeByte(0xa000, 0x5a);
    expect(m.memory.planes.blue[0]).toBe(0x5a);
    m.cpu.portOut(0xff7f, 0x00);                 // back to program RAM
    m.memory.writeByte(0xa000, 0xa5);
    expect(m.memory.planes.blue[0]).toBe(0x5a);
  });

  it('sends port 0x84 to the DAC, or to the tape once the motor runs', () => {
    const m = machine();
    // The DAC latch (a 40174 hex flip-flop) takes D0-D5 only: 0x5a's D6 is lost.
    m.cpu.portOut(0x0084, 0x5a);
    expect(m.dacLevel).toBe(0x1a);

    m.cpu.portOut(0x0080, 0x02);               // 48K motor bit
    expect(m.tapeMotorOn).toBe(true);
    m.cpu.portOut(0x0084, 0x7f);
    expect(m.dacLevel).toBe(0x1a);             // held: that write went to tape
  });

  it('puts the 48K cassette input on bit 0 of keyboard line 0 only', () => {
    // MAME camplynx.cpp port80_r: the tape replaces bit 0 of line 0 while the
    // motor runs; every other line still reads its own keys.
    const m = machine();
    vi.spyOn(m, 'cassetteInput').mockReturnValue(true);   // tape level high
    m.cpu.portOut(0x0080, 0x02);               // 48K motor bit
    expect(m.cpu.portIn(0x0080) & 0x01).toBe(0);
    expect(m.cpu.portIn(0x0380)).toBe(0xff);   // line 3: no key, no tape
    expect(m.cpu.portIn(0x0980)).toBe(0xff);
  });

  it('moves the 128K motor bit, and gives it its own cassette-in port', () => {
    const m = machine('lynx128');
    m.cpu.portOut(0x0080, 0x02);
    expect(m.tapeMotorOn).toBe(false);         // bit 1 is not the motor here
    m.cpu.portOut(0x0080, 0x08);
    expect(m.tapeMotorOn).toBe(true);
    // Port 0x82 reads the serial buffer, whose bit 2 is the tape signal.
    expect(m.cpu.portIn(0x0082) & 0x04).toBe(0);
  });

  it('takes the bank port at 0x7F on the 48K and at 0x82 on the 128K', () => {
    const before48 = [...machine().memory.slotLabels];
    const m48 = machine();
    m48.cpu.portOut(0x007f, 0x20 ^ 0x31);      // read bank 1 only
    expect([...m48.memory.slotLabels]).not.toEqual(before48);
    m48.cpu.portOut(0x0082, 0x00);             // no such port here
    expect([...m48.memory.slotLabels]).toEqual(['RAM 0', 'RAM 0', 'RAM 1', 'RAM 1', 'RAM 0', 'RAM 0', 'RAM 1', 'RAM 1']);

    const m128 = machine('lynx128');
    const before128 = [...m128.memory.slotLabels];
    m128.cpu.portOut(0x007f, 0xff);            // no such port on this board
    expect([...m128.memory.slotLabels]).toEqual(before128);
    m128.cpu.portOut(0x0082, 0x04 ^ 0x8c);     // read bank 1 only
    expect([...m128.memory.slotLabels]).toEqual(Array.from({ length: 8 }, (_, i) => `RAM ${i}`));
  });

  it('reads the FDC at 0x50-0x53 and writes it at 0x54-0x57', () => {
    const m = machine('lynx96');
    m.fdc.trackReg = 0x2a;
    expect(m.cpu.portIn(0x0051)).toBe(0x2a);
    m.cpu.portOut(0x0055, 0x13);
    expect(m.fdc.trackReg).toBe(0x13);
    expect(m.activity.fdcAccesses).toBeGreaterThan(0);
  });

  it('leaves the FDC ports open on the 48K, which has no disk interface', () => {
    const m = machine('lynx48');
    expect(m.hasDisk).toBe(false);
    expect(m.cpu.portIn(0x0050)).toBe(0xff);
    expect(m.activity.fdcAccesses).toBe(0);
  });
});
