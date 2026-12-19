/**
 * TRS-80 Color Computer 2: registration, the SAM-decoded memory map, the
 * keyboard matrix between PIA 0's ports, the PIA 1 port B -> VDG mode pins,
 * the 64K RAM sense, the text-screen codes, and — when the CoCo ROMs are in
 * the MCP cache (`mcp/.cache/coco/`) — a real boot to OK, a typed PRINT, the
 * 60 Hz FS interrupt and Extended BASIC's PMODE 4 graphics page.
 *
 * Hardware expectations come from the plan's sources (the CoCo Technical
 * Reference Manual, the MC6883/MC6847/MC6821 datasheets) and, for the
 * keyboard and the RAM sense, from Color BASIC 1.2's own code: its scan
 * routine ($A1C1) makes key code = row * 8 + column, and its reset code
 * ($A060) reads PIA 1 PB2 with PIA 0 PB at $F8 and then at $00.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import { cocoCharFor as cocoCodeToAscii } from '@/ocr/coco.ts';
import { cocoEntry } from '@/machines/coco/descriptor.ts';
import { CocoKeyboard } from '@/machines/coco/keyboard.ts';
import { cocoMuxLevel } from '@/machines/coco/analog.ts';
import { cocoSave } from '@/machines/coco/services/tape.ts';
import {
  cocoNameBlock, encodeCocoBytes, parseCocoCas, splitCocoCas,
} from '@/media/tape/coco-cas.ts';
import { TAPE_REF_HZ } from '@/media/tape/tap.ts';
import { decodeNativeState, saveNativeState } from '@/machines/shared/native-state.ts';
import { COCO_STATE } from '@/machines/coco/snapshots/coco-state.ts';
import {
  COCO_FRAME_HZ, COCO_SCREEN_HEIGHT, COCO_SCREEN_WIDTH, COCO_TSTATES_PER_FRAME,
} from '@/machines/coco/constants.ts';
import { registry } from '@/machines/registry.ts';
import type { HostKeyEvent, SettingsView } from '@/machines/machine.ts';

const CACHE = join(process.cwd(), 'mcp', '.cache', 'coco');
const romPath = (f: string): string => join(CACHE, f);
const romsAvailable = (basic: string): boolean =>
  existsSync(romPath('extbas11.rom')) && existsSync(romPath(basic));

function systemRom(basic: string): Uint8Array {
  const data = new Uint8Array(0x4000);
  data.set(readFileSync(romPath('extbas11.rom')), 0);
  data.set(readFileSync(romPath(basic)), 0x2000);
  return data;
}

function boot(model: 'coco2' | 'coco2b' = 'coco2'): CocoMachine {
  const m = new CocoMachine(model, null);
  m.loadROM(systemRom(model === 'coco2b' ? 'bas13.rom' : 'bas12.rom'));
  m.reset();
  for (let i = 0; i < 120; i++) m.tick();
  return m;
}

/** Run frames until the typed text has all gone in, plus `settle` more. */
function typeAndRun(m: CocoMachine, text: string, settle = 60): void {
  m.typeText(text);
  for (let i = 0; i < 4000 && m.pasteRemaining > 0; i++) m.tick();
  for (let i = 0; i < settle; i++) m.tick();
}

const keyEvent = (code: string, k: string, extra: Partial<HostKeyEvent> = {}): HostKeyEvent =>
  ({ code, key: k, shift: false, ctrl: false, alt: false, ...extra });

describe('coco registration', () => {
  it('is registered as a 6809 machine with a tape deck, no port space, and no drives until the disk controller is in', () => {
    expect(registry).toContain(cocoEntry);
    const m = new CocoMachine('coco2', null);
    try {
      expect(m.kind).toBe('coco');
      expect(m.descriptor.cpuFamily).toBe('m6809');
      expect(m.services.debug.ports).toBeNull();
      expect(m.services.tape).not.toBeNull();
      expect(m.services.disks.drives).toHaveLength(0);
    } finally {
      m.destroy();
    }
  });

  it('describes the 256x192 VDG field in a 320x240 bordered buffer', () => {
    const d = cocoEntry.descriptor('coco2');
    expect(d.screen.width).toBe(COCO_SCREEN_WIDTH);
    expect(d.screen.height).toBe(COCO_SCREEN_HEIGHT);
    expect(d.screen.width).toBe(320);
    expect(d.screen.height).toBe(240);
    expect(d.screen.activeWidth).toBe(256);
    expect(d.screen.activeHeight).toBe(192);
  });

  it('runs a 262-line field of 57 slow cycles: 14,934 cycles at about 59.92 Hz', () => {
    expect(COCO_TSTATES_PER_FRAME).toBe(14934);
    // 14.31818 MHz / 16 / (57 * 262)
    expect(COCO_FRAME_HZ).toBeCloseTo(59.92, 2);
  });

  it('detects a 16K Extended + Color BASIC image and refuses other sizes', () => {
    const image = new Uint8Array(0x4000);
    image[0] = 0x45; image[1] = 0x58;          // "EX"
    image[0x3FFE] = 0xA0; image[0x3FFF] = 0x27; // reset vector $A027
    expect(cocoEntry.detectModelForRom(image, 'zx48k')).toBe('coco2');
    expect(cocoEntry.detectModelForRom(image, 'coco2b')).toBe('coco2b');
    expect(cocoEntry.detectModelForRom(new Uint8Array(0x4000), 'zx48k')).toBeNull();
    expect(cocoEntry.detectModelForRom(new Uint8Array(0x8000), 'zx48k')).toBeNull();
  });
});

describe('coco memory map', () => {
  it('reads the 6809 vectors at $FFE0-$FFFF from the top of Color BASIC', () => {
    const m = new CocoMachine('coco2', null);
    const rom = new Uint8Array(0x4000);
    rom[0x3FFE] = 0xA0; rom[0x3FFF] = 0x27;
    rom[0x3FE0] = 0x5A;
    m.loadROM(rom);
    expect(m.memory.readByte(0xFFFE)).toBe(0xA0);
    expect(m.memory.readByte(0xFFFF)).toBe(0x27);
    expect(m.memory.readByte(0xFFE0)).toBe(0x5A);
    expect(m.memory.readByte(0xBFFE)).toBe(0xA0);
    m.destroy();
  });

  it('map type 0: ROM at $8000, and a write there reaches no RAM', () => {
    const m = new CocoMachine('coco2', null);
    const rom = new Uint8Array(0x4000).fill(0x11);
    m.loadROM(rom);
    m.memory.writeByte(0x8000, 0x99);
    expect(m.memory.readByte(0x8000)).toBe(0x11);
    m.memory.writeByte(0xFFDF, 0);              // TY = 1
    expect(m.memory.readByte(0x8000)).toBe(0x00);
    m.destroy();
  });

  it('map type 1: $8000-$FEFF is RAM, and the $FFxx page stays I/O and vectors', () => {
    const m = new CocoMachine('coco2', null);
    const rom = new Uint8Array(0x4000);
    rom[0x3FFE] = 0xA0;
    m.loadROM(rom);
    m.memory.writeByte(0xFFDF, 0);
    m.memory.writeByte(0xC000, 0x42);
    m.memory.writeByte(0xFEFF, 0x43);
    expect(m.memory.readByte(0xC000)).toBe(0x42);
    expect(m.memory.readByte(0xFEFF)).toBe(0x43);
    expect(m.memory.readByte(0xFFFE)).toBe(0xA0);
    m.memory.writeByte(0xFFDE, 0);              // TY = 0 again
    expect(m.memory.readByte(0xC000)).toBe(0xFF);  // empty cartridge socket
    m.destroy();
  });

  it('mirrors each PIA\'s four registers through its 32-byte block', () => {
    const m = new CocoMachine('coco2', null);
    m.memory.writeByte(0xFF1F, 0x00);           // PIA 0 CRB (mirror of $FF03): DDR
    m.memory.writeByte(0xFF06, 0xAB);           // PIA 0 DDRB (mirror of $FF02)
    expect(m.pia0.ddrb).toBe(0xAB);
    m.memory.writeByte(0xFF3D, 0x34);           // PIA 1 CRA (mirror of $FF21)
    expect(m.pia1.cra).toBe(0x34);
    m.destroy();
  });
});

describe('coco keyboard matrix', () => {
  it('a strobed column pulls the pressed key\'s row low: A is PB1 / PA0', () => {
    const kb = new CocoKeyboard();
    kb.pressChar('A');
    expect(kb.rowsFor(0xFD)).toBe(0xFE);        // PB1 low -> PA0 low
    expect(kb.rowsFor(0xFE)).toBe(0xFF);        // PB0 strobed: nothing
  });

  it('places the ROM\'s codes: digits on PA4/PA5, ENTER on PA6 PB0, SHIFT on PA6 PB7', () => {
    const kb = new CocoKeyboard();
    kb.pressChar('7');                           // code $27: row 4, column 7
    expect(kb.rowsFor(0x7F)).toBe(0xFF & ~0x10);
    kb.releaseAll();
    kb.pressChar('/');                           // code $2F: row 5, column 7
    expect(kb.rowsFor(0x7F)).toBe(0xFF & ~0x20);
    kb.releaseAll();
    kb.handleEvent(keyEvent('Enter', 'Enter'), true);
    expect(kb.rowsFor(0xFE)).toBe(0xFF & ~0x40);
    kb.releaseAll();
    kb.pressChar('!');                           // SHIFT + 1
    expect(kb.rowsFor(0xFD)).toBe(0xFF & ~0x10); // 1: row 4, column 1
    expect(kb.rowsFor(0x7F)).toBe(0xFF & ~0x40); // SHIFT: row 6, column 7
  });

  it('types a host symbol with the CoCo SHIFT state, not the host one', () => {
    const kb = new CocoKeyboard();
    // ':' is unshifted on the CoCo but Shift+; on a US PC keyboard.
    kb.handleEvent(keyEvent('Semicolon', ':', { shift: true }), true);
    expect(kb.rowsFor(0xFB)).toBe(0xFF & ~0x20); // ':' row 5, column 2
    expect(kb.rowsFor(0x7F)).toBe(0xFF);          // SHIFT released
  });

  it('conducts both ways: a driven row pulls the pressed key\'s column low', () => {
    const kb = new CocoKeyboard();
    kb.pressChar('D');                           // row 0, column 4
    expect(kb.columnsFor(0xFE)).toBe(0xFF & ~0x10);
    expect(kb.columnsFor(0xFD)).toBe(0xFF);
  });

  it('reads the matrix through PIA 0: strobe PB, read PA', () => {
    const m = new CocoMachine('coco2', null);
    const { memory } = m;
    memory.writeByte(0xFF02, 0xFF);             // DDRB: all outputs
    memory.writeByte(0xFF03, 0x04);             // select ORB
    memory.writeByte(0xFF01, 0x04);             // select ORA (DDRA = inputs)
    m.keyboard.pressChar('H');                  // row 1, column 0
    memory.writeByte(0xFF02, 0xFE);
    expect(memory.readByte(0xFF00) & 0x7F).toBe(0x7F & ~0x02);
    memory.writeByte(0xFF02, 0xFD);
    expect(memory.readByte(0xFF00) & 0x7F).toBe(0x7F);
    m.destroy();
  });
});

describe('coco PIA 1 to the VDG', () => {
  it('maps PB3 CSS, PB4 GM0, PB5 GM1, PB6 GM2 and PB7 A/G', () => {
    const m = new CocoMachine('coco2', null);
    const { memory, vdg } = m;
    memory.writeByte(0xFF22, 0xF8);             // DDRB: PB3-PB7 outputs
    memory.writeByte(0xFF23, 0x04);
    memory.writeByte(0xFF22, 0xF8);             // PMODE 4 with CSS: A/G, GM2-0, CSS
    expect([vdg.ag, vdg.gm, vdg.css]).toEqual([true, 7, true]);
    memory.writeByte(0xFF22, 0x08);             // text, CSS (orange)
    expect([vdg.ag, vdg.gm, vdg.css]).toEqual([false, 0, true]);
    memory.writeByte(0xFF22, 0xA0);             // A/G + GM1: CG2
    expect([vdg.ag, vdg.gm, vdg.css]).toEqual([true, 2, false]);
    m.destroy();
  });

  it('wires display byte D7 to A/S, D6 to INV and GM0 to INT/EXT', () => {
    const m = new CocoMachine('coco2', null);
    const pins = m.vdg.dataPins!;
    expect(pins(0x80)).toBe(0x01);              // AS
    expect(pins(0x40)).toBe(0x04);              // INV
    m.vdg.gm0 = true;
    expect(pins(0x00)).toBe(0x02);              // INTEXT
    m.destroy();
  });

  it('senses 64K RAM: PIA 1 PB2 follows PIA 0 PB6', () => {
    const m = new CocoMachine('coco2', null);
    const { memory } = m;
    memory.writeByte(0xFF02, 0xFF);
    memory.writeByte(0xFF03, 0x04);
    memory.writeByte(0xFF23, 0x04);             // PIA 1 ORB, DDRB all inputs
    memory.writeByte(0xFF02, 0xF8);             // Color BASIC's first probe
    expect(memory.readByte(0xFF22) & 0x04).toBe(0x04);
    memory.writeByte(0xFF02, 0x00);             // and its second
    expect(memory.readByte(0xFF22) & 0x04).toBe(0x00);
    m.destroy();
  });
});

describe('coco text-screen codes', () => {
  it('reads INV-set codes as upper case and INV-clear letters as lower case', () => {
    expect(cocoCodeToAscii(0x41)).toBe('A');
    expect(cocoCodeToAscii(0x40)).toBe('@');
    expect(cocoCodeToAscii(0x60)).toBe(' ');
    expect(cocoCodeToAscii(0x70)).toBe('0');
    expect(cocoCodeToAscii(0x01)).toBe('a');
    expect(cocoCodeToAscii(0x1A)).toBe('z');
    expect(cocoCodeToAscii(0x30)).toBe('0');
  });

  it('reads a semigraphic block as a space', () => {
    expect(cocoCodeToAscii(0x80)).toBe(' ');
    expect(cocoCodeToAscii(0xCF)).toBe(' ');
  });
});

describe.skipIf(!romsAvailable('bas12.rom'))('coco2 boot (needs mcp/.cache/coco ROMs)', () => {
  it('boots to the Extended Color BASIC banner and OK', () => {
    const m = boot();
    try {
      expect(m.ocrScreenForMcp()).toBe(
        'EXTENDED COLOR BASIC 1.1\nCOPYRIGHT (C) 1982 BY TANDY\nUNDER LICENSE FROM MICROSOFT\n\nOK',
      );
      // Color BASIC put the text screen at $0400 and sized the SAM for 64K.
      expect(m.sam.displayBase).toBe(0x0400);
      expect(m.sam.m).toBe(2);
    } finally {
      m.destroy();
    }
  });

  it('types PRINT 2+2 and prints 4', () => {
    const m = boot();
    try {
      typeAndRun(m, 'PRINT 2+2\n');
      expect(m.ocrScreenForMcp().split('\n').slice(-3)).toEqual(['PRINT 2+2', ' 4', 'OK']);
    } finally {
      m.destroy();
    }
  });

  it('takes one IRQ per field from FS on PIA 0 CB1', () => {
    const m = boot();
    try {
      let irqs = 0;
      const log = m.cpu.onInterrupt;
      m.cpu.onInterrupt = (vector) => { if (vector === 0xFFF8) irqs++; log?.(vector); };
      for (let i = 0; i < 60; i++) m.tick();
      expect(irqs).toBe(60);
      // BASIC enabled CB1 (FS) and left CA1 (HS) masked.
      expect(m.pia0.crb & 0x01).toBe(0x01);
      expect(m.pia0.cra & 0x01).toBe(0x00);
    } finally {
      m.destroy();
    }
  });

  /** CPU cycles over `frames` fields, after a field to settle the new rate. */
  const cyclesOver = (m: CocoMachine, frames: number): number => {
    m.tick();
    const c0 = m.cpu.tStates;
    for (let i = 0; i < frames; i++) m.tick();
    return m.cpu.tStates - c0;
  };

  it('runs 14,934 CPU cycles a field at the slow rate and twice that at the fast rate', () => {
    const m = boot();
    try {
      // An instruction that crosses a field's end belongs to the next, so the
      // count over 60 fields is exact to within one instruction (< 25 cycles).
      expect(Math.abs(cyclesOver(m, 60) - 60 * 14934)).toBeLessThan(25);
      m.memory.writeByte(0xFFD9, 0);                // SAM R1 set: the fast rate
      expect(m.sam.r).toBe(2);
      expect(Math.abs(cyclesOver(m, 60) - 60 * 29868)).toBeLessThan(25);
    } finally {
      m.destroy();
    }
  });

  it('address-dependent rate: a loop in RAM runs its RAM cycles slow and its $FFFF dead cycle fast', () => {
    const m = boot();
    try {
      // $3000: ORCC #$50 (mask IRQ and FIRQ); BRA * — 3 cycles a pass: the
      // opcode and offset fetches from RAM, then a dead cycle at $FFFF.
      m.memory.ram.set([0x1A, 0x50, 0x20, 0xFE], 0x3000);
      m.cpu.pc = 0x3000;
      m.memory.writeByte(0xFFD7, 0);                // SAM R0 set: rate 1
      expect(m.sam.r).toBe(1);
      // A pass is 2 + 2 + 1 = 5 half-cycles: 29,868 / 5 passes of 3 cycles.
      const expected = 60 * (29868 / 5) * 3;        // 17,920.8 a field
      expect(Math.abs(cyclesOver(m, 60) - expected)).toBeLessThan(25);
    } finally {
      m.destroy();
    }
  });

  it('POKE 65495,0 from BASIC sets the address-dependent rate and TIMER keeps 60 Hz time', () => {
    const m = boot();
    try {
      typeAndRun(m, 'POKE 65495,0\n', 10);
      expect(m.sam.r).toBe(1);
      expect(cyclesOver(m, 60) / 60).toBeGreaterThan(14934 * 1.2);
      // The field still takes one FS interrupt: TIMER keeps 60 Hz time.
      const t0 = (m.memory.ram[0x112] << 8) | m.memory.ram[0x113];
      for (let i = 0; i < 60; i++) m.tick();
      const t1 = (m.memory.ram[0x112] << 8) | m.memory.ram[0x113];
      expect((t1 - t0) & 0xFFFF).toBe(60);
    } finally {
      m.destroy();
    }
  });

  it('artifact colours: a PMODE 4 pixel pair lit on one side is one solid hue, the other side its complement', () => {
    const m = boot();
    const view = (artifact: string): SettingsView => ({ get: <T,>(key: string, fallback: T): T => (key === 'coco-artifact' ? artifact as T : fallback) });
    try {
      typeAndRun(m, '10 PMODE 4,1:SCREEN 1,1\n20 GOTO 20\nRUN\n', 30);
      const page = m.sam.displayBase;
      // First row: 10101010, 01010101, 11111111, 00000000.
      m.memory.ram.set([0xAA, 0x55, 0xFF, 0x00], page);
      const px = (x: number): number => m.video.pixels32[24 * 320 + 32 + x];
      const shot = (artifact: string): number[] => {
        m.applySettings(view(artifact));
        m.tick();
        return Array.from({ length: 32 }, (_, x) => px(x));
      };
      const red = shot('red-blue');
      const buff = red[16];
      const black = red[24];
      expect(new Set(red.slice(16, 24))).toEqual(new Set([buff]));
      expect(new Set(red.slice(24, 32))).toEqual(new Set([black]));
      expect(new Set(red.slice(0, 8)).size).toBe(1);     // 10101010: one hue
      expect(new Set(red.slice(8, 16)).size).toBe(1);    // 01010101: one hue
      const [leftHue, rightHue] = [red[0], red[8]];
      expect([leftHue, rightHue]).not.toContain(buff);
      expect([leftHue, rightHue]).not.toContain(black);
      expect(leftHue).not.toBe(rightHue);

      const blue = shot('blue-red');
      expect([blue[0], blue[8]]).toEqual([rightHue, leftHue]);

      const off = shot('off');
      expect(off.slice(0, 8)).toEqual([buff, black, buff, black, buff, black, buff, black]);
    } finally {
      m.destroy();
    }
  });

  it('PMODE 4,1 : SCREEN 1,1 shows BASIC\'s graphics page through the SAM in V=6', () => {
    const m = boot();
    try {
      typeAndRun(m, '10 PMODE 4,1:SCREEN 1,1\n20 GOTO 20\nRUN\n', 30);
      const ram = m.memory.ram;
      const page = (ram[0xBA] << 8) | ram[0xBB];   // BASIC's start of the shown page
      expect(m.sam.v).toBe(6);
      expect(m.sam.displayBase).toBe(page);
      expect([m.vdg.ag, m.vdg.gm, m.vdg.css]).toEqual([true, 7, true]);
    } finally {
      m.destroy();
    }
  });
});

describe('coco analogue multiplexer', () => {
  it('routes the DAC on channel 0 only while SNDEN is high', () => {
    expect(cocoMuxLevel(0, true, 0, 0, 0)).toBe(-1);
    expect(cocoMuxLevel(0, true, 63, 0, 0)).toBe(1);
    expect(cocoMuxLevel(0, false, 63, 0, 0)).toBe(0);
  });

  it('routes the cassette on 1, the cartridge on 2 and nothing on 3', () => {
    expect(cocoMuxLevel(1, true, 63, 1, 0)).toBeGreaterThan(0);
    expect(cocoMuxLevel(1, true, 63, 0, 0)).toBeLessThan(0);
    expect(cocoMuxLevel(2, true, 63, 1, -0.25)).toBe(-0.25);
    expect(cocoMuxLevel(3, true, 63, 1, 1)).toBe(0);
  });

  it('pulls PA0 low for the right fire button and PA1 for the left, whatever the columns', () => {
    const m = new CocoMachine('coco2', null);
    try {
      m.memory.writeByte(0xFF01, 0x04);              // PIA 0 CRA: port A data
      m.memory.writeByte(0xFF03, 0x00);              // CRB: DDRB
      m.memory.writeByte(0xFF02, 0xFF);              // all of port B out
      m.memory.writeByte(0xFF03, 0x04);
      m.memory.writeByte(0xFF02, 0xFF);              // no column strobed
      expect(m.memory.readByte(0xFF00) & 0x03).toBe(0x03);
      m.joystickPress('fire', true, 0);
      expect(m.memory.readByte(0xFF00) & 0x03).toBe(0x02);
      m.joystickPress('fire', false, 0);
      m.joystickPress('fire', true, 1);
      expect(m.memory.readByte(0xFF00) & 0x03).toBe(0x01);
    } finally {
      m.destroy();
    }
  });
});

describe.skipIf(!romsAvailable('bas12.rom'))('coco2 sound and joysticks (needs mcp/.cache/coco ROMs)', () => {
  /** PRINT the four JOYSTK values and return them. JOYSTK(0) reads all four
   *  axes; 1-3 return what that read found. */
  const readSticks = (m: CocoMachine): number[] => {
    typeAndRun(m, 'PRINT JOYSTK(0);JOYSTK(1);JOYSTK(2);JOYSTK(3)\n', 20);
    const lines = m.ocrScreenForMcp().split('\n');
    return lines[lines.length - 2].trim().split(/\s+/).map(Number);
  };

  it('JOYSTK reads 0 at full left/up, 63 at full right/down and the middle when centred', () => {
    const m = boot();
    try {
      m.joystickAnalog('x', -1, 0);                  // right stick full left, up
      m.joystickAnalog('y', -1, 0);
      m.joystickAnalog('x', 1, 1);                   // left stick full right, down
      m.joystickAnalog('y', 1, 1);
      expect(readSticks(m)).toEqual([0, 0, 63, 63]);
      m.releaseJoysticks();
      const centre = readSticks(m);
      for (const v of centre) expect(v === 31 || v === 32).toBe(true);
    } finally {
      m.destroy();
    }
  });

  it('SOUND plays the DAC through channel 0 with SNDEN for 4 fields per duration unit', () => {
    const m = boot();
    try {
      const codes = new Set<number>();
      const write = m.memory.pia1Write;
      m.memory.pia1Write = (reg, value) => {
        write?.(reg, value);
        if ((reg & 3) === 0 && m.pia1.cb2 && m.muxSelect === 0) codes.add(m.dacCode);
      };
      m.typeText('SOUND 200,15\n');
      let on = 0, fields = 0;
      for (; fields < 400; fields++) {
        m.tick();
        if (m.pia1.cb2) on++;
        else if (on > 0) break;
      }
      // Duration 15 is 60 FS interrupts; the field that starts it and the one
      // that ends it may each be counted.
      expect(on).toBeGreaterThanOrEqual(59);
      expect(on).toBeLessThanOrEqual(61);
      // The ROM steps the DAC mid, high, mid, low: codes 31, 63 and 0.
      expect([...codes].sort((a, b) => a - b)).toEqual([0, 31, 63]);
    } finally {
      m.destroy();
    }
  });
});

/** A block as the ROM's writer lays it out: $3C, type, length, data, the
 *  checksum of type + length + data, then a $55. */
function casBlock(type: number, data: number[]): number[] {
  const sum = data.reduce((a, b) => a + b, type + data.length) & 0xFF;
  return [0x3C, type, data.length, ...data, sum, 0x55];
}

describe('coco cassette codec', () => {
  it('encodes a 1 as one 2400 Hz cycle and a 0 as one 1200 Hz cycle, LSB first, high half first', () => {
    const halves = encodeCocoBytes(Uint8Array.of(0x01));
    expect(halves.length).toBe(16);
    const cycle = (bit: number): number => halves[bit * 2] + halves[bit * 2 + 1];
    expect(Math.abs(cycle(0) - TAPE_REF_HZ / 2400)).toBeLessThanOrEqual(1);   // bit 0 is the 1
    for (let bit = 1; bit < 8; bit++) expect(Math.abs(cycle(bit) - TAPE_REF_HZ / 1200)).toBeLessThanOrEqual(1);
    // The two halves of a cycle are equal to within the rounding.
    expect(Math.abs(halves[0] - halves[1])).toBeLessThanOrEqual(1);
  });

  it('does not drift: 1000 bytes of ones last 8000 cycles of 2400 Hz', () => {
    const halves = encodeCocoBytes(new Uint8Array(1000).fill(0xFF));
    const total = halves.reduce((a, b) => a + b, 0);
    expect(Math.abs(total - 8000 * TAPE_REF_HZ / 2400)).toBeLessThanOrEqual(1);
  });

  it('splits an image into blocks and reads the name block', () => {
    const name = [...'HELLO   '].map((c) => c.charCodeAt(0));
    const image = Uint8Array.from([
      ...new Array(128).fill(0x55), ...casBlock(0, [...name, 2, 0, 0, 0x30, 0x00, 0x0E, 0x00]),
      ...new Array(128).fill(0x55), ...casBlock(1, [1, 2, 3]),
      0x55, 0x55, ...casBlock(0xFF, []),
    ]);
    const blocks = splitCocoCas(image);
    expect(blocks.map((b) => b.type)).toEqual([0, 1, 0xFF]);
    expect(blocks.every((b) => b.checksumOk)).toBe(true);
    expect(cocoNameBlock(blocks[0])).toEqual({
      name: 'HELLO', fileType: 2, ascii: false, gaps: false, exec: 0x3000, load: 0x0E00,
    });
    image[128 + 3 + 4] ^= 1;                        // corrupt a name byte
    expect(splitCocoCas(image)[0].checksumOk).toBe(false);
  });

  it('plays a file as its name, CSAVE\'s pause, then its contents', () => {
    const name = [...'A       '].map((c) => c.charCodeAt(0));
    const image = Uint8Array.from([
      ...new Array(8).fill(0x55), ...casBlock(0, [...name, 0, 0, 0, 0, 0, 0, 0]),
      ...new Array(8).fill(0x55), ...casBlock(0xFF, []),
    ]);
    const labels = parseCocoCas(image).map((b) => (b as { label?: string }).label);
    expect(labels).toEqual(['Silence', 'BASIC "A"', 'Silence', '1 block']);
  });
});

describe.skipIf(!romsAvailable('bas12.rom'))('coco2 cassette (needs mcp/.cache/coco ROMs)', () => {
  /** Run until BASIC prints OK below the last command, or `max` fields. */
  const runUntilOk = (m: CocoMachine, max: number): number => {
    for (let i = 0; i < max; i++) {
      m.tick();
      if (m.pasteRemaining === 0 && m.ocrScreenForMcp().split('\n').pop() === 'OK') return i;
    }
    return -1;
  };

  it('CSAVE records a tape the decoder reads back, and CLOAD loads it into a clean machine', () => {
    const m = boot();
    let saved: { data: Uint8Array; filename: string } | null = null;
    try {
      typeAndRun(m, '10 PRINT "TAPE OK"\n20 A=7\n', 10);
      typeAndRun(m, 'CSAVE"HELLO"\n', 0);
      expect(runUntilOk(m, 1200)).toBeGreaterThanOrEqual(0);
      saved = cocoSave(m.cassette.recorded);
    } finally {
      m.destroy();
    }
    expect(saved).not.toBeNull();
    expect(saved!.filename).toBe('HELLO.cas');
    const blocks = splitCocoCas(saved!.data);
    expect(blocks.every((b) => b.checksumOk)).toBe(true);
    expect(blocks[0].type).toBe(0);
    expect(cocoNameBlock(blocks[0])?.name).toBe('HELLO');
    expect(cocoNameBlock(blocks[0])?.fileType).toBe(0);
    expect(blocks[blocks.length - 1].type).toBe(0xFF);

    const n = boot();
    try {
      n.services.tape.mountBlocks(parseCocoCas(saved!.data), 'HELLO.cas');
      typeAndRun(n, 'CLOAD\n', 0);
      expect(runUntilOk(n, 1500)).toBeGreaterThanOrEqual(0);
      expect(n.cassette.motor).toBe(false);
      typeAndRun(n, 'RUN\n', 30);
      expect(n.ocrScreenForMcp().split('\n').slice(-2)).toEqual(['TAPE OK', 'OK']);
    } finally {
      n.destroy();
    }
  });
});

describe('coco cartridge port', () => {
  it('maps a Program Pak at $C000, repeating an 8K ROM through the 16K window', () => {
    const m = new CocoMachine('coco2', null);
    try {
      expect(m.memory.readByte(0xC000)).toBe(0xFF);
      const rom = new Uint8Array(0x2000);
      rom[0] = 0x12; rom[0x1FFF] = 0x34;
      expect(m.insertCartridge(rom, 'test.ccc')).toBe(true);
      expect(m.memory.readByte(0xC000)).toBe(0x12);
      expect(m.memory.readByte(0xDFFF)).toBe(0x34);
      expect(m.memory.readByte(0xE000)).toBe(0x12);   // the mirror
      // $FF00 up is the I/O page and the vectors, never the cartridge.
      expect(m.memory.readByte(0xFFFE)).toBe(m.memory.basicRom[0x1FFE]);
      m.ejectCartridge();
      expect(m.memory.readByte(0xC000)).toBe(0xFF);
      expect(m.insertCartridge(new Uint8Array(0x4001), 'big.ccc')).toBe(false);
    } finally {
      m.destroy();
    }
  });
});

describe.skipIf(!romsAvailable('bas12.rom'))('coco2 cartridge autostart (needs mcp/.cache/coco ROMs)', () => {
  // $C000: LDA #$42 ; STA $0400 ; BRA * — puts a mark on the text screen.
  const pak = Uint8Array.from([0x86, 0x42, 0xB7, 0x04, 0x00, 0x20, 0xFE]);

  it('an autostart pak takes over from Color BASIC through CART and FIRQ', () => {
    const m = new CocoMachine('coco2', null);
    try {
      m.loadROM(systemRom('bas12.rom'));
      m.insertCartridge(pak, 'mark.ccc');
      // A cold start clears 64K, then the FIRQ handler waits out two
      // 65,536-pass delays ($A7D1) before it jumps to $C000: some 160 fields.
      for (let i = 0; i < 300; i++) m.tick();
      expect(m.memory.ram[0x0400]).toBe(0x42);
      expect(m.cpu.pc).toBe(0xC005);
    } finally {
      m.destroy();
    }
  });

  it('a pak that does not pulse CART leaves BASIC running', () => {
    const m = new CocoMachine('coco2', null);
    try {
      m.loadROM(systemRom('bas12.rom'));
      m.insertCartridge(pak, 'mark.ccc', false);
      for (let i = 0; i < 120; i++) m.tick();
      expect(m.ocrScreenForMcp().split('\n').pop()).toBe('OK');
    } finally {
      m.destroy();
    }
  });
});

describe.skipIf(!romsAvailable('bas12.rom'))('coco2 snapshots (needs mcp/.cache/coco ROMs)', () => {
  it('a restored .cocostate runs on exactly as the machine it was taken from', async () => {
    const a = boot();
    const b = new CocoMachine('coco2', null);
    try {
      // A program that keeps the screen, the FS IRQ, the SAM and the DAC busy.
      typeAndRun(a, '10 PMODE 4,1:SCREEN 1,1:POKE 65495,0\n20 PSET(RND(256)-1,RND(192)-1,5):SOUND 100,1:GOTO 20\nRUN\n', 7);
      a.joystickAnalog('x', 0.5, 0);
      const file = await saveNativeState(COCO_STATE, a);
      b.loadROM(systemRom('bas12.rom'));
      const decoded = await decodeNativeState(COCO_STATE, file);
      expect(decoded.info.model).toBe('coco2');
      expect(decoded.info.romCrcs).toEqual(a.stateRomCrcs());
      b.loadState(decoded.body);
      for (let i = 0; i < 30; i++) { a.tick(); b.tick(); }
      expect(b.cpu.pc).toBe(a.cpu.pc);
      expect(b.clock).toBe(a.clock);
      expect(b.sam.r).toBe(1);
      expect(Buffer.from(b.memory.ram).equals(Buffer.from(a.memory.ram))).toBe(true);
      expect(Buffer.from(b.video.pixels).equals(Buffer.from(a.video.pixels))).toBe(true);
    } finally {
      a.destroy();
      b.destroy();
    }
  });
});

describe.skipIf(!romsAvailable('bas13.rom'))('coco2b boot (needs mcp/.cache/coco ROMs)', () => {
  it('boots Color BASIC 1.3 under Extended Color BASIC to OK', () => {
    const m = boot('coco2b');
    try {
      expect(m.ocrScreenForMcp().split('\n').pop()).toBe('OK');
    } finally {
      m.destroy();
    }
  });
});
