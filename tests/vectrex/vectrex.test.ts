/**
 * Vectrex machine skeleton (Phase 4 of docs/plans/vectrex.md).
 *
 * The memory map, cartridge decode and PSG bus are checked against the plan's
 * decode table (from the repair manual) and the AY-3-8912's BDIR/BC1 truth
 * table. The boot tests run the real system ROM, which is not committed: it
 * is read from `mcp/.cache/vectrex-system.rom` (Mine Storm then the executive,
 * 8K, CRC32 ba13fb57 — the two R2 images roms/vectrex/minestorm-gce-1982.rom
 * and exec-gce-1982.rom concatenated) and those tests skip without it.
 *
 * Boot expectations come from the executive's own code: its cold start runs
 * the logo until the frame counter at $C825 passes $1FF, compares the first
 * 11 bytes at $0000 with "g GCE 1982" and $80 (the year digits may differ),
 * and finally jumps to the byte after the cart's title list, or into Mine
 * Storm at $E000's when the compare fails.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { VectrexMachine } from '@/machines/vectrex/vectrex-machine.ts';
import { VectrexCartridge } from '@/machines/vectrex/cartridge.ts';
import { vectrexEntry } from '@/machines/vectrex/descriptor.ts';
import { registry } from '@/machines/registry.ts';
import { VECTREX_BIOS_WAIT_RECAL } from '@/machines/vectrex/constants.ts';

const ROM_PATH = join(process.cwd(), 'mcp', '.cache', 'vectrex-system.rom');
const HAVE_ROM = existsSync(ROM_PATH);

/** A machine with a stand-in ROM whose reset vector points at $F000. */
function bare(): VectrexMachine {
  const m = new VectrexMachine('vectrex', null);
  const rom = new Uint8Array(0x2000).fill(0x12); // NOPs
  rom[0x1FFE] = 0xF0; rom[0x1FFF] = 0x00;
  m.loadROM(rom);
  m.reset();
  return m;
}

/**
 * A minimal cart: the header, the executive's own first tune ($FD0D), one
 * title line, the end of the list, then `BRA *` at $0017.
 */
function headerCart(): Uint8Array {
  return new Uint8Array([
    0x67, 0x20, 0x47, 0x43, 0x45, 0x20, 0x31, 0x39, 0x38, 0x32, 0x80, // "g GCE 1982", $80
    0xFD, 0x0D,                                                       // music
    0xF8, 0x50, 0x20, 0xD6, 0x54, 0x45, 0x53, 0x54, 0x80,             // h, w, y, x, "TEST", $80
    0x00,                                                             // end of titles
    0x20, 0xFE,                                                       // $0017: BRA $0017
  ]);
}

describe('registration', () => {
  it('is one kind with one model, on the 6809 family', () => {
    expect(registry.filter(e => e.kind === 'vectrex')).toHaveLength(1);
    expect(vectrexEntry.models).toEqual(['vectrex']);
    expect(vectrexEntry.descriptor('vectrex').cpuFamily).toBe('m6809');
  });

  it('boots from Mine Storm + the executive, in that order', () => {
    expect(vectrexEntry.romSources('vectrex')).toEqual([
      'vectrex/minestorm-gce-1982.rom', 'vectrex/exec-gce-1982.rom',
    ]);
    // Recognised by content: Mine Storm's header first, the $F000 reset vector last.
    const image = new Uint8Array(0x2000);
    image.set([0x67, 0x20, 0x47, 0x43, 0x45]);
    image[0x1FFE] = 0xF0;
    expect(vectrexEntry.detectModelForRom(image)).toBe('vectrex');
    // Any other 8K image (another machine's ROM) is not claimed.
    expect(vectrexEntry.detectModelForRom(new Uint8Array(0x2000))).toBeNull();
    image[0x1FFE] = 0xE0;
    expect(vectrexEntry.detectModelForRom(image)).toBeNull();
  });

  it('hides the BASIC, text and keyboard panes', () => {
    const hidden = vectrexEntry.descriptor('vectrex').ui.hiddenPanes;
    for (const pane of ['basic-panel', 'basic-vars-panel', 'sysvar-panel', 'text-panel', 'keyboard-panel']) {
      expect(hidden).toContain(pane);
    }
  });
});

describe('memory map', () => {
  it('1K of RAM at $C800 is seen again at $CC00', () => {
    const m = bare();
    m.memory.writeByte(0xC800, 0x5A);
    expect(m.memory.readByte(0xCC00)).toBe(0x5A);
    m.memory.writeByte(0xCFFF, 0xA5);
    expect(m.memory.readByte(0xCBFF)).toBe(0xA5);
  });

  it('the VIA repeats every 16 bytes through $D000-$D7FF', () => {
    const m = bare();
    m.memory.writeByte(0xD003, 0xFF); // DDRA
    expect(m.via.ddra).toBe(0xFF);
    m.memory.writeByte(0xD7F3, 0x0F);
    expect(m.via.ddra).toBe(0x0F);
  });

  it('$D800-$DFFF writes both RAM and the VIA; a read is their AND', () => {
    const m = bare();
    m.memory.writeByte(0xD803, 0xF0); // RAM $C803 and DDRA
    expect(m.memory.readByte(0xC803)).toBe(0xF0);
    expect(m.via.ddra).toBe(0xF0);
    m.memory.writeByte(0xC803, 0x3C); // RAM only
    expect(m.memory.readByte(0xD803)).toBe(0x3C & 0xF0);
  });

  it('the ROM ignores writes', () => {
    const m = bare();
    m.memory.writeByte(0xF000, 0x00);
    expect(m.memory.readByte(0xF000)).toBe(0x12);
  });

  it('an empty cart slot and $C000-$C7FF read the last byte on the bus', () => {
    const m = bare();
    // $F000: LDA $0123 reads open bus. LDA extended spends a dead cycle with
    // $FFFF on the address bus just before the data read, and the ROM answers
    // there, so the bus still holds the ROM's byte at $FFFF.
    m.memory.rom.set([0xB6, 0x01, 0x23], 0x1000);
    m.memory.rom[0x1FFF] = 0x77;
    m.cpu.pc = 0xF000;
    m.stepInstruction();
    expect(m.cpu.a).toBe(0x77);
    m.memory.lastBus = 0x99;
    expect(m.memory.readByte(0xC400)).toBe(0x99);
  });
});

describe('cartridge', () => {
  it('a small image repeats through $0000-$7FFF', () => {
    const c = new VectrexCartridge();
    const img = new Uint8Array(0x1000).map((_, i) => i & 0xFF);
    c.insert(img, '4k.bin');
    expect(c.read(0x1005)).toBe(0x05);
    expect(c.read(0x7FFF)).toBe(0xFF);
    expect(c.decodes(0x8000)).toBe(false);
  });

  it('a 48K image runs flat into $8000-$BFFF', () => {
    const c = new VectrexCartridge();
    const img = new Uint8Array(0xC000);
    img[0x8000] = 0x42;
    c.insert(img, '48k.bin');
    expect(c.decodes(0x8000)).toBe(true);
    expect(c.read(0x8000)).toBe(0x42);
  });

  it('a 64K image banks on PB6, high selecting the second 32K', () => {
    const c = new VectrexCartridge();
    const img = new Uint8Array(0x10000);
    img[0x0010] = 0x01; img[0x8010] = 0x02;
    c.insert(img, '64k.bin');
    c.setPb6(true);
    expect(c.read(0x0010)).toBe(0x02);
    c.setPb6(false);
    expect(c.read(0x0010)).toBe(0x01);
    expect(c.decodes(0x8000)).toBe(false);
  });

  it('recognises the executive\'s header', () => {
    const c = new VectrexCartridge();
    c.insert(headerCart(), 'test.bin');
    expect(c.hasHeader).toBe(true);
    c.insert(new Uint8Array([0x67, 0x20, 0x47, 0x43, 0x46]), 'bad.bin');
    expect(c.hasHeader).toBe(false);
  });

  it('refuses an empty or over-64K image', () => {
    const c = new VectrexCartridge();
    expect(c.insert(new Uint8Array(0), 'x')).toBe(false);
    expect(c.insert(new Uint8Array(0x10001), 'x')).toBe(false);
    expect(c.fitted).toBe(false);
  });
});

describe('PSG bus (PB4 = BDIR, PB3 = BC1, data on port A)', () => {
  /** The executive's write sequence: index, latch, idle, data, write, idle. */
  function psgWrite(m: VectrexMachine, reg: number, val: number): void {
    const w = (a: number, v: number) => m.memory.writeByte(a, v);
    w(0xD001, reg); w(0xD000, 0x19); w(0xD000, 0x01);
    w(0xD001, val); w(0xD000, 0x11); w(0xD000, 0x01);
  }

  it('latches the index and writes the register', () => {
    const m = bare();
    m.memory.writeByte(0xD002, 0xFF); // DDRB: all outputs
    m.memory.writeByte(0xD003, 0xFF); // DDRA: all outputs
    psgWrite(m, 8, 0x0F);
    expect(m.psg.ay.readRegister(8)).toBe(0x0F);
    psgWrite(m, 0, 0xAB);
    expect(m.psg.ay.readRegister(0)).toBe(0xAB);
  });

  it('reads the buttons, active low, through register 14', () => {
    const m = bare();
    m.memory.writeByte(0xD002, 0xFF);
    m.memory.writeByte(0xD003, 0xFF);
    m.psg.buttons = 0xFF & ~0x02; // controller 1, button 2 held
    m.memory.writeByte(0xD001, 14);
    m.memory.writeByte(0xD000, 0x19); // latch
    m.memory.writeByte(0xD000, 0x01);
    m.memory.writeByte(0xD003, 0x00); // port A in
    m.memory.writeByte(0xD000, 0x09); // read
    expect(m.memory.readByte(0xD001)).toBe(0xFD);
  });

  it('host keys A-S-D-F are controller 1\'s buttons', () => {
    const m = bare();
    const key = (code: string) => ({ code, key: '', shift: false, ctrl: false, alt: false });
    m.services.input.keyDown(key('KeyD'));
    expect(m.psg.buttons).toBe(0xFB);
    m.services.input.keyUp(key('KeyD'));
    expect(m.psg.buttons).toBe(0xFF);
  });
});

describe.skipIf(!HAVE_ROM)('boot with the real system ROM', () => {
  function boot(cart?: Uint8Array): VectrexMachine {
    const m = new VectrexMachine('vectrex', null);
    m.loadROM(new Uint8Array(readFileSync(ROM_PATH)));
    if (cart) m.memory.cart.insert(cart, 'test.bin');
    m.reset();
    return m;
  }

  it('reaches Wait_Recal in its first frame, then once a frame (VIA T2 pacing)', () => {
    const m = boot();
    m.breakpoints.add(VECTREX_BIOS_WAIT_RECAL);
    expect(m.runUntil(1)).toBe(1);
    expect(m.breakpointHit).toBe(VECTREX_BIOS_WAIT_RECAL);
    m.breakpoints.clear();
    let calls = 0;
    const end = m.cpu.tStates + 100 * 30000;
    while (m.cpu.tStates < end) {
      if (m.cpu.pc === VECTREX_BIOS_WAIT_RECAL) calls++;
      m.stepInstruction();
    }
    expect(calls).toBe(100);
  });

  it('with no cart, runs the logo for over 10 s and then enters Mine Storm', () => {
    const m = boot();
    let enteredAt = -1;
    while (m.cpu.tStates < 20 * 1_500_000) {
      if (m.cpu.pc >= 0xE000 && m.cpu.pc < 0xF000) { enteredAt = m.cpu.tStates; break; }
      m.stepInstruction();
    }
    // The logo loop alone is 512 frames of 30000 cycles.
    expect(enteredAt).toBeGreaterThan(512 * 30000);
    expect(enteredAt).toBeLessThan(20 * 1_500_000);
  });

  it('draws the boot logo: a picture centred on the screen, inside it', () => {
    const m = boot();
    m.runUntil(100);
    // The BIOS draws its dashed double frame around the logo symmetrically
    // about the origin, so the lit picture's bounding box is centred.
    const px = m.pixels;
    let minX = 640, maxX = -1, minY = 800, maxY = -1;
    for (let y = 0; y < 800; y++) {
      for (let x = 0; x < 640; x++) {
        if (px[(y * 640 + x) * 4] < 64) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    expect(maxX).toBeGreaterThan(minX);
    expect(Math.abs((minX + maxX) / 2 - 320)).toBeLessThanOrEqual(3);
    expect(Math.abs((minY + maxY) / 2 - 400)).toBeLessThanOrEqual(3);
    // It is a frame, not a speck, and it stays on the screen.
    expect(maxX - minX).toBeGreaterThan(320);
    expect(minX).toBeGreaterThan(0);
    expect(maxX).toBeLessThan(639);
  });

  it('with a header cart, jumps to the code after its title list', () => {
    const m = boot(headerCart());
    m.breakpoints.add(0x0017);
    m.runUntil(1000);
    expect(m.breakpointHit).toBe(0x0017);
    // It never went into Mine Storm on the way.
    expect(m.frameNumber).toBeGreaterThan(512);
  });
});
