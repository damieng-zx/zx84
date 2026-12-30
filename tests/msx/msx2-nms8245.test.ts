/**
 * Philips NMS 8245 (MSX2): slot map, RAM mapper, sub-ROM, clock, V9938 ports and
 * field length, without its ROMs. `msx2-real-bios.test.ts` boots the real ones.
 *
 * Expectations come from the hardware:
 *  - slot 0 = BIOS, 1 = cartridge, 3 expanded: 3-0 sub-ROM in page 0 only, 3-2
 *    128KB of RAM behind a mapper, 3-3 the disk controller, whose ROM is in page 1
 *    only and whose registers are in pages 1 and 2 (openMSX's machine description);
 *  - ports FC-FF hold the RAM segment of pages 0-3 (MSX Wiki, Memory Mapper);
 *  - the clock is an RP-5C01 at B4/B5, four bits wide, its year counted from 1980
 *    (MSX2 Technical Handbook, chapter 5);
 *  - V9938 R9 bit 1 picks a 313-line or a 262-line field; a line is 1368 cycles of
 *    21.477 MHz = 228 CPU clocks (V9938 data book).
 */
import { describe, expect, it } from 'vitest';
import { V9938 } from '@/cores/v9938.ts';
import { createMsxConfig } from '@/machines/msx/config.ts';
import { MsxClock } from '@/machines/msx/msx-clock.ts';
import { MsxMachine } from '@/machines/msx/msx-machine.ts';
import { MsxMemory } from '@/machines/msx/msx-memory.ts';
import { MsxDiskInterface } from '@/machines/msx/peripherals/disk-interface.ts';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';
import { msxDescriptor } from '@/machines/msx/descriptor.ts';
import type { MsxModel } from '@/models.ts';
import { entryForModel } from '@/machines/registry.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { MsxScreenText } from '@/ocr/msx.ts';
import { expectExactResume } from '../machines/native-state-harness.ts';

const view: SettingsView = { get: (_key: string, def: unknown) => def } as SettingsView;

/** A 16KB image whose first and last bytes are `first` and `last`. */
function page(first: number, last: number): Uint8Array {
  const d = new Uint8Array(0x4000);
  d[0] = first; d[0x3FFF] = last;
  return d;
}

/** Slot 3 in every page, with sub-slot `sub` in pages 0-2 and the RAM in page 3. */
function selectSub(mem: MsxMemory, sub: number): void {
  mem.setPrimarySlots(0xFF);
  mem.writeByte(0xFFFF, 0x80 | (sub << 4) | (sub << 2) | sub);
}

function memory(): MsxMemory {
  const { layout, ramKB } = createMsxConfig('nms-8245');
  const mem = new MsxMemory(layout, ramKB);
  mem.loadROM(page(0x42, 0x24));
  mem.loadSubRom(page(0x5B, 0xB5));
  mem.reset();
  return mem;
}

describe('RAM at power-on', () => {
  /** The first byte of each run is worked out by hand from the pattern measured
   *  on a real 8245: 256 bytes of 00 FF, then 256 of FF 00, over and over. */
  it('is chequered on the 8245, in 256-byte bands', () => {
    const m = new MsxMachine('nms-8245');
    try {
      const ram = m.memory.ramBytes();
      expect(ram.length).toBe(0x20000);
      expect([...ram.subarray(0x00, 0x04)]).toEqual([0x00, 0xFF, 0x00, 0xFF]);
      expect([...ram.subarray(0xFE, 0x102)]).toEqual([0x00, 0xFF, 0xFF, 0x00]);
      expect([...ram.subarray(0x1FE, 0x202)]).toEqual([0xFF, 0x00, 0x00, 0xFF]);
      expect([...ram.subarray(0x1FFFE)]).toEqual([0xFF, 0x00]);
    } finally { m.destroy(); }
  });

  it('comes back when the machine is power-cycled', () => {
    const m = new MsxMachine('nms-8245');
    try {
      m.memory.setPrimarySlots(0xFF);
      m.memory.writeByte(0xFFFF, 0xAA);      // sub-slot 2, the RAM, in every page
      m.memory.writeByte(0xC000, 0x12);
      expect(m.memory.ramBytes()).toContain(0x12);
      m.reset();
      expect(m.memory.ramBytes()).not.toContain(0x12);
    } finally { m.destroy(); }
  });

  it('is clear on the MSX1 models', () => {
    const m = new MsxMachine('hx-10');
    try { expect(m.memory.ramBytes().every(b => b === 0)).toBe(true); } finally { m.destroy(); }
  });
});

describe('NMS 8245 registration', () => {
  it('fetches the BIOS as the system ROM and the sub-ROM beside it, once', () => {
    expect(entryForModel('nms-8245').romSources('nms-8245')).toEqual(['msx/nms-8245_basic-bios2.rom']);
    const m = new MsxMachine('nms-8245');
    try {
      const requests = m.prepare(view);
      expect(requests.map(r => r.source)).toEqual(['msx/nms-8245_msx2sub.rom', 'msx/msx1_disk-basic.rom']);
      requests[0].apply(page(0x5B, 0xB5));
      requests[1].apply(page(0x41, 0x42));
      expect(m.memory.getSubRom()?.[0]).toBe(0x5B);
      expect(m.prepare(view)).toEqual([]);
    } finally { m.destroy(); }
  });

  it('takes a 48KB image as BIOS + sub-ROM, and a 32KB one as the BIOS alone', () => {
    const mem = memory();
    const both = new Uint8Array(0xC000);
    both[0] = 0x11; both[0x8000] = 0x22;
    mem.loadROM(both);
    expect(mem.getRom().length).toBe(0x8000);
    expect(mem.getSubRom()![0]).toBe(0x22);
    mem.loadROM(new Uint8Array(0x8000).fill(0x33));
    expect(mem.readByte(0)).toBe(0x33);
    expect(mem.getSubRom()![0]).toBe(0x22);
  });

  it('ignores a sub-ROM on an MSX1', () => {
    const mem = new MsxMemory();
    mem.loadROM(new Uint8Array(0xC000).fill(0x22));
    expect(mem.hasSubRom).toBe(false);
  });
});

describe('NMS 8245 slots', () => {
  it('expands slot 3 and no other', () => {
    const mem = memory();
    expect([0, 1, 2, 3].map(s => mem.isExpanded(s))).toEqual([false, false, false, true]);
  });

  it('has the sub-ROM in page 0 of 3-0, read-only and not mirrored', () => {
    const mem = memory();
    selectSub(mem, 0);
    expect(mem.readByte(0x0000)).toBe(0x5B);
    expect(mem.readByte(0x3FFF)).toBe(0xB5);
    mem.writeByte(0x0000, 0);
    expect(mem.readByte(0x0000)).toBe(0x5B);
    expect(mem.readByte(0x4000)).toBe(0xFF);
    expect(mem.readByte(0x8000)).toBe(0xFF);
  });

  it('has nothing in 3-1 or in slot 2', () => {
    const mem = memory();
    selectSub(mem, 1);
    for (const a of [0x0000, 0x4000, 0x8000]) {
      mem.writeByte(a, 0x12);
      expect(mem.readByte(a)).toBe(0xFF);
    }
    mem.setPrimarySlots(0xAA);
    for (const a of [0x0000, 0x4000, 0x8000, 0xC000, 0xFFFF]) {
      mem.writeByte(a, 0x12);
      expect(mem.readByte(a)).toBe(0xFF);
    }
  });

  it('shows the disk ROM in page 1 of 3-3 only, with the registers in pages 1 and 2', () => {
    const mem = memory();
    const disk = new MsxDiskInterface();
    const rom = new Uint8Array(0x4000).fill(0xC9);
    disk.loadROM(rom);
    selectSub(mem, 3);
    expect(mem.readByte(0x4000)).toBe(0xFF);          // no controller fitted
    mem.setDiskInterface(disk);
    expect(mem.readByte(0x4000)).toBe(0xC9);
    expect(mem.readByte(0x7FF7)).toBe(0xC9);          // the ROM's last byte below the registers
    expect(mem.readByte(0x0000)).toBe(0xFF);
    expect(mem.readByte(0x8000)).toBe(0xFF);          // no ROM in page 2 …
    expect(mem.readByte(0xBFF7)).toBe(0xFF);
    mem.writeByte(0xBFFA, 0x07);                      // … but the sector register answers there
    expect(mem.readByte(0xBFFA)).toBe(0x07);
    expect(mem.readByte(0x7FFA)).toBe(0x07);
    expect(mem.snapshot()[0xA000]).toBe(0xFF);
  });
});

describe('RAM mapper', () => {
  it('shows any of the eight segments in any page, and the same one in two', () => {
    const mem = memory();
    selectSub(mem, 2);
    for (let seg = 0; seg < 8; seg++) {
      mem.setMapper(1, seg);
      mem.writeByte(0x4000, 0xA0 + seg);
      mem.writeByte(0x7FFF, 0x50 + seg);
    }
    for (let seg = 0; seg < 8; seg++) {
      mem.setMapper(2, seg);
      expect(mem.readByte(0x8000)).toBe(0xA0 + seg);
      expect(mem.readByte(0xBFFF)).toBe(0x50 + seg);
      expect(mem.getRamBank(seg)[0]).toBe(0xA0 + seg);
    }
    mem.setMapper(1, 3); mem.setMapper(2, 3);
    mem.writeByte(0x4123, 0x77);
    expect(mem.readByte(0x8123)).toBe(0x77);
  });

  it('decodes three bits of a segment number for 128KB', () => {
    const mem = memory();
    selectSub(mem, 2);
    mem.setMapper(0, 5);
    mem.writeByte(0x0000, 0x99);
    mem.setMapper(1, 0x0D);                           // 13 mod 8 = 5
    expect(mem.readByte(0x4000)).toBe(0x99);
  });

  it('maps page 3 too, under the sub-slot register at 0xFFFF', () => {
    const mem = memory();
    selectSub(mem, 2);
    mem.setMapper(3, 1); mem.writeByte(0xC000, 0x11); mem.writeByte(0xFFFE, 0x1E);
    mem.setMapper(3, 2); mem.writeByte(0xC000, 0x22);
    mem.setMapper(3, 1);
    expect(mem.readByte(0xC000)).toBe(0x11);
    expect(mem.readByte(0xFFFE)).toBe(0x1E);
    expect(mem.readByte(0xFFFF)).toBe(0x55);          // the complement of 0xAA
    expect(mem.getRamBank(1)[0x3FFF]).toBe(0);        // and the write to it missed the RAM
  });

  it('gives BASIC\'s tools the RAM at the addresses the mapper puts it', () => {
    const mem = memory();
    selectSub(mem, 2);
    [3, 2, 1, 0].forEach((seg, p) => mem.setMapper(p, seg));
    mem.writeByte(0x8001, 0x18);
    mem.writeByte(0xF676, 0x01);
    mem.setPrimarySlots(0);                           // whatever is paged in
    const snap = mem.ramSnapshot();
    expect(snap[0x8001]).toBe(0x18);
    expect(snap[0xF676]).toBe(0x01);
    expect(mem.ramBytes().length).toBe(0x20000);
  });
});

describe('MSX2 ports', () => {
  it('reaches the mapper at 0xFC-0xFF, the unused bits reading high', () => {
    const m = new MsxMachine('nms-8245');
    try {
      m.cpu.portOut(0xFC, 3); m.cpu.portOut(0xFF, 0x46);
      expect(m.cpu.portIn(0xFC)).toBe(0xFB);
      expect(m.cpu.portIn(0xFF)).toBe(0xFE);
      expect(m.cpu.portIn(0xFD)).toBe(0xF8);
    } finally { m.destroy(); }
  });

  it('reaches the V9938 palette at 0x9A and its registers indirectly at 0x9B', () => {
    const m = new MsxMachine('nms-8245');
    try {
      const vdp = m.vdp as V9938;
      const control = (v: number, r: number) => { m.cpu.portOut(0x99, v); m.cpu.portOut(0x99, 0x80 | r); };
      control(5, 16);                                 // palette entry 5 …
      m.cpu.portOut(0x9A, 0x70); m.cpu.portOut(0x9A, 0x00);   // … = full red
      expect(vdp.pens[5] & 0xFFFFFF).toBe(0x0000FF);
      control(18, 17);                                // R17: start at R18, auto-increment
      m.cpu.portOut(0x9B, 0x12); m.cpu.portOut(0x9B, 0x34);
      expect([vdp.regs[18], vdp.regs[19]]).toEqual([0x12, 0x34]);
    } finally { m.destroy(); }
  });

  it('has none of them on an MSX1', () => {
    const m = new MsxMachine('hx-10');
    try {
      for (const port of [0xB5, 0xFC, 0xFD, 0xFE, 0xFF]) {
        m.cpu.portOut(port, 0x02);
        expect(m.cpu.portIn(port)).toBe(0xFF);
      }
    } finally { m.destroy(); }
  });
});

describe('MSX2 clock', () => {
  const NOON = Date.UTC(2028, 1, 28, 23, 59, 50);   // Monday 28 February 2028

  function read(clock: MsxClock, reg: number): number { clock.select(reg); return clock.read(); }

  it('keeps the host\'s time, with the year counted from 1980 and the top bits high', () => {
    let now = NOON;
    const clock = new MsxClock(() => now);
    expect([1, 0].map(r => read(clock, r))).toEqual([0xF5, 0xF0]);        // 50 seconds
    expect([5, 4, 3, 2].map(r => read(clock, r) & 15)).toEqual([2, 3, 5, 9]);
    expect([12, 11].map(r => read(clock, r) & 15)).toEqual([4, 8]);       // 2028 - 1980 = 48
    expect(read(clock, 6) & 15).toBe(1);
    now += 10_000;                                    // 2028 is a leap year: on to the 29th
    expect([8, 7, 10, 9].map(r => read(clock, r) & 15)).toEqual([2, 9, 0, 2]);
    expect(read(clock, 0)).toBe(0xF0);
  });

  it('keeps running between a save and a load, and keeps its RAM', () => {
    let now = NOON;
    const clock = new MsxClock(() => now);
    clock.select(13); clock.write(0x0A);              // clock on, register page 2 (RAM)
    clock.select(3); clock.write(0x0C);
    const w = new StateWriter();
    clock.saveState(w);
    now += 3_600_000;
    const later = new MsxClock(() => now);
    later.loadState(new StateReader(w.finish()));
    expect(later.read()).toBe(0xFC);                  // the latched register is still selected
    expect(later.chip.getTime()).toMatchObject({ day: 29, month: 2, hour: 0, min: 59, sec: 50 });
  });

  it('follows the host when its clock is put back, over a midnight and a month', () => {
    let now = Date.UTC(2028, 2, 1, 0, 30, 0);
    const clock = new MsxClock(() => now);
    now -= 3_600_000;
    clock.read();
    expect(clock.chip.getTime()).toMatchObject({ year: 48, month: 2, day: 29, hour: 23, min: 30, leap: 0 });
    now += 60_000;
    clock.read();
    expect(clock.chip.getTime()).toMatchObject({ day: 29, hour: 23, min: 31 });
  });

  it('notes what a program sets, but not the page register', () => {
    const clock = new MsxClock(() => NOON);
    clock.select(13); clock.write(0x0A);
    expect(clock.changed).toBe(false);
    clock.select(3); clock.write(0);                  // as it was
    expect(clock.changed).toBe(false);
    clock.write(5);
    expect(clock.changed).toBe(true);
  });

  /** A host that keeps what it is given. */
  function hostWith(store: Map<string, Uint8Array>): MachineHost {
    return {
      setStatus() {}, requestModel: async () => false,
      persistMedia(key, data) { if (data) store.set(key, data); else store.delete(key); },
      restoreMedia: async key => { const data = store.get(key); return data ? { data, name: '' } : null; },
    };
  }

  it('is stored by the host within a second of a change, and read back', async () => {
    const store = new Map<string, Uint8Array>();
    const m = new MsxMachine('nms-8245'), later = new MsxMachine('nms-8245');
    try {
      m.attachHost(hostWith(store));
      await m.restorePersisted();
      m.turbo = true;
      for (let i = 0; i < 60; i++) m.tick();
      expect(store.size).toBe(0);
      m.cpu.portOut(0xB4, 13); m.cpu.portOut(0xB5, 0x0B);     // register page 3
      m.cpu.portOut(0xB4, 7); m.cpu.portOut(0xB5, 0x09);
      for (let i = 0; i < 60; i++) m.tick();
      expect([...store.keys()]).toEqual(['nms-8245-clock']);
      later.attachHost(hostWith(store));
      await later.restorePersisted();
      later.cpu.portOut(0xB4, 13); later.cpu.portOut(0xB5, 0x0B);
      later.cpu.portOut(0xB4, 7);
      expect(later.cpu.portIn(0xB5)).toBe(0xF9);
    } finally { m.destroy(); later.destroy(); }
  });

  it('does not overwrite the stored clock before reading it, and survives a bad one', async () => {
    const bad = new Uint8Array([1, 2, 3]);
    const store = new Map([['nms-8245-clock', bad]]);
    const m = new MsxMachine('nms-8245');
    m.attachHost(hostWith(store));
    m.reset();
    expect(store.get('nms-8245-clock')).toBe(bad);
    await m.restorePersisted();
    expect(m.clock!.chip.getTime().month).toBe(new Date().getMonth() + 1);
    m.destroy();
    expect(store.get('nms-8245-clock')!.length).toBeGreaterThan(3);
  });

  it('is not stopped or cleared by a machine reset', () => {
    const m = new MsxMachine('nms-8245');
    try {
      m.cpu.portOut(0xB4, 13); m.cpu.portOut(0xB5, 0x0A);
      m.cpu.portOut(0xB4, 0); m.cpu.portOut(0xB5, 0x0A);
      m.reset();
      m.cpu.portOut(0xB4, 0);
      expect(m.cpu.portIn(0xB5)).toBe(0xFA);
    } finally { m.destroy(); }
  });
});

describe('V9938 fields', () => {
  /** DI; JR $ */
  function idle(): MsxMachine {
    const m = new MsxMachine('nms-8245');
    m.start = async () => {};
    const rom = new Uint8Array(0x8000);
    rom.set([0xF3, 0x18, 0xFE]);
    m.loadROM(rom);
    m.reset();
    return m;
  }

  it('follows R9 between 313 and 262 lines, from the next field', () => {
    const m = idle();
    try {
      m.vdp.regs[9] = 0x02;
      m.tick();
      expect(m.tStatesPerFrame).toBe(71364);
      expect(m.refreshHz).toBeCloseTo(50.159, 3);
      const start = m.cpu.tStates;
      m.vdp.regs[9] = 0x00;
      m.tick();
      expect(m.tStatesPerFrame).toBe(59736);
      expect(m.refreshHz).toBeCloseTo(59.923, 3);
      m.tick();
      // Two 60 Hz fields, give or take the instruction each ends in.
      expect(Math.abs(m.cpu.tStates - start - 2 * 59736)).toBeLessThan(26);
      expect(m.beamInfo()).toMatchObject({ linesPerFrame: 262, cyclesPerLine: 228 });
    } finally { m.destroy(); }
  });

  it('reports the PAL rate before it has run, so the monitor starts as a PAL one', () => {
    const m = new MsxMachine('nms-8245');
    try { expect(m.refreshHz).toBeCloseTo(50.159, 3); } finally { m.destroy(); }
  });

  it.each([[0x00, 24], [0x80, 14]])('draws the first line where R9=%i puts it', (r9, top) => {
    const m = idle();
    try {
      const vdp = m.vdp as V9938;
      expect([m.frameWidth, m.frameHeight]).toEqual([576, 240]);
      // GRAPHIC 1, display on, every pattern solid, white on black over a blue border.
      vdp.regs[1] = 0x40; vdp.regs[9] = r9; vdp.regs[7] = 0x04; vdp.regs[8] = 0x02;
      vdp.regs[2] = 0x01; vdp.regs[3] = 0x20;
      vdp.vram.fill(0xFF, 0, 0x400);                  // patterns 0-127 at 0x0000
      vdp.vram.fill(0xF1, 0x800, 0x820);              // colours
      m.tick();
      const px = new Uint32Array(m.pixels.buffer);
      const at = (x: number, y: number) => px[y * 576 + x];
      expect(at(32, top - 1)).toBe(vdp.pens[4]);
      expect(at(32, top)).toBe(vdp.pens[15]);
      expect(at(31, top)).toBe(vdp.pens[4]);
      expect(at(543, top)).toBe(vdp.pens[15]);
      expect(at(544, top)).toBe(vdp.pens[4]);
    } finally { m.destroy(); }
  });
});

describe('MSX2 text', () => {
  const put = (vram: Uint8Array, at: number, s: string) => { for (let i = 0; i < s.length; i++) vram[at + i] = s.charCodeAt(i); };

  it('reads 80 columns from a 17-bit table, whose low two R2 bits are a mask', () => {
    const v = new V9938();
    v.regs[0] = 0x04; v.regs[1] = 0x50;               // TEXT 2
    v.regs[2] = 0x4F;                                 // A16-A12 = 0x13000, mask bits set… (0x4C << 10)
    v.vram.fill(0x20, 0x13000, 0x13000 + 80 * 24);
    put(v.vram, 0x13000 + 80 * 23 + 70, 'corner');
    const lines = new MsxScreenText().ocr(v.vram, v.regs, v.mode()).split('\n');
    expect(lines.length).toBe(24);
    expect(lines[23]).toBe(' '.repeat(70) + 'corner');
  });

  it('places the overlay over the centred 480-pixel text', () => {
    const m = new MsxMachine('nms-8245');
    try {
      m.vdp.regs[1] = 0x50;                           // TEXT 1, 192 lines
      expect(m.ocrFieldBox()).toEqual({ x: 48, y: 24, width: 480, height: 192 });
      m.vdp.regs[0] = 0x04;                           // TEXT 2
      expect(m.ocrFieldBox()).toEqual({ x: 48, y: 24, width: 480, height: 192 });
      m.vdp.regs[0] = 0x06; m.vdp.regs[1] = 0x40;     // GRAPHIC 4
      expect(m.ocrFieldBox()).toBeNull();
    } finally { m.destroy(); }
  });
});

describe('NMS 8245 snapshot', () => {
  /**
   * 0000 DI; slot 3 in pages 2-3, sub-slot 2 there; mapper pages 2-3 = 1, 0;
   *      SP = F000; IM 1; display and frame interrupt on; EI
   * loop: INC B; OUT (98h),B; LD A,B; AND 7; OUT (FEh),A; LD (8000h),A; JR loop
   * 0038 IN A,(99h); LD HL,C001h; INC (HL); EI; RETI
   */
  function bios(): Uint8Array {
    const rom = new Uint8Array(0x8000);
    rom.set([
      0xF3, 0x3E, 0xF0, 0xD3, 0xA8, 0x3E, 0xA0, 0x32, 0xFF, 0xFF, 0x3E, 0x01, 0xD3, 0xFE, 0xAF, 0xD3, 0xFF,
      0x31, 0x00, 0xF0, 0xED, 0x56, 0x3E, 0x60, 0xD3, 0x99, 0x3E, 0x81, 0xD3, 0x99, 0xC3, 0x40, 0x00,
    ]);
    rom.set([0xF5, 0xE5, 0xC3, 0x60, 0x00], 0x38);
    rom.set([0xFB, 0x04, 0x78, 0xD3, 0x98, 0xE6, 0x07, 0xD3, 0xFE, 0x32, 0x00, 0x80, 0x18, 0xF3], 0x40);
    rom.set([0xDB, 0x99, 0x21, 0x01, 0xC0, 0x34, 0xE1, 0xF1, 0xFB, 0xED, 0x4D], 0x60);
    return rom;
  }

  function machine(): MsxMachine {
    const m = new MsxMachine('nms-8245');
    m.start = async () => {};
    m.loadSubRom(page(0x5B, 0xB5));
    m.loadROM(bios());
    m.reset();
    return m;
  }

  it('resumes exactly, mapper, sub-slots and V9938 included', async () => {
    const probe = machine();
    for (let i = 0; i < 20; i++) probe.tick();
    // The program really does run from mapped RAM with the interrupt on.
    expect(probe.memory.getRamBank(0)[1]).toBeGreaterThan(15);
    expect(probe.memory.getRamBank(7)[0]).toBe(7);
    probe.destroy();
    await expectExactResume({
      make: machine,
      ext: '.msxstate',
      before: 29,
      after: 17,
      scramble: m => {
        m.memory.getRamBank(5).fill(0x77);
        m.cpu.portOut(0xFF, 6);
        m.vdp.regs[9] = 0x82;
        m.cpu.pc = 0x0041;
      },
    });
  });
});

describe('NMS 8245 disk drive', () => {
  const view = (values: Record<string, unknown> = {}): SettingsView => ({
    get<T>(key: string, fallback: T): T { return (key in values ? values[key] : fallback) as T; },
  });
  const DISK_ROM = page(0x41, 0x42);

  it('is built in, with one drive unless two are chosen, whatever the MSX1 card setting', () => {
    const m = new MsxMachine('nms-8245');
    try {
      m.loadDiskRom(DISK_ROM);
      m.prepare(view({ 'msx-floppy': false }));
      expect(m.services.disks.drives.map(d => d.id)).toEqual(['a']);
      m.prepare(view({ 'drive-count:msx': 2 }));
      expect(m.services.disks.drives.map(d => d.id)).toEqual(['a', 'b']);
      m.applySettings(view({ 'msx-floppy': false }));
      expect(m.services.disks.drives.length).toBe(2);
    } finally { m.destroy(); }
  });

  it('offers no disk interface as a peripheral, where the MSX1 models do', () => {
    const ui = (model: MsxModel) => msxDescriptor(model).ui;
    expect(ui('nms-8245').peripherals).toEqual([]);
    expect(ui('nms-8245').requires?.builtinDisk).toBeUndefined();
    for (const model of ['hx-10', 'hb-55', 'hb-55p'] as const) {
      expect(ui(model).peripherals?.map(p => p.setting)).toEqual(['msx-floppy']);
      expect(ui(model).requires?.builtinDisk).toBe('msx-floppy');
      expect(ui(model).defaultBuiltinDrives).toBeUndefined();
    }
  });
});
