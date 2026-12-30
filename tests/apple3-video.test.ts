/** Apple III video, joysticks, media and snapshots. */
import { describe, expect, it } from 'vitest';
import { Apple3Machine } from '@/machines/apple3/apple3-machine.ts';
import { APPLE3_COLORS, Apple3Video } from '@/machines/apple3/apple3-video.ts';
import { APPLE3_TICK_CLOCK } from '@/machines/apple3/constants.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';

const SYSTEM = 0x18000;     // 128K: three user banks, then the system bank
const WHITE = APPLE3_COLORS[15], BLACK = APPLE3_COLORS[0];

function setup(mode: number): { v: Apple3Video; ram: Uint8Array; line: (y: number) => number[] } {
  const v = new Apple3Video();
  v.mode = mode;
  const ram = new Uint8Array(0x20000);
  const px = new Uint32Array(v.pixels.buffer);
  return {
    v, ram,
    line: (y) => {
      v.drawLine(y, ram, SYSTEM, true);
      const at = (y + 24) * 688 + 64;
      return [...px.subarray(at, at + 560)];
    },
  };
}
/** Every `step`th pixel as colour numbers. */
const colors = (px: number[], step: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => APPLE3_COLORS.indexOf(px[i * step]));

describe('Apple III graphics modes', () => {
  it('280x192: bit 0 is the left dot and bit 7 is not a dot', () => {
    const { ram, line } = setup(8);
    ram[0] = 0x81;
    ram[1] = 0x40;
    const px = line(0);
    expect(colors(px, 2, 14)).toEqual([15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 15]);
  });

  it('280x192: page 2 is at $4000, and lines interleave as an Apple II page does', () => {
    const { ram, line } = setup(8 | 4);
    ram[0x2000 + 0x0400 + 0x0080 + 0x28] = 1;    // line 64 + 8 + 1
    expect(line(73)[0]).toBe(WHITE);
    expect(line(72)[0]).toBe(BLACK);
  });

  it('280x192 in colour: the byte in the second page is ink over paper', () => {
    const { ram, line } = setup(8 | 1);
    ram[0] = 0x01;
    ram[0x2000] = 0xC5;
    expect(colors(line(0), 2, 7)).toEqual([12, 5, 5, 5, 5, 5, 5]);
  });

  it('560x192: seven dots from the first page, then seven from the second', () => {
    const { ram, line } = setup(8 | 2);
    ram[0] = 0x40;
    ram[0x2000] = 0x01;
    expect(colors(line(0), 1, 9)).toEqual([0, 0, 0, 0, 0, 0, 15, 15, 0]);
  });

  it('140x192: seven dots of four bits from the 28 in four bytes', () => {
    const { ram, line } = setup(8 | 2 | 1);
    // Dots 1 to 7: 0111 0110 0101 0100 0011 0010 0001 read down from bit 27.
    const bits = 0x7654321;
    ram[0] = bits & 0x7F;
    ram[0x2000] = (bits >> 7) & 0x7F;
    ram[1] = (bits >> 14) & 0x7F;
    ram[0x2001] = (bits >> 21) & 0x7F;
    expect(colors(line(0), 4, 8)).toEqual([1, 2, 3, 4, 5, 6, 7, 0]);
  });

  it('smooth scroll turns the lines round within each group of eight', () => {
    const { v, ram, line } = setup(8);
    ram[7 << 10] = 1;                            // line 7
    v.smoothScroll = true;
    v.scroll = 3;
    expect(line(4)[0]).toBe(WHITE);
    expect(line(7)[0]).toBe(BLACK);
  });
});

describe('Apple III text modes', () => {
  function withFont(mode: number): ReturnType<typeof setup> {
    const s = setup(mode);
    s.v.font[(0x41 << 3) | 2] = 0x01;            // the left dot of row 2 of an A
    return s;
  }

  it('shows a character with bit 7 set as normal and clear as inverse', () => {
    const { ram, line } = withFont(0);
    ram[SYSTEM + 0x400] = 0xC1;
    ram[SYSTEM + 0x401] = 0x41;
    expect(colors(line(2), 2, 14)).toEqual([15, 0, 0, 0, 0, 0, 0, 0, 15, 15, 15, 15, 15, 15]);
  });

  it('takes colours from the other page, and swaps the two for page 2', () => {
    const { v, ram, line } = withFont(1);
    ram[SYSTEM + 0x400] = 0xC1;
    ram[SYSTEM + 0x800] = 0x9C;
    expect(colors(line(2), 2, 2)).toEqual([9, 12]);
    ram[SYSTEM + 0x800] = 0xC1;
    ram[SYSTEM + 0x400] = 0x36;
    v.mode = 1 | 4;
    expect(colors(line(2), 2, 2)).toEqual([3, 6]);
  });

  it('80 columns: even ones from $0400 and odd from $0800', () => {
    const { ram, line } = withFont(2);
    ram.fill(0xA0, SYSTEM + 0x400, SYSTEM + 0xC00);
    ram[SYSTEM + 0x400] = 0xC1;
    ram[SYSTEM + 0x801] = 0xC1;                  // column 3
    const px = line(2);
    expect([0, 7, 14, 21].map(x => px[x] === WHITE)).toEqual([true, false, false, true]);
  });

  it('loads eight characters a field from the screen holes', () => {
    const { v, ram } = setup(0);
    // Hole 5 of the first page: rows 2 (bytes 0-3) and 3 (bytes 4-7) of four characters.
    ram[SYSTEM + 0x478 + 5 * 0x80 + 1] = 0x3E;
    ram[SYSTEM + 0x878 + 5 * 0x80 + 1] = 0x42;
    ram[SYSTEM + 0x478 + 5 * 0x80 + 5] = 0x1C;
    ram[SYSTEM + 0x878 + 5 * 0x80 + 5] = 0x42;
    v.verticalBlank(ram, SYSTEM);
    expect(v.font[(0x42 << 3) | 2]).toBe(0);     // only while download is on
    v.download = true;
    v.verticalBlank(ram, SYSTEM);
    expect([v.font[(0x42 << 3) | 2], v.font[(0x42 << 3) | 3]]).toEqual([0x3E, 0x1C]);
  });

  it('reads the screen back as text', () => {
    const m = new Apple3Machine('apple3', null);
    m.memory.writeByte(0xC053, 0);               // 80 columns
    [...'SOS 1.3'].forEach((ch, i) => {
      m.memory.ram[m.memory.system + (i & 1 ? 0x800 : 0x400) + 0x80 + (i >> 1)] = ch.charCodeAt(0) | 0x80;
    });
    expect(m.ocrScreenForMcp()).toBe('\nSOS 1.3');
    m.memory.writeByte(0xC057, 0);
    expect(m.ocrScreenForMcp()).toBe('');
  });

  it('puts cell colours in the picture, not in the text overlay, where they would cover the tails of the row above', () => {
    const m = new Apple3Machine('apple3', null);
    m.memory.writeByte(0xC051, 0);               // 40 columns in colour
    const { ram, system } = m.memory;
    ram[system + 0x400] = 0xF1;                  // a normal q, ink 13 on paper 2
    ram[system + 0x800] = 0xD2;
    ram[system + 0x401] = 0x51;                  // an inverse Q, so ink 2 on paper 13
    ram[system + 0x801] = 0xD2;
    const { html } = m.services.probe.transcribe.run();
    // Colour 13 is yellow and colour 2 dark blue.
    expect(html).toContain('<span style="color:#ffff00">q</span><span style="color:#000099">Q</span>');
    expect(html).not.toContain('background');
    const px = new Uint32Array(m.pixels.buffer);
    const at = 24 * 688 + 64;
    expect([px[at], px[at + 7 * 688 + 13], px[at + 14], px[at + 7 * 688 + 27]])
      .toEqual([0xFF990000, 0xFF990000, 0xFF00FFFF, 0xFF00FFFF]);
  });
});

describe('Apple III joysticks', () => {
  /** Microseconds the comparator stays high for player 1's X. */
  function time(x: number): number {
    const m = new Apple3Machine('apple3', null);
    m.joysticks.sticks.analog('x', x, 0);
    const j = m.joysticks;
    j.access(1, 0); j.access(2, 0); j.access(6, 0);       // input 1
    j.access(4, 0);
    const ramp = 1000;
    j.access(5, ramp);
    let t = ramp;
    while (j.timing(t)) t++;
    return (t - ramp) / APPLE3_TICK_CLOCK * 1e6;
  }

  it('times 7 counts of 1/950000 s to each step of the stick', () => {
    expect(time(1) - time(-1)).toBeCloseTo(255 * 7 / 0.95, 0);
  });
});

describe('Apple III media and snapshots', () => {
  it('boots a disk put in .D1 and only loads one put in .D3', async () => {
    const m = new Apple3Machine('apple3', null);
    const image = new Uint8Array(143_360);
    m.cpu.tStates = 5000;
    expect((await m.services.media.mount(image, 'x.po', 'unit:2')).target).toBe('c');
    expect(m.cpu.tStates).toBe(5000);
    expect((await m.services.media.mount(image, 'x.po')).target).toBe('a');
    expect(m.cpu.tStates).toBe(0);
    expect(m.services.disks.drives.map(d => d.loaded)).toEqual([true, false, true, false]);
  });

  it('refuses a drive that is not connected', async () => {
    const m = new Apple3Machine('apple3', null);
    m.fit({ ram: 256, drives: 1 });
    expect((await m.services.media.mount(new Uint8Array(143_360), 'x.po', 'b')).ok).toBe(false);
  });

  it('carries on from a snapshot exactly as the original does', () => {
    const start = (): Apple3Machine => new Apple3Machine('apple3-plus', null);
    const a = start();
    // A ROM that switches to 2 MHz and writes a count through a bank register it keeps changing.
    const rom = new Uint8Array(0x1000).fill(0xEA);
    rom.set([
      0xA9, 0xFF, 0x8D, 0xD3, 0xFF, 0xA9, 0x77, 0x8D, 0xDF, 0xFF,   // DDRA; environment $77
      0xA9, 0xFF, 0x8D, 0xD2, 0xFF, 0xA9, 0x1A, 0x8D, 0xD0, 0xFF,   // zero page $1A
      0xA9, 0x0F, 0x8D, 0xE3, 0xFF,
      0xE6, 0x10, 0xA5, 0x10, 0x8D, 0xEF, 0xFF, 0x9D, 0x00, 0x20, 0xE8, 0x4C, 0x19, 0xF0,
    ]);
    rom.set([0x00, 0xF0], 0xFFC);
    a.loadROM(rom);
    a.reset();
    for (let i = 0; i < 5; i++) a.tick();
    const w = new StateWriter();
    a.saveState(w, true);
    const b = start();
    b.loadROM(rom);
    b.reset();
    b.loadState(new StateReader(w.finish()));
    for (let i = 0; i < 3; i++) { a.tick(); b.tick(); }
    const end = (m: Apple3Machine): Uint8Array => { const s = new StateWriter(); m.saveState(s, false); return s.finish(); };
    expect(a.memory.ram.some(v => v !== 0)).toBe(true);
    expect(end(b)).toEqual(end(a));
  });
});
