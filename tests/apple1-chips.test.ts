/**
 * The Apple I's `chip_state` dumps, for state set through the PIA's and the
 * cassette interface's real addresses, with expectations from the Apple-1
 * Operation Manual, the Woz Monitor listing and the MC6820 data sheet rather
 * than from the dump code:
 *
 *  - The PIA is at $D010-$D013: KBD, KBDCR, DSP, DSPCR. A control register's
 *    bit 2 picks the data register (1) or the DDR (0), so the Monitor's
 *    `STY DSP` with Y = $7F before setting DSPCR makes PB0-6 outputs. It then
 *    writes $A7 to KBDCR and DSPCR: data register, CA1/CB1 rising edge with
 *    interrupt enabled, C2 a handshake output. Bit 7 of a control register is
 *    read-only: the C1 flag, so DSPCR reads back $27 until a CB1 edge.
 *  - The keyboard puts its code on port A with bit 7 high and strobes CA1, which
 *    sets KBDCR bit 7; reading KBD clears it.
 *  - The terminal takes one character per 1/60 s and holds PB7 high while busy
 *    (the Monitor's `BIT DSP / BMI` loop waits on it). It is 40×24 characters.
 *  - The ACI: any access to $C000-$C0FF toggles the output flip-flop; its ROM is
 *    at $C100-$C1FF.
 */

import { describe, it, expect } from 'vitest';
import { Apple1Machine } from '@/machines/apple1/apple1-machine.ts';

function machine(aci = false): Apple1Machine {
  const m = new Apple1Machine('apple1');
  m.prepare({ get: <T>(key: string, fallback: T): T => (key === 'apple1-aci' ? aci as T : fallback) });
  m.reset();
  return m;
}
const chip = (m: Apple1Machine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
/** What the Woz Monitor's reset routine does to the PIA. */
function monitorSetup(m: Apple1Machine): void {
  m.memory.writeByte(0xD012, 0x7F);          // DSP's DDR (DSPCR bit 2 still 0)
  m.memory.writeByte(0xD011, 0xA7);
  m.memory.writeByte(0xD013, 0xA7);
}

describe('Apple I chip_state', () => {
  it('lists the PIA and terminal, and the ACI when it is fitted', () => {
    expect(machine().services.debug.chips?.().map(c => c.name)).toEqual(['pia', 'terminal']);
    expect(machine(true).services.debug.chips?.().map(c => c.name)).toEqual(['pia', 'terminal', 'aci']);
  });

  it('decodes the Monitor\'s PIA set-up', () => {
    const m = machine();
    monitorSetup(m);
    const d = chip(m, 'pia');
    expect(d).toContain('port B $D012  OR $00  DDR $7F');
    // Both written as $A7; bit 7 is the read-only flag, clear with no edge yet.
    expect(d).toContain('CR $27  data register selected; C1 (key strobe) rising edge, interrupt on; C2 handshake output');
    expect(d).toContain('keyboard: no key since reset');
  });

  it('shows a key waiting in KBDCR bit 7 without clearing it, until KBD is read', () => {
    const m = machine();
    monitorSetup(m);
    m.keyboard.press(0x41);
    let d = chip(m, 'pia');
    expect(d).toMatch(/port A \$D010 .* pins \$C1/);
    expect(d).toContain('last key $41 "A"; waiting to be read (KBDCR bit 7)');
    chip(m, 'pia');
    expect(m.pia.cra & 0x80).toBe(0x80);
    expect(m.memory.readByte(0xD010)).toBe(0xC1);
    d = chip(m, 'pia');
    expect(d).toContain('last key $41 "A"; already read');
  });

  it('shows the terminal busy for a sixtieth of a second after a character, and the cursor moved', () => {
    const m = machine();
    monitorSetup(m);
    m.memory.writeByte(0xD012, 0xC1);          // 'A'
    let d = chip(m, 'pia');
    expect(d).toMatch(/port B \$D012 .* pins \$C1/);   // PB7 high: busy
    expect(d).toContain('PB7 high, the terminal is busy');
    d = chip(m, 'terminal');
    expect(d).toContain('40×24 characters; cursor at column 1, row 0');
    // 1/60 s of the 1.0227 MHz clock is 17045 cycles.
    expect(d).toMatch(/busy: takes its next character in 1704[45] cycles \(16\.7 ms\)/);
    m.memory.writeByte(0xD012, 0x8D);          // RETURN
    expect(chip(m, 'terminal')).toContain('cursor at column 0, row 1');
  });

  it('shows the ACI output flip-flop toggled by each access to its I/O page', () => {
    const m = machine(true);
    expect(chip(m, 'aci')).toContain('output flip-flop 0');
    m.memory.readByte(0xC000);
    expect(chip(m, 'aci')).toContain('output flip-flop 1');
    m.memory.writeByte(0xC0FF, 0);
    expect(chip(m, 'aci')).toContain('output flip-flop 0');
    // The dump itself does not touch the page.
    chip(m, 'aci');
    expect(m.aciOutputLevel).toBe(0);
    expect(chip(m, 'aci')).toContain('ROM at $C100-$C1FF');
  });
});
