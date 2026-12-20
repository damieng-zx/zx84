import { describe, expect, it } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { SamMemory } from '@/machines/sam-coupe/memory.ts';
import { SamAsic, samColour } from '@/machines/sam-coupe/asic.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';

// Board, interfaces, timing and video examples in damieng-zx/sam-coupe-spec.
describe('SAM paging', () => {
  it('keeps protection local to A, even when C aliases the same bank', () => {
    const mem = new SamMemory('sam-coupe-512');
    mem.page(0xbf, 31);
    mem.writeByte(0x8042, 0x23);
    mem.writeByte(0x0042, 0x55);
    expect(mem.readByte(0x0042)).toBe(0x23);
    mem.writeByte(0xffff, 0x12);
    expect(mem.readByte(0x7fff)).toBe(0x12);
    expect(mem.getRamBank(0)[0x3fff]).toBe(0x12);
    const snapshot = mem.snapshot();
    snapshot[0xffff] = 0;
    expect(mem.readByte(0xffff)).toBe(0x12);
  });

  it('banks ROM1 independently and retains DRAM on a warm reset', () => {
    const mem = new SamMemory('sam-coupe-256');
    const rom = new Uint8Array(32768);
    rom[0] = 0x12;
    rom[16384] = 0x34;
    mem.loadROM(rom);
    expect(() => mem.loadROM(rom.subarray(1))).toThrow(/32 KiB/);
    mem.writeByte(0xc000, 0x78);
    mem.page(0x40, 0);
    mem.writeByte(0, 0x56);
    mem.writeByte(0xc000, 0x56);
    expect(mem.readByte(0)).toBe(0x12);
    expect(mem.readByte(0xc000)).toBe(0x34);
    mem.reset();
    expect(mem.readByte(0xc000)).toBe(0x78);
  });

  it('does not overwrite internal RAM through an absent external module', () => {
    const mem = new SamMemory('sam-coupe-256');
    mem.page(0x20, 0x80);
    mem.writeByte(0x8000, 0x88);
    expect(mem.readByte(0x8000)).toBe(255);
    expect(mem.readByte(0)).toBe(0);
  });
});

describe('SAM raster', () => {
  it('holds FRAME for 128 T, and LINE 0 starts at interval 68', () => {
    const a = new SamAsic(new SamMemory('sam-coupe-256'));
    a.beginFrame(0);
    a.setLine(0, 0);
    expect(a.status(127)).toBe(0x17);
    expect(a.status(128)).toBe(0x1f);
    expect(a.status(26111)).toBe(0x1f);
    expect(a.status(26112)).toBe(0x1e);
    a.setLine(255, 26113);
    expect(a.status(26239)).toBe(0x1e);
    expect(a.status(26240)).toBe(0x1f);
  });

  it('exposes row 192 on HPEN at the first lower border line', () => {
    const m = new SamCoupeMachine('sam-coupe-512');
    // The active rows occupy frame intervals 68–259 at 384 T per line.
    expect(readPort(m, 0x01f8, 99839)).toBe(191);
    expect(readPort(m, 0x01f8, 99840)).toBe(192);
    expect(readPort(m, 0x01f8, 100224)).toBe(193);
  });

  it('waits for the next frame when LINE is programmed after its compare point', () => {
    const a = new SamAsic(new SamMemory('sam-coupe-256'));
    a.setLine(0, 26120);
    expect(a.status(26121)).toBe(31);
    a.reset();
    expect(a.status(26112)).toBe(30);
  });

  it('decodes CLUT via the high byte and preserves the already fetched group', () => {
    const m = new SamCoupeMachine('sam-coupe-256');
    m.reset();
    writePort(m, 0x18f8, 0x88, 0);
    writePort(m, 0xfe, 0x28, 0);
    writePort(m, 0xfc, 0x60, 0);
    writePort(m, 0xf8, 0x22, 0);
    writePort(m, 0xf8, 0x44, 26248);
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer);
    expect(dots[0]).toBe(0xff242424);
    expect(dots[48 * 624 + 71]).toBe(0xff0000db);
    expect(dots[48 * 624 + 72]).toBe(0xff00db00);
    expect(dots.at(-1)).toBe(0xff242424);
  });

  it('reads both mode 4 pages, ignoring VMPR bit zero and CPU overlays', () => {
    const m = new SamCoupeMachine('sam-coupe-256');
    m.reset();
    m.asic.vmpr = 0x6f;
    m.asic.palette[1] = samColour(0x11);
    m.asic.palette[2] = samColour(0x7f);
    m.memory.getRamBank(14)[0x3fff] = 0x01;
    m.memory.getRamBank(15)[0] = 0x20;
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer);
    expect(dots[175 * 624 + 567]).toBe(0xffdb0000);
    expect(dots[176 * 624 + 56]).toBe(0xffffffff);
    expect(dots[176 * 624 + 57]).toBe(0xffffffff);
    expect(dots[176 * 624 + 58]).toBe(0xff000000);
  });
});

describe('split matrix', () => {
  it('combines F9 with frame status and keeps the extra row separate', () => {
    const m = new SamCoupeMachine('sam-coupe-256');
    m.keyboard.charDown('F9');
    m.keyboard.charDown('Control');
    m.keyboard.charDown('ArrowRight');
    expect(readPort(m, 0xfbf9, 0)).toBe(0x77);
    expect(readPort(m, 0xfffe, 0) & 31).toBe(14);
    expect(readPort(m, 0x00fe, 0) & 31).toBe(31);
  });

  it('retains physical Shift across a synthetic uppercase chord and host plus', () => {
    const k = new SamCoupeMachine('sam-coupe-256').keyboard;
    const shift = { code: 'ShiftLeft', key: 'Shift', shift: true, ctrl: false, alt: false };
    k.keyDown(shift);
    k.charDown('S');
    expect(k.scan(0xfc) & 31).toBe(28);
    k.charUp('S');
    expect(k.scan(0xfc) & 31).toBe(30);
    const plus = { ...shift, code: 'Equal', key: '+' };
    k.keyDown(plus);
    expect(k.scan(0xfe)).toBe(255);
    expect(k.scan(0xef)).toBe(0xbf);
    k.keyUp(plus);
    expect(k.scan(0xfe)).toBe(254);
    k.releaseAll();
    expect(k.scan(0)).toBe(255);
  });
});
