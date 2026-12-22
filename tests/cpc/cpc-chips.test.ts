/**
 * The CPC's `chip_state` dumps: what each section says about state set through
 * the real ports, with every expectation worked out from the hardware docs
 * rather than from the dump code:
 *
 *  - gate array (CPCWiki "Gate Array"): &7Fxx %00 selects a pen (bit 4 = the
 *    border), %01 sets its hardware colour, %10 is the mode and ROM enables
 *    (bit 2 = lower ROM off, bit 3 = upper ROM off), %11 the RAM configuration;
 *    hardware colours &14 black, &0A bright yellow, &1F pastel blue (the
 *    firmware guide's colour table); RAM &C4 maps banks 0 4 2 3.
 *  - screen (CPCWiki "CRTC"): MA13-12 are address bits 15-14 and MA9-0 bits
 *    10-1, so R12 &30 starts the screen at &C000; MA11-10 both set make a 32K
 *    screen.
 *  - CRTC types: R3's vsync width is fixed at 16 on type 1; an hsync width of
 *    0 is no hsync on type 1 but 16 characters on type 2.
 *  - PSG: tone f = 1 MHz / (16 TP); TP &11C = 284 → 220.1 Hz; one envelope
 *    ramp is 256 EP / 1 MHz, so EP 1000 → 256 ms; shape &0E is the repeating
 *    attack-decay triangle.
 *  - PPI: control &82 is mode 0 with A out, B in, C out; port C bit 4 is the
 *    cassette motor, bits 3-0 the keyboard line.
 *  - uPD765A: the MSR is &90 (RQM + CB) mid-command and &80 when idle;
 *    Specify's second parameter bit 0 is ND (non-DMA).
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CpcMachine } from '@/machines/cpc/cpc-machine.ts';
import type { CpcModel } from '@/models.ts';

const chip = (m: CpcMachine, name: string): string => {
  const c = m.services.debug.chips?.().find(s => s.name === name);
  if (!c) throw new Error(`no ${name} section`);
  return c.dump();
};
const names = (model: CpcModel): string[] => new CpcMachine(model, null).services.debug.chips?.().map(c => c.name) ?? [];

/** Write an AY register through the PPI: register number on port A with
 *  BDIR+BC1 (select), the value with BDIR (write), then inactive. */
function ay(m: CpcMachine, reg: number, val: number): void {
  m.cpu.portOut(0xF400, reg); m.cpu.portOut(0xF600, 0xC0); m.cpu.portOut(0xF600, 0x00);
  m.cpu.portOut(0xF400, val); m.cpu.portOut(0xF600, 0x80); m.cpu.portOut(0xF600, 0x00);
}
const crtc = (m: CpcMachine, reg: number, val: number): void => { m.cpu.portOut(0xBC00, reg); m.cpu.portOut(0xBD00, val); };

describe('CPC chip_state', () => {
  it('lists the gate array, CRTC, PPI and PSG, the FDC where one is fitted, and the ASIC on a Plus', () => {
    expect(names('cpc464')).toEqual(['ga', 'crtc', 'ppi', 'psg']);
    expect(names('cpc6128')).toEqual(['ga', 'crtc', 'ppi', 'psg', 'fdc']);
    expect(names('cpc6128plus')).toEqual(['ga', 'crtc', 'ppi', 'psg', 'fdc', 'asic']);
  });

  it('names the pens and border by hardware colour', () => {
    const m = new CpcMachine('cpc6128', null);
    m.cpu.portOut(0x7F00, 0x10); m.cpu.portOut(0x7F00, 0x54);   // border = &14
    m.cpu.portOut(0x7F00, 0x01); m.cpu.portOut(0x7F00, 0x4A);   // pen 1 = &0A
    m.cpu.portOut(0x7F00, 0x03); m.cpu.portOut(0x7F00, 0x5F);   // pen 3 = &1F
    const ga = chip(m, 'ga');
    expect(ga).toContain('border &14 black');
    expect(ga).toMatch(/ 1 &0A bright yellow/);
    expect(ga).toMatch(/ 3 &1F pastel blue/);
    expect(ga).toContain('selected pen 3');
  });

  it('shows a mode change as pending until the next HSYNC, and the ROM enables', () => {
    const m = new CpcMachine('cpc6128', null);
    m.cpu.portOut(0x7F00, 0x8A);   // mode 2, lower ROM on, upper ROM off
    const ga = chip(m, 'ga');
    expect(ga).toContain('mode 1, mode 2 from the next HSYNC');
    expect(ga).toContain('lower ROM on, upper ROM 0 off');
  });

  it('decodes the RAM configuration', () => {
    const m = new CpcMachine('cpc6128', null);
    m.cpu.portOut(0x7F00, 0xC4);
    expect(chip(m, 'ga')).toContain('RAM &C4: configuration 4 (0 4 2 3) in 64K block 0; slots hold banks 0 4 2 3');
  });

  it('places the screen from R12-R13 and sizes it from R1, R6 and R9', () => {
    const m = new CpcMachine('cpc6128', null);
    crtc(m, 1, 40); crtc(m, 6, 25); crtc(m, 9, 7);
    crtc(m, 12, 0x30); crtc(m, 13, 0x00);
    let ga = chip(m, 'ga');
    expect(ga).toContain('screen: 320×200 pixels, 4 colours, 80 bytes a line');
    expect(ga).toContain('starts at &C000 in a 16K page at &C000');
    crtc(m, 12, 0x2C); crtc(m, 13, 0x10);   // page &8000, 32K, offset &10 words
    ga = chip(m, 'ga');
    expect(ga).toContain('starts at &8020 in a 32K screen');
  });

  it('decodes R3 by the fitted CRTC type', () => {
    const m = new CpcMachine('cpc6128', null);
    m.crtc.setType(0);
    crtc(m, 3, 0x8E);
    expect(chip(m, 'crtc')).toContain('hsync 14 characters, vsync 8 lines');
    m.crtc.setType(1);
    crtc(m, 3, 0x8E);
    let dump = chip(m, 'crtc');
    expect(dump).toContain('type 1: UM6845R');
    expect(dump).toContain('hsync 14 characters, vsync 16 lines');
    crtc(m, 3, 0x80);
    expect(chip(m, 'crtc')).toContain('no hsync, vsync 16 lines');
    m.crtc.setType(2);
    crtc(m, 3, 0x00);
    dump = chip(m, 'crtc');
    expect(dump).toContain('type 2: MC6845');
    expect(dump).toContain('hsync 16 characters, vsync 16 lines');
  });

  it('decodes the PPI', () => {
    const m = new CpcMachine('cpc6128', null);
    m.cpu.portOut(0xF700, 0x82);
    m.cpu.portOut(0xF600, 0x14);
    const ppi = chip(m, 'ppi');
    expect(ppi).toContain('control &82  group A mode 0, group B mode 0; A out, B in, C upper out, C lower out');
    expect(ppi).toContain('keyboard line 4, cassette motor on, cassette write 0, AY function inactive');
    expect(ppi).toContain('distributor Amstrad (7), 50 Hz');
  });

  it('decodes the PSG written through the PPI', () => {
    const m = new CpcMachine('cpc6128', null);
    m.cpu.portOut(0xF700, 0x82);
    ay(m, 0, 0x1C); ay(m, 1, 0x01);   // TP &11C
    ay(m, 7, 0x3E);                    // tone A on, everything else off, port A input
    ay(m, 8, 0x0F);
    ay(m, 9, 0x10);                    // B on the envelope
    ay(m, 11, 0xE8); ay(m, 12, 0x03); // EP 1000
    ay(m, 13, 0x0E);
    const psg = chip(m, 'psg');
    expect(psg).toMatch(/tone A\s+period &11C\s+220\.1 Hz\s+tone on\s+noise off\s+volume 15/);
    expect(psg).toMatch(/tone B\s+period &000\s+\S+ kHz\s+tone off\s+noise off\s+envelope/);
    expect(psg).toMatch(/envelope period &03E8\s+each ramp 256\.00 ms\s+shape &0E\s+\/\\\/\\ attack and decay, repeated/);
    expect(psg).toContain('clock 1.0000 MHz');
    expect(psg).not.toContain('port B');   // the 8912 has only port A
  });

  it('decodes the FDC without counting towards an overrun', () => {
    const m = new CpcMachine('cpc6128', null);
    expect(chip(m, 'fdc')).toContain('no command since reset');
    m.cpu.portOut(0xFB7F, 0x03);
    expect(chip(m, 'fdc')).toContain('MSR &90  command phase: ready, command busy');
    m.cpu.portOut(0xFB7F, 0xA1); m.cpu.portOut(0xFB7F, 0x03);
    const fdc = chip(m, 'fdc');
    expect(fdc).toContain('MSR &80  idle phase: ready');
    expect(fdc).toContain('last command SPECIFY  &03 &A1 &03');
    expect(fdc).toContain('non-DMA mode');
  });

  it('says a Plus ASIC starts locked', () => {
    const m = new CpcMachine('cpc6128plus', null);
    expect(chip(m, 'asic')).toContain('locked: it answers as a classic gate array');
  });
});

const CACHE = resolve(import.meta.dirname, '../../mcp/.cache/cpc');
const ROMS = ['os-6128.rom', 'basic-1-1-6128.rom', 'amsdos.rom'];
const haveRoms = ROMS.every(r => existsSync(resolve(CACHE, r)));

describe.skipIf(!haveRoms)('CPC chip_state against the 6128 firmware (ROMs from mcp/.cache/cpc)', () => {
  it('shows the firmware\'s default inks by name', () => {
    const rom = (n: string): Uint8Array => new Uint8Array(readFileSync(resolve(CACHE, n)));
    const m = new CpcMachine('cpc6128', null);
    m.memory.loadRoms(rom(ROMS[0]), rom(ROMS[1]), rom(ROMS[2]));
    m.reset();
    for (let f = 0; f < 150; f++) m.tick();
    // The firmware guide's default INK table, colours 0-13 (14 and 15 flash).
    const defaults = ['blue', 'bright yellow', 'bright cyan', 'bright red', 'bright white', 'black', 'bright blue',
      'bright magenta', 'cyan', 'yellow', 'pastel blue', 'pink', 'bright green', 'pastel green'];
    const ga = chip(m, 'ga');
    defaults.forEach((name, pen) => expect(ga).toMatch(new RegExp(`(^|\\s)${pen} &[0-9A-F]{2} ${name}(\\s|$)`, 'm')));
    expect(ga).toContain('border &04 blue');
    expect(chip(m, 'crtc')).toContain('R3  sync widths          &8E  hsync 14 characters, vsync 8 lines');
    m.destroy();
  });
});
