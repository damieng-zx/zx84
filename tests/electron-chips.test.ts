/**
 * The Electron's `chip_state` dumps, for state set through the ULA's registers,
 * with expectations from the Electron Advanced User Guide rather than the
 * dump code:
 *
 *  - &FE07 bits 3-5 are the display mode, bits 1-2 the comms mode (01 sound),
 *    bit 6 the cassette motor; mode 2 is 160×256 in 16 colours, its screen
 *    20K from &3000.
 *  - &FE02 bits 5-7 and &FE03 bits 0-5 are screen address bits 6-8 and 9-14.
 *  - &FE00 read flags: bit 1 power-on reset (cleared by reading &FE00), bit 2
 *    display end, bit 3 RTC; &FE00 write is the enable mask.
 *  - The sound divider S in &FE06 sounds 1 MHz / (32 (S+1)): the OS puts 116
 *    there for SOUND pitch 53, middle C, and 1 MHz / (32·117) = 267.1 Hz is the
 *    nearest it gets to 261.6 Hz (1 MHz / (16 (S+1)) would be an octave high).
 *  - ROM pages 8-9 read the keyboard and 10-11 are BASIC.
 *  - With the OS: MODE 4 starts black and white, MODE 5 black, red, yellow,
 *    white (the User Guide's default colours), and VDU 19,1,1;0; makes colour 1
 *    red.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ElectronMachine } from '@/machines/electron/electron-machine.ts';

const chip = (m: ElectronMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};

describe('Electron chip_state', () => {
  it('lists the ULA and paging, and the Plus 1 when fitted', () => {
    const m = new ElectronMachine('electron', null);
    expect(m.services.debug.chips?.().map(c => c.name)).toEqual(['ula', 'paging']);
    m.setExpansions(true, false);
    expect(m.services.debug.chips?.().map(c => c.name)).toEqual(['ula', 'paging', 'plus1']);
  });

  it('decodes the mode, comms, motor and sound divider', () => {
    const m = new ElectronMachine('electron', null);
    m.memory.writeByte(0xFE06, 116);
    m.memory.writeByte(0xFE07, (2 << 3) | (1 << 1) | 0x40);
    const ula = chip(m, 'ula');
    expect(ula).toContain('mode 2: 160×256 pixels, 16 colours');
    expect(ula).toContain('comms sound, cassette motor on');
    expect(ula).toContain('divider 116: sounding 267.1 Hz');
  });

  it('decodes the screen start', () => {
    const m = new ElectronMachine('electron', null);
    m.memory.writeByte(0xFE07, 2 << 3);
    m.memory.writeByte(0xFE02, 0x00);
    m.memory.writeByte(0xFE03, 0x18);
    expect(chip(m, 'ula')).toContain('screen starts at &3000; the 20K screen wraps &3000-&7FFF');
  });

  it('shows the interrupt flags without clearing power-on reset', () => {
    const m = new ElectronMachine('electron', null);
    m.reset();
    m.memory.writeByte(0xFE00, 0x0C);
    const ula = chip(m, 'ula');
    expect(ula).toMatch(/interrupt status &02: power-on reset/);
    expect(ula).toContain('enabled &0C: real-time clock, display end');
    chip(m, 'ula');
    expect(m.ula.intStatus & 0x02).toBe(0x02);
  });

  it('names the ROM page', () => {
    const m = new ElectronMachine('electron', null);
    m.memory.writeByte(0xFE05, 0x0A);
    expect(chip(m, 'paging')).toContain('ROM page 10 at &8000: BASIC');
    m.memory.writeByte(0xFE05, 0x0C);
    expect(chip(m, 'paging')).toContain('ROM page 12 at &8000: nothing (reads &FF)');
  });
});

const CACHE = resolve(import.meta.dirname, '../mcp/.cache/electron');
const haveRoms = ['basic.rom', 'os.rom'].every(r => existsSync(resolve(CACHE, r)));

describe.skipIf(!haveRoms)('Electron chip_state against the OS (ROMs from mcp/.cache/electron)', () => {
  const KEYS: Record<string, string> = { ' ': 'Space', ',': 'Comma', ';': 'Semicolon', '\n': 'Enter' };
  function boot(): { m: ElectronMachine; type: (s: string) => void } {
    const img = new Uint8Array(0x8000);
    img.set(readFileSync(resolve(CACHE, 'basic.rom')), 0);
    img.set(readFileSync(resolve(CACHE, 'os.rom')), 0x4000);
    const m = new ElectronMachine('electron', null);
    m.loadROM(img);
    m.reset();
    for (let i = 0; i < 200; i++) m.tick();
    const type = (s: string): void => {
      for (const ch of s) {
        const code = KEYS[ch] ?? (/[0-9]/.test(ch) ? `Digit${ch}` : `Key${ch.toUpperCase()}`);
        const ev = { code, key: ch === '\n' ? 'Enter' : ch, shift: false, ctrl: false, alt: false };
        m.services.input.keyDown(ev); for (let i = 0; i < 3; i++) m.tick();
        m.services.input.keyUp(ev); for (let i = 0; i < 3; i++) m.tick();
      }
      for (let i = 0; i < 20; i++) m.tick();
    };
    return { m, type };
  }

  it('reads the palette through the pens each mode uses', () => {
    const { m, type } = boot();
    type('MODE5\n');
    let ula = chip(m, 'ula');
    expect(ula).toContain('mode 5: 160×256 pixels, 4 colours');
    expect(ula).toMatch(/0 black\s+1 red\s+2 yellow\s+3 white/);
    type('MODE4\n');
    expect(chip(m, 'ula')).toMatch(/0 black\s+1 white/);
    type('VDU19,1,1,0,0,0\n');
    ula = chip(m, 'ula');
    expect(ula).toMatch(/0 black\s+1 red/);
    m.destroy();
  });
});
