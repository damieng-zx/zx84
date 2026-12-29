import { describe, expect, it } from 'vitest';
import { SamCoupeMachine } from '@/machines/sam-coupe/sam-coupe.ts';
import { SamMemory } from '@/machines/sam-coupe/memory.ts';
import { SamAsic, samColour } from '@/machines/sam-coupe/asic.ts';
import { readPort, writePort } from '@/machines/sam-coupe/io.ts';

// Board, interfaces, timing and video examples in damieng-zx/sam-coupe-spec.
describe('SAM paging', () => {
  it('keeps protection local to A, even when C aliases the same bank', () => {
    const mem = new SamMemory(512);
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
    const mem = new SamMemory(256);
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
    const mem = new SamMemory(256);
    mem.page(0x20, 0x80);
    mem.writeByte(0x8000, 0x88);
    expect(mem.readByte(0x8000)).toBe(255);
    expect(mem.readByte(0)).toBe(0);
  });
});

describe('SAM raster', () => {
  it('holds FRAME for 128 T, and LINE 0 starts at interval 68', () => {
    const a = new SamAsic(new SamMemory(256));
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
    const m = new SamCoupeMachine('sam-coupe', null, 512);
    // The active rows occupy frame intervals 68–259 at 384 T per line.
    expect(readPort(m, 0x01f8, 99839)).toBe(191);
    expect(readPort(m, 0x01f8, 99840)).toBe(192);
    expect(readPort(m, 0x01f8, 100224)).toBe(193);
  });

  it('waits for the next frame when LINE is programmed after its compare point', () => {
    const a = new SamAsic(new SamMemory(256));
    a.setLine(0, 26120);
    expect(a.status(26121)).toBe(31);
    a.reset();
    expect(a.status(26112)).toBe(30);
  });

  it('decodes CLUT via the high byte and splits Mode 4 output at the write edge', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    m.reset();
    writePort(m, 0x18f8, 0x88, 0);
    writePort(m, 0xfe, 0x28, 0);
    writePort(m, 0xfc, 0x60, 0);
    writePort(m, 0xf8, 0x22, 0);
    writePort(m, 0xf8, 0x44, 26248);
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer);
    expect(dots[0]).toBe(0xff242424);
    // Output starts at 26244. Four T later eight dots have left the ASIC.
    expect(dots[48 * 624 + 63]).toBe(0xff0000db);
    expect(dots[48 * 624 + 64]).toBe(0xff00db00);
    expect(dots.at(-1)).toBe(0xff242424);
  });

  it('keeps Mode 3 bits fetched four T before output but uses the live HMPR quartet', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    m.reset();
    writePort(m, 0xfc, 0x40, 0);
    m.memory.ram[0].fill(0x1b, 0, 8); // 00 01 10 11 in each byte
    writePort(m, 0x01f8, 0x7f, 0);
    writePort(m, 0x05f8, 0x22, 0);
    m.asic.flush(26243);
    m.memory.ram[0].fill(0, 0, 8);
    writePort(m, 0xfb, 0x20, 26248);
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer);
    const x = 48 * 624 + 56;
    // Dots 0–7 preceded the switch. Dots 8–15 use the original bits with
    // quartet 4. The following fetch sees zeros in the modified RAM.
    expect([dots[x + 5], dots[x + 9], dots[x + 13], dots[x + 17]])
      .toEqual([0xffffffff, 0xff0000db, 0xff0000db, 0xff000000]);
  });

  it('keeps two overlapping Mode 3 fetches stable across short beam advances', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    m.reset();
    writePort(m, 0xfc, 0x40, 0);
    writePort(m, 0x01f8, 0x7f, 0);
    m.memory.ram[0].fill(0x55, 0, 8);
    // At T26249 five T have been emitted, but two groups were fetched.
    m.asic.flush(26249);
    m.memory.ram[0].fill(0);
    for (let t = 26250; t <= 26262; t++) m.asic.flush(t);
    const dots = new Uint32Array(m.pixels.buffer);
    const x = 48 * 624 + 56;
    expect([dots[x + 10], dots[x + 31], dots[x + 32]])
      .toEqual([0xffffffff, 0xffffffff, 0xff000000]);
  });

  it('changes the left border at the first fetch and the last picture dots at line wrap', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    m.reset();
    writePort(m, 0xfc, 0x40, 0);
    writePort(m, 0xf8, 0x22, 26240); // T128, four T of border remain
    writePort(m, 0xf8, 0x7f, 26496); // T384, four T of picture remain
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer);
    expect([47, 48, 55, 559, 560, 567, 568].map(x => dots[48 * 624 + x]))
      .toEqual([0xff000000, 0xff0000db, 0xff0000db, 0xff0000db, 0xffffffff, 0xffffffff, 0xffffffff]);
  });

  it('keeps the outgoing Mode 3 dots when VMPR switches page and resolution', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    m.reset();
    writePort(m, 0xfc, 0x40, 0);
    writePort(m, 0x01f8, 0x22, 0);
    writePort(m, 0x02f8, 0x44, 0);
    m.memory.ram[0][3] = 0x1b;
    m.memory.ram[2][4] = 0x21;
    writePort(m, 0xfc, 0x62, 26248);
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer);
    const x = 48 * 624 + 68;
    // Last four single dots of page 0, then two doubled pixels on page 2.
    expect([...dots.subarray(x, x + 8)]).toEqual([
      0xff000000, 0xff0000db, 0xff00db00, 0xff000000,
      0xff00db00, 0xff00db00, 0xff0000db, 0xff0000db,
    ]);
  });

  it('blanks the output during SOFF even with nonblack entry zero', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    m.reset();
    writePort(m, 0xfc, 0x40, 0);
    writePort(m, 0xf8, 0x7f, 0);
    writePort(m, 0xfe, 0x80, 26248);
    writePort(m, 0xfe, 0, 26264);
    m.asic.flush(119808);
    const dots = new Uint32Array(m.pixels.buffer);
    expect([63, 64, 95, 104].map(x => dots[48 * 624 + x]))
      .toEqual([0xffffffff, 0xff000000, 0xff000000, 0xffffffff]);
  });

  it('reads both mode 4 pages, ignoring VMPR bit zero and CPU overlays', () => {
    const m = new SamCoupeMachine('sam-coupe', null, 256);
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
    const m = new SamCoupeMachine('sam-coupe', null, 256);
    m.keyboard.charDown('F9');
    m.keyboard.charDown('Control');
    m.keyboard.charDown('ArrowRight');
    expect(readPort(m, 0xfbf9, 0)).toBe(0x77);
    expect(readPort(m, 0xfffe, 0) & 31).toBe(14);
    expect(readPort(m, 0x00fe, 0) & 31).toBe(31);
  });

  it('retains physical Shift across a synthetic uppercase chord and host plus', () => {
    const k = new SamCoupeMachine('sam-coupe', null, 256).keyboard;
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
