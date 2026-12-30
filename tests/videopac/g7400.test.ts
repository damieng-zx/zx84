/**
 * What the G7400 adds to the board: the EF9341 on port 1 and address line 2, the
 * 8243 and the picture it mixes, the CX input of the 8245, two more rows of keys,
 * and the cartridges with a latch. From MAME's odyssey2 driver as a reference, and
 * the code of the four games.
 */

import { describe, expect, it } from 'vitest';
import { Mcs48Expander } from '@/cores/mcs48.ts';
import { videopacEntry } from '@/machines/videopac/descriptor.ts';
import { DOT_SHOWN, Ef9340 } from '@/machines/videopac/ef9340.ts';
import { VideopacKeyboard } from '@/machines/videopac/keyboard.ts';
import { PictureMixer } from '@/machines/videopac/picture-mixer.ts';
import { CTRL_DISPLAY, CTRL_EXTERNAL_IRQ, STAT_EXTERNAL, Vdc, type SecondPicture } from '@/machines/videopac/vdc.ts';
import { PAL_TIMING } from '@/machines/videopac/constants.ts';
import { VideopacMachine } from '@/machines/videopac/videopac-machine.ts';

const { Write } = Mcs48Expander;
const [RED, GREEN, BLUE] = [1, 2, 4];
const BRIGHT = 8;

function console7400(program: number[] = [0x04, 0x00]): VideopacMachine {
  const m = new VideopacMachine('g7400', null);
  const rom = new Uint8Array(0x400);
  rom.set(program);
  m.loadROM(rom);
  m.reset();
  return m;
}
function port1(m: VideopacMachine, val: number): void {
  m.cpu.p1 = val;
  m.cpu.writePort(1, val);
}

describe('G7400 picture mixing', () => {
  function mix(front: number, page: number, ports: readonly [p4: number, p5: number, p6: number, p7: number] | null, border = false): number {
    const mixer = new PictureMixer(new Ef9340({ halfDotsPerLine: 456, linesPerFrame: 313, width: 366, left: 15, top: 5 }), 254);
    mixer.border = border;
    ports?.forEach((val, i) => mixer.expander.transfer(Write, 4 + i, val));
    mixer.page.line[20] = page;
    const dots = new Uint8Array(400).fill(front);
    mixer.mix(dots, 10, 20, 21);
    expect([dots[29], dots[31]]).toEqual([front, front]);
    return dots[30];
  }
  const SHOWN = DOT_SHOWN;

  it('shows the 8245 in front, brightness and all, until the expander is set', () => {
    expect(mix(BRIGHT | GREEN, SHOWN | RED, null)).toBe(BRIGHT | GREEN);
  });

  it('puts the page in front of each 8245 colour whose bit is 0', () => {
    // Colours 4 to 7 are on port 6 and 0 to 3 on port 7.
    expect(mix(GREEN, SHOWN | RED, [15, 15, 15, 0b1011])).toBe(RED);
    expect(mix(BLUE, SHOWN | RED, [15, 15, 15, 0b1011])).toBe(BLUE);
    expect(mix(BLUE, SHOWN | RED, [15, 15, 0b1110, 15])).toBe(RED);
  });

  it('brightens each page colour whose bit is 0', () => {
    expect(mix(0, SHOWN | RED, [15, 0b1101, 0, 0])).toBe(BRIGHT | RED);
    expect(mix(0, SHOWN | GREEN, [15, 0b1101, 0, 0])).toBe(GREEN);
    expect(mix(0, SHOWN | BLUE, [0b1110, 15, 0, 0])).toBe(BRIGHT | BLUE);
  });

  it('keeps the 8245 off the border only for a cartridge with pin B high', () => {
    expect([mix(GREEN, 0, null, false), mix(GREEN, 0, null, true)]).toEqual([GREEN, 0]);
  });
});

describe("8245 with another picture on its CX input", () => {
  /** Sprite 0, solid, over a picture that is solid from half-dot 100 to 130. */
  function collide(watch: number, control = 0, x = 45) {
    const second: SecondPicture = { lastLine: 254, runTo() {}, touches: h => h >= 100 && h < 130, mix() {} };
    const vdc = new Vdc(PAL_TIMING, second);
    vdc.charset = new Uint8Array(512);
    for (let i = 0; i < 8; i++) vdc.write(0x80 + i, 0xFF, 0);
    vdc.write(0x00, 60, 0);
    vdc.write(0x01, x, 0);
    vdc.write(0xA0, CTRL_DISPLAY | control, 0);
    vdc.write(0xA2, watch, 0);
    vdc.runTo(vdc.frameStart + 200 * PAL_TIMING.halfDotsPerLine);
    return vdc;
  }

  it('tells a program that watches the sprite of the picture, and the other way round', () => {
    expect(collide(0x01).peek(0xA2)).toBe(0x40);
    expect(collide(0x40).peek(0xA2)).toBe(0x01);
    expect(collide(0x02).peek(0xA2)).toBe(0);
  });

  it('is quiet when they do not meet', () => {
    expect(collide(0x41, 0, 100).peek(0xA2)).toBe(0);
  });

  it('interrupts only when the control register asks', () => {
    expect([collide(0).irq, collide(0).peek(0xA1) & STAT_EXTERNAL]).toEqual([false, 0]);
    expect([collide(0, CTRL_EXTERNAL_IRQ).irq, collide(0, CTRL_EXTERNAL_IRQ).peek(0xA1) & STAT_EXTERNAL]).toEqual([true, STAT_EXTERNAL]);
  });
});

describe('G7400 board', () => {
  /** P15 low, and nothing else selected. */
  const PAGE = 0xDF;

  it('writes the EF9341 at 0 to 3 and reads it at 4 to 7, whatever MOVX does', () => {
    const m = console7400();
    port1(m, PAGE);
    m.cpu.writeExternal(0, 0x12);
    expect(m.cpu.readExternal(4)).toBe(0x12);
    // A write to a reading address changes nothing.
    m.cpu.writeExternal(4, 0x55);
    expect(m.cpu.readExternal(4)).toBe(0x12);
    // A read from a writing address stores what is on the bus, which is nothing: $FF.
    m.cpu.readExternal(0);
    expect(m.cpu.readExternal(4)).toBe(0xFF);
  });

  it('is not reached with P15 high, nor there at all on a G7000', () => {
    const m = console7400();
    port1(m, PAGE);
    m.cpu.writeExternal(0, 0x12);
    port1(m, 0xFF);
    m.cpu.writeExternal(0, 0x34);
    expect(m.cpu.readExternal(4)).toBe(0xFF);
    const old = new VideopacMachine('g7000', null);
    port1(old, PAGE);
    expect(old.cpu.readExternal(6)).toBe(0xFF);
  });

  it('sets the mixer from MOVD', () => {
    // MOV A,#6; MOVD P4,A; MOV A,#9; MOVD P7,A; JMP $006
    const m = console7400([0x23, 0x06, 0x3C, 0x23, 0x09, 0x3F, 0x04, 0x06]);
    m.tick();
    expect([m.mix!.dimPage, m.mix!.frontVdc]).toEqual([0x6F, 0xF9]);
  });

  it('has a picture of 255 lines, black where the 8245 has none', () => {
    const m = console7400();
    port1(m, 0xB7);
    m.cpu.writeExternal(0xA3, 0x08); // blue background
    port1(m, 0xFF);
    m.tick();
    expect(m.vdc.height).toBe(255);
    expect([0, 242, 243, 254].map(line => m.vdc.dots[line * m.vdc.width + 5])).toEqual([1, 1, 0, 0].map(n => n * BLUE));
  });

  it('gives the page to the screen reader', () => {
    const m = console7400();
    port1(m, PAGE);
    const send = (a2: number, ta: number, tb: number): void => {
      m.cpu.writeExternal(a2, ta);
      m.cpu.writeExternal(a2 | 1, tb);
      m.cpu.tStates += 40;
    };
    send(2, 0x49, 5 << 5); // R: on, with the service row
    send(2, 0, 0); // row 0
    for (const ch of 'GAME') send(0, 7, ch.charCodeAt(0));
    m.cpu.readExternal(6);
    expect(m.ocrScreenForMcp()).toContain('GAME');
  });

  it('asks for its own BIOS', () => {
    expect(videopacEntry.romSources('g7400')).toEqual(['videopac/g7400-bios.rom']);
    expect(videopacEntry.romSources('odyssey2')).toEqual(['videopac/g7000-bios.rom']);
  });
});

describe('G7400 keyboard', () => {
  const event = (code: string, key: string, shift = false) => ({ code, key, shift, ctrl: false, alt: false });
  /** Every row's columns that read as down. */
  function down(kb: VideopacKeyboard): string[] {
    const found: string[] = [];
    for (let row = 0; row < 8; row++) {
      const pins = kb.port2(0xFB, 0xF0 | row);
      if ((pins & 0x10) === 0) found.push(`${row},${7 - (pins >> 5)}`);
    }
    return found;
  }

  it.each([
    ['Enter', 'Enter', false, ['5,7']], ['NumpadEnter', 'Enter', false, ['6,0']], ['Escape', 'Escape', false, ['7,7']],
    ['CapsLock', 'CapsLock', false, ['6,1']], ['ControlLeft', 'Control', false, ['7,2']], ['Pause', 'Pause', false, ['7,1']],
    ['Comma', ',', false, ['6,6']], ['NumpadDivide', '/', false, ['5,2']], ['NumpadMultiply', '*', false, ['5,1']],
    // Characters the G7400 has on SHIFT and this host has not.
    ['Slash', '/', false, ['6,6', '7,0']], ['BracketLeft', '[', false, ['6,4', '7,0']], ['Backslash', '#', false, ['0,0', '7,0']],
  ])('%s giving "%s"', (code, key, shift, cells) => {
    const kb = new VideopacKeyboard(true);
    kb.handleEvent(event(code, key, shift), true);
    expect(down(kb)).toEqual(cells);
    kb.handleEvent(event(code, key, shift), false);
    expect(down(kb)).toEqual([]);
  });

  it('uses the SHIFT the host holds for "!", and hides it for ":"', () => {
    const kb = new VideopacKeyboard(true);
    kb.handleEvent(event('ShiftLeft', 'Shift', true), true);
    expect(down(kb)).toEqual(['7,0']);
    kb.handleEvent(event('Digit1', '!', true), true);
    expect(down(kb)).toEqual(['0,1', '7,0']);
    kb.handleEvent(event('Digit1', '!', true), false);
    kb.handleEvent(event('Semicolon', ':', true), true);
    expect(down(kb)).toEqual(['6,2']);
    kb.handleEvent(event('Semicolon', ':', true), false);
    expect(down(kb)).toEqual(['7,0']);
  });
});

describe('Videopac cartridges with a latch', () => {
  /** 2K banks filled with their own numbers. */
  const image = (banks: number): Uint8Array => Uint8Array.from({ length: banks * 0x800 }, (_, i) => i >> 11);
  const RAM = 0xAF, COPY = 0xE7;

  function fitted(banks: number): VideopacMachine {
    const m = console7400();
    m.memory.setCartridge(image(banks), 'x.bin', 'latch');
    return m;
  }
  const latch = (m: VideopacMachine, val: number, p1 = RAM): void => {
    port1(m, p1);
    m.cpu.writeExternal(0x80, val);
  };

  it('has its last bank while P10 is high, and the latched one while it is low', () => {
    const m = fitted(8);
    latch(m, 0x0A);
    expect(m.cpu.readProgram(0x400)).toBe(7);
    port1(m, RAM & 0xFE);
    expect(m.cpu.readProgram(0x400)).toBe(2);
    // P11 has no say.
    port1(m, RAM & 0xFC);
    expect(m.cpu.readProgram(0x400)).toBe(2);
  });

  it('is changed from inside a latched bank, but not by a copy to the 8245 nor below $80', () => {
    const m = fitted(8);
    latch(m, 5, RAM & 0xFE);
    expect(m.cpu.readProgram(0x400)).toBe(5);
    latch(m, 1, COPY & 0xFE);
    expect(m.cpu.readProgram(0x400)).toBe(5);
    port1(m, RAM & 0xFE);
    m.cpu.writeExternal(0x7F, 3);
    expect(m.cpu.readProgram(0x400)).toBe(5);
  });

  it('answers with the 4K half of a 12K one in the first and second 4K', () => {
    const m = fitted(6);
    const seen = Array.from({ length: 8 }, (_, bank) => {
      latch(m, bank);
      port1(m, RAM & 0xFE);
      return m.cpu.readProgram(0x400);
    });
    expect(seen).toEqual([0, 1, 0, 1, 2, 3, 4, 5]);
  });

  it('starts in the last bank after a reset with the latch set', () => {
    const m = fitted(8);
    latch(m, 2, RAM & 0xFE);
    m.reset();
    expect(m.cpu.readProgram(0x400)).toBe(7);
  });
});
