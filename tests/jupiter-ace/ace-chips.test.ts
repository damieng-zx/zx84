/**
 * The Jupiter Ace's `chip_state` dump, for state set through the ULA's port,
 * with expectations from the Ace's documented hardware rather than the dump
 * code:
 *
 *  - Port 0xFE (MAME's jupace.cpp io_r/io_w, as `ula.ts` cites): any even port is
 *    the ULA. OUT bit 3 drives the tape output (MIC); a write sets the buzzer
 *    and a read clears it and drops MIC. IN bits 0-4 are the half-rows the
 *    high address byte selects (a 0 bit selects, a 0 result is a key down) and
 *    bit 5 the tape input, high with no signal.
 *  - The keyboard (the matrix the ROM's own key-decode tables give, see
 *    ace-keyboard-rom.test.ts):
 *    half-row 1 (A9 low, high byte 0xFD) is A S D F G, half-row 6 (0xBF) is
 *    NEWLINE L K J H.
 *  - Memory (jupiter-ace.co.uk memory map): the screen file at 0x2400-0x26FF,
 *    the character set at 0x2C00-0x2FFF, 1K of main RAM at 0x3C00, and the 16K
 *    RAM pack at 0x4000-0x7FFF.
 *  - /INT is held low for the eight lines of vertical sync after the 192-line
 *    picture (lines 192-199; MAME raises it at line 31×8 and drops it at 32×8).
 *  - The Ace has no sound chip and no add-on with one, so the ULA is the only
 *    section.
 */

import { describe, it, expect } from 'vitest';
import { JupiterAceMachine } from '@/machines/jupiter-ace/ace-machine.ts';

const ula = (m: JupiterAceMachine): string => {
  const c = m.services.debug.chips?.().find(s => s.name === 'ula');
  if (!c) throw new Error('no ula section');
  return c.dump();
};

describe('Jupiter Ace chip_state', () => {
  it('offers the ULA only', () => {
    const m = new JupiterAceMachine('jupiter-ace');
    expect(m.services.debug.chips?.().map(c => c.name)).toEqual(['ula']);
  });

  it('shows an OUT as buzzer set and MIC from bit 3, and leaves them set', () => {
    const m = new JupiterAceMachine('jupiter-ace');
    m.cpu.portOut(0xFE, 0x08);
    let d = ula(m);
    expect(d).toContain('buzzer set');
    expect(d).toContain('tape out (MIC, OUT bit 3) 1');
    // A read of the port would clear both; the dump must not.
    d = ula(m);
    expect(d).toContain('buzzer set');
    expect(m.ula.buzzerBit).toBe(1);
    expect(m.ula.micBit).toBe(1);
    // An OUT with bit 3 clear still sets the buzzer but drops MIC.
    m.cpu.portOut(0xFE, 0x00);
    expect(ula(m)).toContain('tape out (MIC, OUT bit 3) 0');
  });

  it('shows a read as clearing the buzzer and MIC, and names the half-row it selected', () => {
    const m = new JupiterAceMachine('jupiter-ace');
    m.cpu.portOut(0xFE, 0x08);
    m.keyboard.handleKeyEvent('KeyA', true);
    const value = m.cpu.portIn(0xFDFE);
    expect(value & 0x01).toBe(0);              // A is bit 0 of half-row 1
    const d = ula(m);
    expect(d).toContain('buzzer clear');
    expect(d).toContain('tape out (MIC, OUT bit 3) 0');
    expect(d).toContain('tape in (EAR, IN bit 5) 1: no tape signal');
    expect(d).toContain('selected half-row 1 (A S D F G); keys down there: A');
  });

  it('names every half-row a multi-row read selected', () => {
    const m = new JupiterAceMachine('jupiter-ace');
    m.keyboard.handleKeyEvent('KeyL', true);
    m.cpu.portIn(0xBDFE);                      // A9 and A14 low: half-rows 1 and 6
    expect(ula(m)).toContain('half-rows 1, 6 (A S D F G / NEWLINE L K J H); keys down there: L');
  });

  it('places video memory and the RAM pack', () => {
    const m = new JupiterAceMachine('jupiter-ace');
    let d = ula(m);
    expect(d).toContain('screen file at 0x2400-0x26FF, 32×24');
    expect(d).toContain('128 glyphs × 8 lines at 0x2C00-0x2FFF');
    expect(d).toContain('main RAM: 1K at 0x3C00-0x3FFF; no RAM pack');
    m.memory.setRamPack(16);
    d = ula(m);
    expect(d).toContain('16K RAM pack at 0x4000-0x7FFF');
  });

  it('gives the frame interrupt as the eight vertical-sync lines after the picture', () => {
    const m = new JupiterAceMachine('jupiter-ace');
    expect(ula(m)).toContain('/INT held low for lines 192-199 (vertical sync)');
  });
});
