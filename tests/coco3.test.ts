/**
 * Tandy Color Computer 3: the GIME's MMU, ROM map, constant page, vectors,
 * interrupt registers, timer and palette, and, when the CoCo 3 ROM is in the
 * MCP cache (`mcp/.cache/coco/coco3.rom`), a real boot to Super Extended
 * BASIC, its 40/80-column text, an HSCREEN and a snapshot.
 *
 * The expectations come from the GIME references in docs/plans/coco.md
 * (Lomont's "Color Computer 1/2/3 Hardware Programming", Sock Master's GIME
 * register reference) and from the CoCo 3 ROM's own boot code, not from the
 * implementation.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { IScreenRenderer } from '@/display/renderer.ts';
import { Coco3Machine } from '@/machines/coco/coco3-machine.ts';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import { CocoFrameProbe } from '@/machines/coco/services/frame-probe.ts';
import { cocoEntry } from '@/machines/coco/descriptor.ts';
import { Gime, GIME_TMR, GIME_VBORD } from '@/machines/coco/gime.ts';
import { GIME_FONT } from '@/machines/coco/gime-font.ts';
import { gimeRgbColour } from '@/machines/coco/coco3-video.ts';
import { mc6847Colour } from '@/cores/mc6847.ts';
import { decodeNativeState, saveNativeState } from '@/machines/shared/native-state.ts';
import { COCO_STATE } from '@/machines/coco/snapshots/coco-state.ts';

const ROM = join(process.cwd(), 'mcp', '.cache', 'coco', 'coco3.rom');
const haveRom = existsSync(ROM);

/** A blank machine whose 32K ROM holds `fill`, with recognisable bytes at
 *  the start of each 8K and the reset vector. */
function machine(): Coco3Machine {
  const m = new Coco3Machine(null);
  const rom = new Uint8Array(0x8000).fill(0xEE);
  for (let k = 0; k < 4; k++) rom[k * 0x2000] = 0xA0 + k;
  rom[0x7FFE] = 0x8C; rom[0x7FFF] = 0x1B;
  m.loadROM(rom);
  m.reset();
  return m;
}

const w = (m: Coco3Machine, addr: number, v: number) => m.memory.writeByte(addr, v);
const r = (m: Coco3Machine, addr: number) => m.memory.readByte(addr);

describe('coco3 registration', () => {
  it('is the coco kind\'s third model: a 768x244 frame of half-width pixels, the power-on CoCo 1/2 picture 512 wide in it', () => {
    expect(cocoEntry.models).toContain('coco3');
    const d = cocoEntry.descriptor('coco3');
    expect(d.screen.width).toBe(768);
    expect(d.screen.height).toBe(244);
    expect(d.screen.pixelAspectX).toBe(0.5);
    // It powers up in the CoCo 1/2 mode: 256 pixels doubled, centred.
    expect([d.screen.borderLeft, d.screen.activeWidth]).toEqual([128, 512]);
  });

  it('detects the 32K ROM by its reset vector into the ROM', () => {
    const rom = new Uint8Array(0x8000);
    rom[0x7FFE] = 0x8C; rom[0x7FFF] = 0x1B;
    expect(cocoEntry.detectModelForRom(rom, 'coco2')).toBe('coco3');
    expect(cocoEntry.detectModelForRom(new Uint8Array(0x8000), 'coco2')).toBeNull();
  });
});

describe('coco3 MMU', () => {
  it('maps CPU $0000 to physical $70000 with the MMU off (slot n is block $38+n)', () => {
    const m = machine();
    w(m, 0xFFDF, 0); // all-RAM mode
    w(m, 0x0000, 0x5A);
    w(m, 0xE000, 0xA5);
    expect(m.memory.ram[0x70000]).toBe(0x5A);
    expect(m.memory.ram[0x7E000]).toBe(0xA5);
    m.destroy();
  });

  it('switches between the two tasks with INIT1 bit 0', () => {
    const m = machine();
    w(m, 0xFFDF, 0);
    w(m, 0xFFA0, 0x30); // task 0, slot 0: block $30
    w(m, 0xFFA8, 0x31); // task 1, slot 0: block $31
    w(m, 0xFF90, 0x40); // MMU on
    w(m, 0x0000, 0x11);
    w(m, 0xFF91, 0x01); // task 1
    w(m, 0x0000, 0x22);
    expect(m.memory.ram[0x60000]).toBe(0x11);
    expect(m.memory.ram[0x62000]).toBe(0x22);
    w(m, 0xFF91, 0x00);
    expect(r(m, 0x0000)).toBe(0x11);
    m.destroy();
  });

  it('folds blocks $00-$2F onto $30-$3F on a 128K board, and keeps them apart with 512K', () => {
    const m = machine();
    w(m, 0xFFDF, 0);
    w(m, 0xFFA0, 0x00);
    w(m, 0xFFA1, 0x30);
    w(m, 0xFF90, 0x40);
    w(m, 0x0000, 0x77);
    expect(r(m, 0x2000)).toBe(0x77);
    m.setRamSize(512);
    w(m, 0xFFDF, 0);
    w(m, 0xFFA0, 0x00);
    w(m, 0xFFA1, 0x30);
    w(m, 0xFF90, 0x40);
    w(m, 0x0000, 0x77);
    w(m, 0x2000, 0x33);
    expect(r(m, 0x0000)).toBe(0x77);
    expect(m.memory.ram[0x00000]).toBe(0x77);
    expect(m.memory.ram[0x60000]).toBe(0x33);
    m.destroy();
  });

  it('reads back the MMU registers\' six bits', () => {
    const m = machine();
    w(m, 0xFFA3, 0xFF);
    expect(r(m, 0xFFA3) & 0x3F).toBe(0x3F);
    m.destroy();
  });

  it('shows ROM for blocks $3C-$3F in ROM mode, the 8K the CPU address picks', () => {
    const m = machine();
    // Reset leaves map type 0 (ROM) and INIT0 0: MC1-MC0 = 00, 16K internal
    // + 16K external, so $8000 and $A000 are the internal ROM.
    expect(r(m, 0x8000)).toBe(0xA0);
    expect(r(m, 0xA000)).toBe(0xA1);
    // The external 16K: nothing in the cartridge port reads $FF.
    expect(r(m, 0xC000)).toBe(0xFF);
    w(m, 0xFF90, 0x02); // MC1-MC0 = 10: 32K internal
    expect(r(m, 0xC000)).toBe(0xA2);
    expect(r(m, 0xE000)).toBe(0xA3);
    // Any slot mapped to block $3C-$3F shows ROM too: the block's low two
    // bits pick the 8K ($3F the last, $3D the second).
    w(m, 0xFFA0, 0x3F);
    w(m, 0xFFA4, 0x3D);
    w(m, 0xFF90, 0x42);
    expect(r(m, 0x0000)).toBe(0xA3);
    expect(r(m, 0x8000)).toBe(0xA1);
    m.destroy();
  });

  it('starts a 32K Program Pak at $C000 and shows its other half at $8000 with MC1-MC0 = 11', () => {
    const m = machine();
    const pak = new Uint8Array(0x8000);
    pak[0x0000] = 0x10; pak[0x4000] = 0x14;
    m.memory.insertCartridge(pak);
    // The 16K + 16K map: the pak's first 16K at $C000 (where it starts).
    expect(r(m, 0xC000)).toBe(0x10);
    expect(r(m, 0x8000)).toBe(0xA0);
    // 32K external: the code at $C000 stays where it was.
    w(m, 0xFF90, 0x03);
    expect(r(m, 0xC000)).toBe(0x10);
    expect(r(m, 0x8000)).toBe(0x14);
    m.destroy();
  });

  it('writes to ROM go nowhere; all-RAM mode shows the RAM under it', () => {
    const m = machine();
    w(m, 0x8000, 0x99);
    expect(r(m, 0x8000)).toBe(0xA0);
    w(m, 0xFFDF, 0);
    expect(r(m, 0x8000)).toBe(0x00);
    w(m, 0x8000, 0x99);
    expect(r(m, 0x8000)).toBe(0x99);
    w(m, 0xFFDE, 0);
    expect(r(m, 0x8000)).toBe(0xA0);
    m.destroy();
  });

  it('reads the vectors from the internal ROM even in all-RAM mode', () => {
    const m = machine();
    w(m, 0xFFDF, 0);
    expect(r(m, 0xFFFE)).toBe(0x8C);
    expect(r(m, 0xFFFF)).toBe(0x1B);
    m.destroy();
  });

  it('maps $FE00-$FEFF to physical $7FE00 with MC3, whatever slot 7 holds', () => {
    const m = machine();
    w(m, 0xFFDF, 0);
    w(m, 0xFFA7, 0x30); // slot 7 elsewhere
    w(m, 0xFF90, 0x48); // MMU on, MC3
    w(m, 0xFE10, 0x42);
    expect(m.memory.ram[0x7FE10]).toBe(0x42);
    w(m, 0xFF90, 0x40); // MC3 off: slot 7's block $30
    expect(r(m, 0xFE10)).toBe(m.memory.ram[0x61E10]);
    m.destroy();
  });
});

describe('coco3 GIME interrupts', () => {
  it('latches a source only when enabled, hands it back on a read and clears it', () => {
    const g = new Gime();
    g.reset();
    g.raise(GIME_VBORD);
    expect(g.irqPending).toBe(0);
    g.write(0xFF92, GIME_VBORD);
    g.raise(GIME_VBORD);
    expect(g.read(0xFF92)).toBe(GIME_VBORD);
    expect(g.read(0xFF92)).toBe(0);
  });

  it('drives IRQ only while INIT0\'s IEN is set, FIRQ only with FEN', () => {
    const g = new Gime();
    g.reset();
    g.write(0xFF92, GIME_TMR);
    g.write(0xFF93, GIME_TMR);
    g.raise(GIME_TMR);
    expect(g.irq).toBe(false);
    expect(g.firq).toBe(false);
    g.write(0xFF90, 0x20);
    expect(g.irq).toBe(true);
    expect(g.firq).toBe(false);
    g.write(0xFF90, 0x10);
    expect(g.firq).toBe(true);
  });

  it('drops a pending source when its enable is written off', () => {
    const g = new Gime();
    g.reset();
    g.write(0xFF92, GIME_TMR | GIME_VBORD);
    g.raise(GIME_TMR);
    g.raise(GIME_VBORD);
    g.write(0xFF92, GIME_VBORD);
    expect(g.peek(0xFF92)).toBe(GIME_VBORD);
  });
});

describe('coco3 GIME timer', () => {
  it('reaches zero after reload + 1 counts and reloads (the 1987 GIME)', () => {
    const g = new Gime();
    g.reset();
    g.write(0xFF92, GIME_TMR);
    g.write(0xFF95, 4);
    g.write(0xFF94, 0); // restarts: 4 + 1 counts
    expect(g.count(4)).toBe(false);
    expect(g.count(1)).toBe(true);
    expect(g.read(0xFF92)).toBe(GIME_TMR);
    expect(g.count(4)).toBe(false);
    expect(g.count(1)).toBe(true);
  });

  it('only restarts on a write to $FF94, not $FF95', () => {
    const g = new Gime();
    g.reset();
    g.write(0xFF95, 10);
    g.write(0xFF94, 0); // 11 counts
    g.count(5);
    g.write(0xFF95, 100); // stored, not restarted: 6 left
    expect(g.count(5)).toBe(false);
    expect(g.count(1)).toBe(true);
  });

  it('stops with a reload of 0', () => {
    const g = new Gime();
    g.reset();
    g.write(0xFF95, 0);
    g.write(0xFF94, 0);
    expect(g.count(100000)).toBe(false);
  });

  it('counts lines unless INIT1\'s TINS selects the 279 ns clock', () => {
    const g = new Gime();
    g.reset();
    g.write(0xFF95, 0);
    g.write(0xFF94, 1); // $100: 257 counts
    for (let i = 0; i < 256; i++) expect(g.lineTick()).toBe(false);
    expect(g.lineTick()).toBe(true);
    g.write(0xFF91, 0x20);
    expect(g.lineTick()).toBe(false);
  });
});

describe('coco3 palette and video registers', () => {
  it('reads an RGB palette value as two bits a channel: R1 G1 B1 R0 G0 B0', () => {
    expect(gimeRgbColour(0x00)).toBe(mc6847Colour(0, 0, 0));
    expect(gimeRgbColour(0x3F)).toBe(mc6847Colour(0xFF, 0xFF, 0xFF));
    expect(gimeRgbColour(0x24)).toBe(mc6847Colour(0xFF, 0, 0));
    expect(gimeRgbColour(0x12)).toBe(mc6847Colour(0, 0xFF, 0));
    expect(gimeRgbColour(0x09)).toBe(mc6847Colour(0, 0, 0xFF));
    expect(gimeRgbColour(0x20)).toBe(mc6847Colour(0xAA, 0, 0));
    expect(gimeRgbColour(0x04)).toBe(mc6847Colour(0x55, 0, 0));
  });

  it('places the picture at ($FF9D:$FF9E) x 8, and in CoCo mode only at $FF9D bits 7-5 and $FF9E bits 5-0', () => {
    const g = new Gime();
    g.reset();
    g.write(0xFF9D, 0xE0); g.write(0xFF9E, 0x00);
    expect(g.videoBase).toBe(0x70000);
    g.write(0xFF9D, 0xD8); g.write(0xFF9E, 0x01);
    expect(g.videoBase).toBe(0x6C008);
    g.write(0xFF90, 0x80);
    expect(g.videoBase).toBe(0x60008);
    g.write(0xFF9E, 0xC1);
    expect(g.videoBase).toBe(0x60008);
  });
});

/** Boot Super Extended BASIC. */
function boot(): Coco3Machine {
  const m = new Coco3Machine(null);
  m.loadROM(new Uint8Array(readFileSync(ROM)));
  m.reset();
  for (let i = 0; i < 120; i++) m.tick();
  return m;
}

function typeAndRun(m: Coco3Machine, text: string, settle = 90): void {
  m.typeText(text);
  for (let i = 0; i < 6000 && m.pasteRemaining > 0; i++) m.tick();
  for (let i = 0; i < settle; i++) m.tick();
}

describe.skipIf(!haveRom)('coco3 boot (real ROM)', () => {
  it('boots to Super Extended BASIC\'s banner and OK, the MMU set up as the ROM loads it', () => {
    const m = boot();
    try {
      expect(m.ocrScreenForMcp()).toBe(
        'EXTENDED COLOR BASIC 2.0\nCOPR. 1982, 1986 BY TANDY\nUNDER LICENSE FROM MICROSOFT\nAND MICROWARE SYSTEMS CORP.\n\nOK',
      );
      // The ROM's table at $C246: task 0 maps the top 64K but for slot 2.
      expect([...m.gime.mmu.subarray(0, 8)]).toEqual([0x38, 0x39, 0x3A, 0x3B, 0x3C, 0x3D, 0x3E, 0x3F]);
      // Its composite palette at $C236.
      expect([...m.gime.palette]).toEqual([
        0x12, 0x24, 0x0B, 0x07, 0x3F, 0x1F, 0x09, 0x26, 0x00, 0x12, 0x00, 0x3F, 0x00, 0x12, 0x00, 0x26,
      ]);
      expect(m.gime.cocoMode).toBe(true);
      expect(m.sam.ty).toBe(true);
    } finally {
      m.destroy();
    }
  });

  it('counts one TIMER tick a field: the field sync interrupt runs at the 263-line rate', () => {
    const m = boot();
    try {
      // Color BASIC's TIMVAL ($0112-$0113), which its IRQ handler counts up
      // on every field sync interrupt.
      const timval = () => { const ram = m.basicRam(); return (ram[0x112] << 8) | ram[0x113]; };
      const before = timval();
      for (let i = 0; i < 300; i++) m.tick();
      expect((timval() - before) & 0xFFFF).toBe(300);
    } finally {
      m.destroy();
    }
  });

  it('runs a program in WIDTH 32, then shows 40 and 80 columns in the GIME\'s text modes', () => {
    const m = boot();
    try {
      typeAndRun(m, '10 FOR I=1 TO 3:PRINT I*I:NEXT\nRUN\n');
      expect(m.ocrScreenForMcp()).toContain('RUN\n 1\n 4\n 9\nOK');
      typeAndRun(m, 'WIDTH 40\nPRINT "FORTY"\n');
      expect(m.gime.cocoMode).toBe(false);
      // VRES: 192 lines, 40 columns (HRES 001), attributes on.
      expect(m.gime.vres).toBe(0x05);
      // VMODE: text, 8 lines a row.
      expect(m.gime.vmode & 0x87).toBe(0x03);
      expect(m.ocrScreenForMcp()).toContain('\nFORTY\nOK');
      typeAndRun(m, 'WIDTH 80\nLIST\n');
      expect((m.gime.vres >> 2) & 7).toBe(5);
      expect(m.ocrScreenForMcp()).toContain('\n10 FOR I=1 TO 3:PRINT I*I:NEXT\nOK');
    } finally {
      m.destroy();
    }
  });

  it('draws HSCREEN 2 (320x192, 16 colours) with the palette', () => {
    const m = boot();
    try {
      typeAndRun(m, '10 HSCREEN 2:HCLS 4\n20 GOTO 20\nRUN\n', 120);
      expect(m.gime.vmode & 0x80).toBe(0x80);
      // HRES 111 (160 bytes) and CRES 10 (16 colours) across a 640 body.
      expect((m.gime.vres >> 2) & 7).toBe(7);
      expect(m.gime.vres & 3).toBe(2);
      // HCLS 4 fills with palette 4: $3F, white on a television.
      const px = new Uint32Array(m.pixels.buffer);
      const mid = px[120 * m.frameWidth + 384];
      expect(mid).toBe(px[60 * m.frameWidth + 200]);
      expect(mid & 0xFF).toBeGreaterThan(0xD0);
    } finally {
      m.destroy();
    }
  });

  it('starts again from the ROM when reset in all-RAM mode (the reset puts the map back to ROM)', () => {
    const m = boot();
    try {
      expect(m.sam.ty).toBe(true);
      m.reset();
      for (let i = 0; i < 120; i++) m.tick();
      // Super Extended BASIC's warm start keeps the screen and prints OK.
      expect(m.ocrScreenForMcp()).toMatch(/OK$/);
      expect(m.gime.palette[4]).toBe(0x3F);
      expect(m.sam.ty).toBe(true);
    } finally {
      m.destroy();
    }
  });

  it('survives a snapshot round trip with the GIME\'s state', async () => {
    const m = boot();
    try {
      typeAndRun(m, 'WIDTH 40\nPRINT "SAVED"\n');
      const before = m.ocrScreenForMcp();
      const file = await saveNativeState(COCO_STATE, m);
      const m2 = boot();
      try {
        const decoded = await decodeNativeState(COCO_STATE, file);
        expect(decoded.info.model).toBe('coco3');
        expect(decoded.info.romCrcs).toEqual(m.stateRomCrcs());
        m2.loadState(decoded.body);
        for (let i = 0; i < 3; i++) m2.tick();
        expect(m2.gime.vres).toBe(m.gime.vres);
        expect([...m2.gime.mmu]).toEqual([...m.gime.mmu]);
        expect(m2.ocrScreenForMcp()).toBe(before);
      } finally {
        m2.destroy();
      }
    } finally {
      m.destroy();
    }
  });
});

/** A screen that records the viewport it is cropped to. */
function viewportSpy(): { display: IScreenRenderer; last: () => number[] } {
  let last: number[] = [];
  const display = new Proxy({}, {
    get: (_t, key) => key === 'setViewport'
      ? (x: number, y: number, w: number, h: number) => { last = [x, y, w, h]; }
      : () => {},
  }) as IScreenRenderer;
  return { display, last: () => last };
}

describe.skipIf(!haveRom)('coco3 picture place, border crop and TEXT overlay (real ROM)', () => {
  function bootWith(display: IScreenRenderer): Coco3Machine {
    const m = new Coco3Machine(display);
    m.loadROM(new Uint8Array(readFileSync(ROM)));
    m.reset();
    for (let i = 0; i < 120; i++) m.tick();
    return m;
  }

  it('reports the CoCo 1/2 picture 128 pixels in, 512 wide, below a 25-line border, and crops to it', () => {
    const spy = viewportSpy();
    const m = bootWith(spy.display);
    try {
      const s = m.descriptor.screen;
      expect([s.borderLeft, s.activeWidth, s.borderTop, s.activeHeight]).toEqual([128, 512, 25, 192]);
      m.setBorderSize(0);
      expect(spy.last()).toEqual([128, 25, 512, 192]);
      m.setBorderSize(2);
      expect(spy.last()).toEqual([0, 0, 768, 244]);
      // Small: half of each border (64 of 128 across, 13 of 25 above, 14 of
      // the 27 below), rounded as the overlay rounds its own offset.
      m.setBorderSize(1);
      expect(spy.last()).toEqual([64, 13, 640, 217]);
    } finally {
      m.destroy();
    }
  });

  it('moves the picture to 64 pixels in and 640 wide in WIDTH 80, and the crop with it', () => {
    const spy = viewportSpy();
    const m = bootWith(spy.display);
    try {
      m.setBorderSize(0);
      typeAndRun(m, 'WIDTH 80\n');
      const s = m.descriptor.screen;
      expect([s.borderLeft, s.activeWidth, s.borderTop, s.activeHeight]).toEqual([64, 640, 25, 192]);
      expect(spy.last()).toEqual([64, 25, 640, 192]);
      typeAndRun(m, 'WIDTH 32\n');
      expect(spy.last()).toEqual([128, 25, 512, 192]);
    } finally {
      m.destroy();
    }
  });

  it('gives the overlay an 80 x 24 grid of 8 x 8 cells in WIDTH 80 and blanks the text it covers', () => {
    const m = bootWith(viewportSpy().display);
    try {
      typeAndRun(m, 'WIDTH 80\n');
      const result = m.ocrScreenStyled();
      expect(result.grid).toBe('80x24');
      expect([result.cellWidth, result.cellHeight]).toEqual([8, 8]);
      expect(m.textField).toEqual({ x: 64, y: 25, width: 640, height: 192 });
      // WIDTH 80 clears the screen and leaves OK on the top row.
      expect(result.text.split('\n')[0].trimEnd()).toBe('OK');
      expect(result.mask[0]).toBe(true);
      // The O's cell (row 0, column 0) is all paper once blanked.
      m.blankTextCells(result);
      const px = new Uint32Array(m.pixels.buffer);
      const cell = new Set<number>();
      for (let y = 25; y < 33; y++) for (let x = 64; x < 72; x++) cell.add(px[y * 768 + x]);
      expect(cell.size).toBe(1);
    } finally {
      m.destroy();
    }
  });
});

describe.skipIf(!haveRom)('coco3 CoCo 1/2 text mode from the GIME font (real ROM)', () => {
  /** Cell 0's 12 rows as on/off bits, "on" being the colour of row 0. */
  function cell0(m: Coco3Machine): number[] {
    const px = new Uint32Array(m.pixels.buffer);
    const top = 25, left = 128;
    const on = px[top * 768 + left];
    const rows: number[] = [];
    for (let r = 0; r < 12; r++) {
      let bits = 0;
      // Each 6847 pixel is two frame pixels wide.
      for (let b = 0; b < 8; b++) if (px[(top + r) * 768 + left + b * 2] === on) bits |= 0x80 >> b;
      rows.push(bits);
    }
    return rows;
  }

  it('draws code $45 as the GIME font\'s E, inverted (dark on green), with no stripes', () => {
    const m = boot();
    try {
      m.memory.writeByte(0x0400, 0x45);
      m.tick();
      const rows = cell0(m);
      for (let r = 0; r < 8; r++) expect(rows[r + 1]).toBe(~GIME_FONT[0x45 * 8 + r] & 0xFF);
      expect([rows[0], rows[9], rows[10], rows[11]]).toEqual([0xFF, 0xFF, 0xFF, 0xFF]);
    } finally {
      m.destroy();
    }
  });

  it('draws code $05 as a light upper-case E with $FF22 bit 4 clear, and the lower-case e with it set', () => {
    const m = boot();
    try {
      m.memory.writeByte(0x0400, 0x05);
      m.tick();
      let rows = cell0(m);
      // Not inverted: row 0 is the paper, so the ink reads as off.
      for (let r = 0; r < 8; r++) expect(rows[r + 1]).toBe(~GIME_FONT[0x45 * 8 + r] & 0xFF);
      const px = new Uint32Array(m.pixels.buffer);
      const paperRow0 = px[25 * 768 + 128];
      m.vdg.gm0 = true;
      m.tick();
      rows = cell0(m);
      // Row 0 now shows the other colour: the cell is inverted.
      expect(px[25 * 768 + 128]).not.toBe(paperRow0);
      // Lower case is drawn as $40-$5F are: inverted, row 0 in the ink.
      for (let r = 0; r < 8; r++) expect(rows[r + 1]).toBe(~GIME_FONT[0x65 * 8 + r] & 0xFF);
    } finally {
      m.destroy();
    }
  });

  it('reads the CoCo 1/2 screen for OCR where the GIME does: $FF9D = 0 folds into the top 128K', () => {
    const m = boot();
    try {
      m.memory.writeByte(0xFF9D, 0x00);
      m.memory.writeByte(0xFF9E, 0x00);
      // Clear the screen at physical $60400 (CPU $0400 with the SAM's
      // offset at $0400), then write HI there.
      m.memory.ram.fill(0x60, 0x60400, 0x60600);
      m.memory.ram[0x60400] = 0x48; m.memory.ram[0x60401] = 0x49;
      expect(m.ocrScreenForMcp()).toBe('HI');
    } finally {
      m.destroy();
    }
  });
});

describe.skipIf(!haveRom)('coco TEXT overlay driver (real ROM)', () => {
  it('reads a CoCo 1/2 mode screen once per frame: a second read of the same frame keeps the ink', () => {
    const m = boot();
    try {
      const driver = new CocoFrameProbe(m).transcribe;
      driver.activate();
      const first = driver.run().html;
      // The ink of the banner's text, read off the picture before blanking.
      expect(first).toMatch(/color:#[0-9a-f]{6}">EXTENDED/);
      // The bridge may run again before the machine draws a new frame.
      expect(driver.run().html).toBe(first);
      m.tick();
      expect(driver.run().html).toBe(first);
    } finally {
      m.destroy();
    }
  });
});

describe('coco3 keyboard', () => {
  it('puts ALT, CTRL, F1 and F2 on row 6, columns 3-6 (PA6 with PB3-PB6 strobed)', () => {
    const m = machine();
    try {
      const ev = (code: string) => ({ code, key: code, shift: false, ctrl: false, alt: false });
      const cases: [string, number][] = [['AltLeft', 3], ['ControlLeft', 4], ['F1', 5], ['F2', 6]];
      for (const [code, col] of cases) {
        m.keyboard.handleEvent(ev(code), true);
        expect(m.keyboard.rowsFor(~(1 << col) & 0xFF) & 0x40).toBe(0);
        expect(m.keyboard.rowsFor(0xFF) & 0x40).toBe(0x40);
        m.keyboard.handleEvent(ev(code), false);
        expect(m.keyboard.rowsFor(~(1 << col) & 0xFF) & 0x40).toBe(0x40);
      }
    } finally {
      m.destroy();
    }
  });
});

describe('chip_state', () => {
  const dump = (m: Coco3Machine, name: string): string => {
    const c = m.chips().find((s) => s.name === name);
    if (!c) throw new Error(`no ${name} section`);
    return c.dump();
  };

  it('offers the GIME, its MMU and palette, and the CoCo 2 chips, with no disk controller', () => {
    expect(machine().chips().map((c) => c.name)).toEqual(['gime', 'mmu', 'palette', 'sam', 'vdg', 'pia0', 'pia1', 'analog', 'cassette']);
  });

  it('names task 1 slots by the CPU address they map, not the register index', () => {
    // $FFA8 is task 1's slot for CPU $0000-$1FFF (Lomont, MMU registers).
    const m = machine();
    w(m, 0xFF90, 0x40); // MMU on
    w(m, 0xFF91, 0x01); // task 1
    w(m, 0xFFA8, 0x12);
    const text = dump(m, 'mmu');
    expect(text).toContain('task 1 mapped');
    expect(text).toContain('task 1 $FFA8-$FFAF: $0000 $12  $2000');
  });

  it('reports pending GIME interrupts without acknowledging them', () => {
    // A read of $FF92 clears the pending IRQs; the dump must not do that.
    const m = machine();
    m.gime.irqEnable = GIME_VBORD;
    m.gime.irqPending = GIME_VBORD;
    expect(dump(m, 'gime')).toContain('pending vertical border (VBORD)');
    expect(m.gime.irqPending).toBe(GIME_VBORD);
  });

  it('decodes the SAM bits the CPU sets through $FFC0-$FFDF', () => {
    // MC6883 data sheet: $FFC0 + 2n clears bit n, + 1 sets it; V2 is bit 2,
    // F1 bit 4 (display offset $0400), TY bit 15.
    const m = machine();
    w(m, 0xFFC5, 0);
    w(m, 0xFFC9, 0);
    w(m, 0xFFDF, 0);
    const text = dump(m, 'sam');
    expect(text).toContain('V2-V0 4:');
    expect(text).toContain('display offset $0400');
    expect(text).toContain('TY 1: all RAM');
  });

  it('adds the FD-500 only while it is in the cartridge port', () => {
    const m = new CocoMachine('coco2', null);
    expect(m.chips().some((c) => c.name === 'fdc')).toBe(false);
    m.fd500.romLoaded = true;
    m.setFdcFitted(true);
    const fdc = m.chips().find((c) => c.name === 'fdc');
    expect(fdc?.dump()).toContain('DSKREG $FF40 $00');
  });
});
