/**
 * The Vectrex's `chip_state` dumps, for state set through the VIA's registers
 * at $D000, with expectations from the documented hardware rather than the
 * dump code:
 *
 *  - Rockwell R6522 data sheet: ACR bit 6 makes T1 free-running, and it then
 *    interrupts every latch + 2 φ2 cycles; the VIA runs at the 6809's E clock,
 *    1.5 MHz (the 6 MHz crystal ÷ 4), so a latch of 1498 is 1500 cycles,
 *    1000 µs, 1 kHz. PCR bits 3-1 = 110 hold CA2 low, 111 high; bits 7-5 the
 *    same for CB2. PCR bit 0 = 0 flags CA1 on a falling edge. Reading T1's
 *    low counter clears the T1 flag (so a dump must not).
 *  - Vectrex wiring (repair manual, GCE programmer's notes): port A is the
 *    DAC, signed with $80 most negative; PB0 low lets the selected
 *    sample-and-hold follow the DAC, PB1-2 pick it (0 Y, 1 XY offset, 2 Z,
 *    3 sound); PB3 is the PSG's BC1 and PB4 its BDIR; PB5 is the joystick
 *    comparator, high when the selected pot is above the DAC; PB7 is /RAMP;
 *    CA2 is /ZERO, CB2 /BLANK (beam on while high); CA1 is controller 2's
 *    button 4.
 *  - AY-3-8912 data sheet: BDIR+BC1 latch the register number, BDIR alone
 *    writes it; tone f = clock / (16 TP), so TP 375 at 1.5 MHz is 250 Hz. Its
 *    I/O port A reads the buttons, active low, bits 0-3 controller 1 and
 *    4-7 controller 2.
 *  - Cartridges over 48K are two 32K banks chosen by PB6, high selecting the
 *    second (MAME's 64K board; the same convention cartridge.ts documents as
 *    unverified on hardware). A cart under 32K repeats through the window.
 *  - The executive's VIA set-up (Init_VIA at $F14C in the 1982 ROM) leaves
 *    DDRB $9F, DDRA $FF and ACR $98 (T1 one-shot on PB7, the shift register
 *    shifting out under φ2).
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { VectrexMachine } from '@/machines/vectrex/vectrex-machine.ts';

const chip = (m: VectrexMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const names = (m: VectrexMachine): string[] => m.services.debug.chips?.().map(c => c.name) ?? [];

/** A machine with a stand-in ROM of NOPs whose reset vector points at $F000. */
function bare(): VectrexMachine {
  const m = new VectrexMachine('vectrex', null);
  const rom = new Uint8Array(0x2000).fill(0x12);
  rom[0x1FFE] = 0xF0; rom[0x1FFF] = 0x00;
  m.loadROM(rom);
  m.reset();
  return m;
}

const via = (m: VectrexMachine, reg: number, val: number): void => m.memory.writeByte(0xD000 + reg, val);
const run = (m: VectrexMachine, insns: number): void => { for (let i = 0; i < insns; i++) m.stepInstruction(); };

/** Write a PSG register the way the executive does: the number on port A
 *  with BDIR+BC1, then the value with BDIR, the bus inactive between. PB0
 *  stays high so the mux holds. */
function psg(m: VectrexMachine, reg: number, val: number): void {
  via(m, 1, reg); via(m, 0, 0x19); via(m, 0, 0x01);
  via(m, 1, val); via(m, 0, 0x11); via(m, 0, 0x01);
}

describe('Vectrex chip_state', () => {
  it('lists the VIA, PSG and analogue board, and the cartridge when one is fitted', () => {
    const m = bare();
    expect(names(m)).toEqual(['via', 'psg', 'analog']);
    m.memory.cart.insert(new Uint8Array(0x2000), 'test');
    expect(names(m)).toEqual(['via', 'psg', 'analog', 'cart']);
  });

  it('gives T1\'s free-running rate from its latch', () => {
    const m = bare();
    via(m, 11, 0x40);                  // ACR: T1 free-running, no PB7
    via(m, 6, 0xDA); via(m, 7, 0x05);  // latch 1498
    const d = chip(m, 'via');
    expect(d).toContain('latch $05DA  free-running');
    expect(d).toContain('every 1000 µs (1000.00 Hz)');
  });

  it('decodes port B as the mux, PSG bus and /RAMP', () => {
    const m = bare();
    via(m, 2, 0x9F);
    via(m, 0, 0x84);   // PB0 0 (mux on), channel 2, PB7 high
    let d = chip(m, 'via');
    expect(d).toContain('PB0 mux on: Z (brightness) S/H follows the DAC');
    expect(d).toContain('PB1-2 channel 2');
    expect(d).toContain('PB3-4 PSG BC1 0, BDIR 0: inactive');
    expect(d).toContain('PB7 /RAMP high: integrators stopped');
    via(m, 0, 0x19);   // mux off, BDIR + BC1, PB7 low
    d = chip(m, 'via');
    expect(d).toContain('PB0 mux inhibited');
    expect(d).toContain('PSG BC1 1, BDIR 1: latch port A as the register number');
    expect(d).toContain('PB7 /RAMP low: integrators running');
  });

  it('reads CA2 as /ZERO and CB2 as /BLANK from the PCR', () => {
    const m = bare();
    via(m, 12, 0xCC);   // CA2 low, CB2 low
    let d = chip(m, 'via');
    expect(d).toContain('CA2 /ZERO low: integrators held at the centre');
    expect(d).toContain('CB2 /BLANK low: beam blanked');
    via(m, 12, 0xEE);   // both high
    d = chip(m, 'via');
    expect(d).toContain('CA2 /ZERO high');
    expect(d).toContain('CB2 /BLANK high: beam on');
  });

  it('flags CA1 when controller 2\'s button 4 goes down, and names the buttons on the PSG port', () => {
    const m = bare();
    m.setButton(0, 2, true);
    m.setButton(1, 4, true);
    expect(chip(m, 'via')).toMatch(/IFR \$02  CA1 \(controller 2 button 4\)/);
    expect(chip(m, 'psg')).toContain('the buttons, $7D: controller 1 button 2 down, controller 2 button 4 down');
  });

  it('decodes a PSG tone written through the VIA', () => {
    const m = bare();
    via(m, 3, 0xFF); via(m, 2, 0x9F);
    psg(m, 0, 0x77); psg(m, 1, 0x01);   // TP $177 = 375
    psg(m, 7, 0x3E);                     // tone A on
    psg(m, 8, 0x0C);
    const d = chip(m, 'psg');
    expect(d).toMatch(/tone A\s+period \$177\s+250\.0 Hz\s+tone on\s+noise off\s+volume 12/);
    expect(d).toContain('clock 1.5000 MHz');
    expect(d).not.toContain('port B');   // the 8912 has only port A
  });

  it('shows a sample-and-hold settling on the DAC, and the beam it lights', () => {
    const m = bare();
    via(m, 3, 0xFF); via(m, 2, 0x9F);
    via(m, 12, 0xEE);                  // not zeroing, not blanked
    via(m, 1, 0x40);                   // DAC +64
    via(m, 0, 0x84);                   // sample Z, ramp off
    run(m, 100);
    const d = chip(m, 'analog');
    expect(d).toContain('DAC $40 (+64)');
    expect(d).toMatch(/S\/H\s+Y 0\s+XY offset 0\s+Z \+64/);
    expect(d).toContain('beam on, brightness 64');
    expect(d).toContain('still: /RAMP is high');
  });

  it('ramps X by DAC - offset while /RAMP is low', () => {
    const m = bare();
    via(m, 3, 0xFF); via(m, 2, 0x9F);
    via(m, 12, 0xEE);
    via(m, 1, 0x20);                   // DAC +32
    via(m, 0, 0x01);                   // mux off, PB7 low: ramp
    run(m, 50);
    const d = chip(m, 'analog');
    expect(d).toContain('ramping: X moves +32, Y 0 a cycle');
    expect(d).toMatch(/beam at x 0\.\d+[1-9]\d*, y 0\.000/);   // right of centre, on the axis
  });

  it('sets the comparator when the selected pot is above the DAC', () => {
    const m = bare();
    via(m, 3, 0xFF); via(m, 2, 0x9F);
    via(m, 1, 0x40);                   // DAC +64
    via(m, 0, 0x81);                   // mux channel 0: controller 1 X
    run(m, 4);
    expect(chip(m, 'analog')).toContain('comparator low: controller 1 X (0) is not above the DAC (+64)');
    m.joystickPress('right', true, 0);
    run(m, 4);
    expect(chip(m, 'analog')).toContain('comparator high: controller 1 X (+127) is above the DAC (+64)');
    expect(chip(m, 'via')).toContain('PB5 comparator high');
  });

  it('dumps the VIA without clearing T1\'s flag, which a bus read of T1 would', () => {
    const m = bare();
    via(m, 11, 0x00);
    via(m, 4, 0x0A); via(m, 5, 0x00);  // one-shot, 10 cycles
    run(m, 20);
    expect(m.via.ifr & 0x40).toBe(0x40);
    expect(chip(m, 'via')).toMatch(/IFR \$40  T1/);
    expect(m.via.ifr & 0x40).toBe(0x40);
    m.memory.readByte(0xD004);         // T1C-L: the data sheet's flag clear
    expect(m.via.ifr & 0x40).toBe(0);
  });

  it('shows a banked cart\'s bank and a small cart\'s mirroring', () => {
    const m = bare();
    m.memory.cart.insert(new Uint8Array(0x10000), 'big');
    via(m, 2, 0xDF);                   // PB6 an output
    via(m, 0, 0x01);                   // PB6 low
    expect(chip(m, 'cart')).toContain('two 32K banks on PB6; bank 0 at $0000-$7FFF');
    via(m, 0, 0x41);                   // PB6 high
    expect(chip(m, 'cart')).toContain('bank 1 at $0000-$7FFF');
    m.memory.cart.insert(new Uint8Array(0x2000), 'small');
    expect(chip(m, 'cart')).toContain('repeats every 8K through $0000-$7FFF');
  });
});

const ROM_PATH = process.env.VECTREX_ROM ?? join(process.cwd(), 'mcp', '.cache', 'vectrex-system.rom');

describe.skipIf(!existsSync(ROM_PATH))('Vectrex chip_state on the executive (mcp/.cache/vectrex-system.rom or VECTREX_ROM)', () => {
  it('shows the VIA as Init_VIA leaves it', () => {
    const m = new VectrexMachine('vectrex', null);
    m.loadROM(new Uint8Array(readFileSync(ROM_PATH)));
    m.reset();
    m.setSpeedMultiplier(2);
    for (let f = 0; f < 100; f++) m.tick();
    const d = chip(m, 'via');
    expect(d).toMatch(/DDRB \$9F/);
    expect(d).toMatch(/DDRA \$FF/);
    expect(d).toMatch(/ACR \$98/);
    expect(d).toContain('drives PB7');
    m.destroy();
  });
});
