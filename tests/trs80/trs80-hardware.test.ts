/**
 * TRS-80 Model I hardware rules, each taken from the TRS-80 Micro Computer
 * Technical Reference Handbook (Model I, 2nd ed., 1982) rather than from the
 * code under test:
 *
 * - the keyboard at 0x3800-0x3BFF: address bits A0-A7 select rows, keys read
 *   active high, and selected rows OR together;
 * - seven-bit video RAM: bit 6 is NOR(bit 5, bit 7);
 * - block graphics: bit 0 upper left … bit 5 lower right, 3 dots × 4 lines a
 *   block, bit 6 ignored;
 * - port 0xFF: OUT bit 3 selects 32 columns, IN bit 6 reads it inverted and
 *   bits 5-0 read 1;
 * - nothing answers at 0x3000-0x37FF or above 16K of RAM.
 */

import { beforeAll, describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Trs80Keyboard } from '@/machines/trs80/keyboard.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { graphicsRow, storeVideoByte, Trs80Font } from '@/machines/trs80/video.ts';
import type { HostKeyEvent } from '@/machines/machine.ts';

const key = (code: string, k: string, shift = false): HostKeyEvent =>
  ({ code, key: k, shift, ctrl: false, alt: false });

describe('TRS-80 keyboard matrix', () => {
  it('reads nothing with no row selected and with no key down', () => {
    const kb = new Trs80Keyboard();
    expect(kb.read(0x3800)).toBe(0);
    expect(kb.read(0x38FF)).toBe(0);
  });

  it('puts @ at row 0 bit 0 and A at row 0 bit 1', () => {
    const kb = new Trs80Keyboard();
    kb.handleEvent(key('KeyA', 'a'), true);
    expect(kb.read(0x3801)).toBe(0x02);
    kb.handleEvent(key('KeyA', 'a'), false);
    kb.charDown('@');
    expect(kb.read(0x3801)).toBe(0x01);
  });

  it('ORs every selected row together', () => {
    const kb = new Trs80Keyboard();
    kb.handleEvent(key('KeyA', 'a'), true);   // row 0 bit 1
    kb.handleEvent(key('KeyH', 'h'), true);   // row 1 bit 0
    expect(kb.read(0x3801)).toBe(0x02);
    expect(kb.read(0x3802)).toBe(0x01);
    expect(kb.read(0x3803)).toBe(0x03);
    expect(kb.read(0x3804)).toBe(0x00);
  });

  it('mirrors the keyboard through 0x3BFF (only A0-A7 select rows)', () => {
    const kb = new Trs80Keyboard();
    kb.handleEvent(key('Space', ' '), true);  // row 6 bit 7
    expect(kb.read(0x3B40)).toBe(0x80);
  });

  it('reads SHIFT on row 7 bit 0', () => {
    const kb = new Trs80Keyboard();
    kb.handleEvent(key('ShiftLeft', 'Shift', true), true);
    expect(kb.read(0x3880)).toBe(0x01);
    kb.handleEvent(key('ShiftLeft', 'Shift'), false);
    expect(kb.read(0x3880)).toBe(0x00);
  });

  it('types " as SHIFT+2, whatever key the host used', () => {
    const kb = new Trs80Keyboard();
    // A US keyboard makes " with Shift+Quote; the TRS-80 has no quote key.
    kb.handleEvent(key('ShiftLeft', 'Shift', true), true);
    kb.handleEvent(key('Quote', '"', true), true);
    expect(kb.read(0x3810)).toBe(0x04);       // row 4 bit 2: the 2 key
    expect(kb.read(0x3880)).toBe(0x01);
  });

  it('types : unshifted even while the host holds Shift', () => {
    const kb = new Trs80Keyboard();
    kb.handleEvent(key('ShiftLeft', 'Shift', true), true);
    kb.handleEvent(key('Semicolon', ':', true), true);
    expect(kb.read(0x3820)).toBe(0x04);       // row 5 bit 2: the : key
    expect(kb.read(0x3880)).toBe(0x00);
    kb.handleEvent(key('Semicolon', ':', true), false);
    expect(kb.read(0x3880)).toBe(0x01);       // the host's Shift is back
  });

  it('types * as SHIFT+: and = as SHIFT+-', () => {
    const kb = new Trs80Keyboard();
    kb.charDown('*');
    expect(kb.read(0x3820)).toBe(0x04);
    expect(kb.read(0x3880)).toBe(0x01);
    kb.charUp('*');
    kb.charDown('=');
    expect(kb.read(0x3820)).toBe(0x20);       // row 5 bit 5: the - key
    expect(kb.read(0x3880)).toBe(0x01);
  });

  it('keeps a cell down while two host keys hold it', () => {
    const kb = new Trs80Keyboard();
    kb.handleEvent(key('ArrowLeft', 'ArrowLeft'), true);
    kb.handleEvent(key('Backspace', 'Backspace'), true);
    kb.handleEvent(key('ArrowLeft', 'ArrowLeft'), false);
    expect(kb.read(0x3840)).toBe(0x20);       // ← still held by Backspace
    kb.handleEvent(key('Backspace', 'Backspace'), false);
    expect(kb.read(0x3840)).toBe(0x00);
  });
});

describe('TRS-80 seven-bit video RAM', () => {
  it('sets bit 6 only when bits 5 and 7 are both clear', () => {
    expect(storeVideoByte(0x00)).toBe(0x40);
    expect(storeVideoByte(0x41)).toBe(0x41);  // 'A' survives
    expect(storeVideoByte(0x20)).toBe(0x20);  // space survives
    expect(storeVideoByte(0x61)).toBe(0x21);  // 'a' becomes '!'
    expect(storeVideoByte(0x80)).toBe(0x80);
    expect(storeVideoByte(0xC0)).toBe(0x80);  // graphics lose bit 6
    expect(storeVideoByte(0x1F)).toBe(0x5F);
  });

  it('reads back what the NOR gate made, through the CPU bus', () => {
    const m = new Trs80Machine('trs80m1', null);
    m.memory.writeByte(0x3C00, 0x61);
    expect(m.memory.readByte(0x3C00)).toBe(0x21);
    m.memory.writeByte(0x3FFF, 0x01);
    expect(m.memory.readByte(0x3FFF)).toBe(0x41);
  });
});

describe('TRS-80 block graphics', () => {
  it('draws bit 0 as the upper-left block: 3 dots over lines 0-3', () => {
    for (let line = 0; line < 4; line++) expect(graphicsRow(0x81, line)).toBe(0xE0);
    for (let line = 4; line < 12; line++) expect(graphicsRow(0x81, line)).toBe(0);
  });

  it('draws bit 5 as the lower-right block: dots 3-5 over lines 8-11', () => {
    for (let line = 0; line < 8; line++) expect(graphicsRow(0xA0, line)).toBe(0);
    for (let line = 8; line < 12; line++) expect(graphicsRow(0xA0, line)).toBe(0x1C);
  });

  it('ignores bit 6', () => {
    for (let line = 0; line < 12; line++) expect(graphicsRow(0xFF, line)).toBe(graphicsRow(0xBF, line));
  });
});

// The MCM6670P dump (MAME's mcm6670p.z29, crc32 0033f2b9), as the ROM host serves it.
const CHARGEN_PATH = join(import.meta.dirname, '../../mcp/.cache/trs80/mcm6670p.rom');

/** A glyph drawn as rows of '#' and '.', the 6 cell dots left to right. */
function glyph(font: Trs80Font, code: number): string[] {
  const out: string[] = [];
  for (let line = 0; line < 12; line++) {
    const r = font.row(code, line);
    let s = '';
    for (let d = 0; d < 6; d++) s += (r & (0x80 >> d)) ? '#' : '.';
    out.push(s);
  }
  return out;
}

describe.skipIf(!existsSync(CHARGEN_PATH))('TRS-80 MCM6670P character generator', () => {
  const font = new Trs80Font();
  beforeAll(() => { font.useRom(new Uint8Array(readFileSync(CHARGEN_PATH))); });

  it('draws A as the 5 x 7 matrix under a blank top line, dot 0 the gap, lines 8-11 blank', () => {
    expect(glyph(font, 0x41)).toEqual([
      '......',
      '...#..',
      '..#.#.',
      '.#...#',
      '.#...#',
      '.#####',
      '.#...#',
      '.#...#',
      '......', '......', '......', '......',
    ]);
  });

  it('shows 0x5B as the up arrow of the Tandy mask, not [', () => {
    expect(glyph(font, 0x5B).slice(0, 4)).toEqual(['......', '...#..', '..###.', '.#.#.#']);
  });

  it('draws the Level II cursor (0x5F) as an underline on line 7', () => {
    expect(glyph(font, 0x5F)[7]).toBe('.#####');
    expect(glyph(font, 0x5F).slice(0, 7).every(r => r === '......')).toBe(true);
  });

  it('refuses an image that is not 1K and keeps what it had', () => {
    const f = new Trs80Font();
    expect(f.useRom(new Uint8Array(0x800))).toBe(false);
    expect(f.real).toBe(false);
  });
});

describe('TRS-80 Model I bus', () => {
  it('reads 0xFF where nothing is fitted', () => {
    const m = new Trs80Machine('trs80m1', null);
    m.reset();
    expect(m.memory.readByte(0x3000)).toBe(0xFF);
    expect(m.memory.readByte(0x37EC)).toBe(0xFF);   // no Expansion Interface FDC
    expect(m.memory.readByte(0x8000)).toBe(0xFF);   // above 16K
  });

  it('keeps RAM from 0x4000 to 0x7FFF and drops writes to ROM', () => {
    const m = new Trs80Machine('trs80m1', null);
    m.memory.loadROM(new Uint8Array(0x3000).fill(0x11));
    m.memory.writeByte(0x0100, 0x99);
    expect(m.memory.readByte(0x0100)).toBe(0x11);
    m.memory.writeByte(0x4000, 0x5A);
    m.memory.writeByte(0x7FFF, 0xA5);
    expect(m.memory.readByte(0x4000)).toBe(0x5A);
    expect(m.memory.readByte(0x7FFF)).toBe(0xA5);
  });

  it('switches 32-column mode on port 0xFF bit 3 and reads it back inverted on bit 6', () => {
    const m = new Trs80Machine('trs80m1', null);
    m.cpu.portOutHandler!(0xFF, 0x08);
    expect(m.wideMode).toBe(true);
    expect(m.cpu.portInHandler!(0xFF)).toBe(0x3F);
    m.cpu.portOutHandler!(0xFF, 0x00);
    expect(m.wideMode).toBe(false);
    expect(m.cpu.portInHandler!(0xFF)).toBe(0x7F);
  });

  it('decodes no other port', () => {
    const m = new Trs80Machine('trs80m1', null);
    m.cpu.portOutHandler!(0xFE, 0x08);
    expect(m.wideMode).toBe(false);
    expect(m.cpu.portInHandler!(0xFE)).toBe(0xFF);
  });
});
