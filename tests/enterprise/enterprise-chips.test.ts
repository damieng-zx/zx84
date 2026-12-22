/**
 * The Enterprise's `chip_state` dumps, for state set through Dave's and Nick's
 * ports and the EXDOS card's, with expectations from the EXOS 2.1 technical
 * manual's hardware chapters rather than the dump code:
 *
 *  - Dave B0-B3: the segment (0-255) in each 16K Z80 page, read back as
 *    written. RAM is segments 0xF8-0xFF on the 128 and 0xFC-0xFF on the 64;
 *    the top four are Nick's video RAM. Unfitted segments are empty.
 *  - Dave BF bits 3-2: 00 waits on every memory access, 01 on M1 only.
 *  - Dave A0-A5: each tone's 12-bit divider n, low byte then high nibble;
 *    with Dave's 8 MHz input a tone sounds at 125 kHz / (n + 1), so n = 249
 *    is 500 Hz. A1 bits 5-4 pick the distortion (01 the 4-bit polynomial),
 *    bit 6 the high-pass filter with channel 1, bit 7 the ring modulator with
 *    channel 2. A8-AB are the left volumes, AC-AF the right, 0-63.
 *  - Dave A7 bits 6-5 pick the sound interrupt's source: 00 1 kHz, 01 50 Hz.
 *  - Dave B4 write: even bits enable the sound, 1 Hz, INT1 and INT2 sources,
 *    odd bits reset their latches. B5 bits 3-0 select the keyboard row; row
 *    7 holds the cursor keys (the built-in joystick).
 *  - Nick 81 is the border; 80 FIXBIAS, whose bits 4-0 are the top five bits
 *    of palette colours 8-15; 82-83 the line parameter table's address bits
 *    11-4 and 15-12. A colour byte is G0 R0 B0 G1 R1 B1 G2 R2 from bit 7
 *    down, each colour's most significant bit being the lowest in the byte:
 *    0x49 is full red, 0x24 full blue, 0xFF white.
 *  - An LPB is 16 bytes: 256 - lines; VINT, colour mode (00 2, 01 4), VRES,
 *    video mode (0 VSYNC, 1 PIXEL), RELOAD; left and right margins; LD1; LD2;
 *    palette colours 0-7.
 *  - WD1770 data sheet: FORCE INTERRUPT with I3 (0xD8) raises INTRQ at once;
 *    reading the status register clears it (so a dump must not).
 *  - With EXOS 2.1 running, its interrupt handler has the 1 Hz and video
 *    (INT1) interrupts enabled, and its line parameter table is the standard
 *    312-line PAL frame, its vertical sync made of VSYNC-mode blocks.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EnterpriseMachine } from '@/machines/enterprise/enterprise-machine.ts';
import type { EnterpriseModel } from '@/machines/enterprise/models.ts';

const chip = (m: EnterpriseMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const names = (m: EnterpriseMachine): string[] => m.services.debug.chips?.().map(c => c.name) ?? [];
const out = (m: EnterpriseMachine, port: number, val: number): void => m.cpu.portOutHandler!(port, val);
const inp = (m: EnterpriseMachine, port: number): number => m.cpu.portInHandler!(port);

function machine(model: EnterpriseModel = 'ep128'): EnterpriseMachine {
  const m = new EnterpriseMachine(model, null);
  m.reset();
  return m;
}

describe('Enterprise chip_state', () => {
  it('lists Dave and Nick, and the FDC while the EXDOS card is fitted', () => {
    const m = machine();
    expect(names(m)).toEqual(['dave', 'nick']);
    m.setExdosFitted(true);
    expect(names(m)).toEqual(['dave', 'nick', 'fdc']);
  });

  it('names the segment in each page, by model', () => {
    const m = machine('ep128');
    out(m, 0xB0, 0xF8); out(m, 0xB1, 0xFE); out(m, 0xB3, 0x40);
    const d = chip(m, 'dave');
    expect(d).toContain('B0 page 0 0x0000-0x3FFF  segment 0xF8  RAM F8');
    expect(d).toContain('B1 page 1 0x4000-0x7FFF  segment 0xFE  VRAM FE');
    expect(d).toContain('B3 page 3 0xC000-0xFFFF  segment 0x40  empty 40');
    const m64 = machine('ep64');
    out(m64, 0xB0, 0xF8);
    expect(chip(m64, 'dave')).toContain('segment 0xF8  empty F8');
  });

  it('decodes the wait-state mode', () => {
    const m = machine();
    out(m, 0xBF, 0x00);
    expect(chip(m, 'dave')).toContain('wait states on every access outside video RAM');
    out(m, 0xBF, 0x04);
    expect(chip(m, 'dave')).toContain('wait states on opcode fetches (M1) only');
  });

  it('gives a tone\'s pitch, distortion, filters and volumes', () => {
    const m = machine();
    out(m, 0xA0, 0xF9); out(m, 0xA1, 0xD0);   // n = 249; 4-bit, high-pass, ring mod
    out(m, 0xA8, 63); out(m, 0xAC, 40);
    const d = chip(m, 'dave');
    expect(d).toMatch(/tone 0\s+divider 0x0F9 \(249\)\s+500\.0 Hz\s+4-bit polynomial\s+left 63\s+right 40/);
    expect(d).toContain('high-pass by tone 1, ring-modulated by tone 2');
  });

  it('decodes the interrupt enables and the sound interrupt\'s source', () => {
    const m = machine();
    out(m, 0xA7, 0x20);   // 50 Hz
    out(m, 0xB4, 0x15);   // sound, 1 Hz and INT1 enabled
    const d = chip(m, 'dave');
    expect(d).toContain('the sound interrupt comes from the 50 Hz divider');
    expect(d).toMatch(/ sound\s+enabled /);
    expect(d).toMatch(/ 1 Hz\s+enabled /);
    expect(d).toMatch(/ INT1 \(Nick's VINT\)\s+enabled /);
    expect(d).toMatch(/ INT2 \(not connected\)\s+disabled/);
  });

  it('names the selected keyboard row', () => {
    const m = machine();
    out(m, 0xB5, 0x07);
    expect(chip(m, 'dave')).toContain('keyboard row 7 (B5 bits 3-0): STOP DOWN RIGHT UP');
  });

  it('names the border colour and the FIXBIAS colours', () => {
    const m = machine();
    out(m, 0x81, 0x49);
    expect(chip(m, 'nick')).toContain('81 border 0x49 red (R7 G0 B0)');
    out(m, 0x81, 0x24);
    expect(chip(m, 'nick')).toContain('81 border 0x24 blue (R0 G0 B3)');
    out(m, 0x81, 0xFF);
    out(m, 0x80, 0x1F);
    const d = chip(m, 'nick');
    expect(d).toContain('81 border 0xFF white (R7 G7 B3)');
    expect(d).toContain('80 FIXBIAS 0x1F: palette entries 8-15 are 0xF8-0xFF');
  });

  it('decodes a line parameter table written into video RAM', () => {
    const m = machine();
    out(m, 0xB3, 0xFF);   // video RAM 0xC000-0xFFFF in page 3
    const lpbs = [
      [256 - 200, 0x80 | (1 << 5) | (1 << 1), 0x0B, 0x33, 0x00, 0x00, 0x34, 0x12, 0x00, 0x49, 0x92, 0x24, 0xFF, 0, 0, 0],
      [256 - 112, 0x01, 0x3F, 0x00, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    ];
    lpbs.flat().forEach((b, i) => m.memory.writeByte(0xC000 + i, b));
    out(m, 0x82, 0x00); out(m, 0x83, 0xCC);   // table at 0xC000, running
    const d = chip(m, 'nick');
    expect(d).toContain('82-83 LPT base 0xC000');
    expect(d).toContain('table running');
    expect(d).toContain('0xC000  200 lines  PIXEL, 4 colours, VINT  margins 0x0B-0x33  LD1 0x0000  LD2 0x1234  palette 00 49 92 24 FF 00 00 00');
    expect(d).toContain('0xC010  112 lines  VSYNC, 2 colours, RELOAD');
    expect(d).toContain('2 blocks, 312 lines');
  });

  it('dumps the WD1770 without clearing INTRQ, which a status read does', () => {
    const m = machine();
    m.setExdosFitted(true);
    m.reset();
    out(m, 0x10, 0xD8);   // FORCE INTERRUPT, immediate
    expect(chip(m, 'fdc')).toContain('INTRQ set');
    expect(chip(m, 'fdc')).toContain('INTRQ set');
    inp(m, 0x10);
    expect(chip(m, 'fdc')).toContain('INTRQ clear');
  });
});

const DIR = process.env.EP_ROM_DIR ?? resolve(import.meta.dirname, '../../mcp/.cache');
const ROMS = ['exos21.rom', 'basic21.rom'];
const haveRoms = ROMS.every(r => existsSync(resolve(DIR, r)));

describe.skipIf(!haveRoms)('Enterprise chip_state on EXOS 2.1 (mcp/.cache or EP_ROM_DIR)', () => {
  it('shows EXOS\'s interrupts and its PAL line parameter table', () => {
    const m = new EnterpriseMachine('ep128', null);
    m.prepare({ get: <T>(key: string, fallback: T): T => (key === 'enterprise-exdos' ? false as unknown as T : fallback) });
    m.loadROM(new Uint8Array([...readFileSync(resolve(DIR, ROMS[0])), ...readFileSync(resolve(DIR, ROMS[1]))]));
    m.reset();
    m.setSpeedMultiplier(2);
    for (let f = 0; f < 300; f++) m.tick();
    const dave = chip(m, 'dave');
    expect(dave).toMatch(/ 1 Hz\s+enabled /);
    expect(dave).toMatch(/ INT1 \(Nick's VINT\)\s+enabled /);
    const nick = chip(m, 'nick');
    expect(nick).toMatch(/\d+ blocks, 312 lines$/m);
    expect(nick).toMatch(/lines? +VSYNC, /);
    m.destroy();
  });
});
