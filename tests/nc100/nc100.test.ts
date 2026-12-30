/**
 * Amstrad NC100 tests, against Amstrad's I/O specification for the machine:
 * the four paging ports and what they select, the gate array's interrupt
 * logic, the keyboard bytes, the control and power ports, the beeper formula,
 * the LCD's memory format, and a small ROM driving all of it through the CPU.
 */

import { describe, it, expect } from 'vitest';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { nc100Entry } from '@/machines/nc100/descriptor.ts';
import { Nc100Beeper } from '@/machines/nc100/beeper.ts';
import {
  NC100_CPU_CLOCK, NC100_LCD_HEIGHT, NC100_LCD_OFF, NC100_LCD_ON, NC100_LCD_WIDTH,
  NC100_ROM_SIZE, NC100_TSTATES_PER_KEYSCAN,
} from '@/machines/nc100/constants.ts';

/** A 256K ROM whose 16K page p is filled with the byte p + 1. */
function pagedRom(): Uint8Array {
  const rom = new Uint8Array(NC100_ROM_SIZE);
  for (let p = 0; p < 16; p++) rom.fill(p + 1, p * 0x4000, (p + 1) * 0x4000);
  return rom;
}

function build(rom: Uint8Array = pagedRom()): Nc100Machine {
  const m = new Nc100Machine('nc100');
  m.loadROM(rom);
  m.reset();
  return m;
}

const out = (m: Nc100Machine, port: number, v: number): void => m.cpu.portOut(port, v);
const inp = (m: Nc100Machine, port: number): number => m.cpu.portIn(port);

describe('NC100 paging', () => {
  it('starts with every window on ROM page 0', () => {
    const m = build();
    for (const addr of [0x0000, 0x4000, 0x8000, 0xC000]) expect(m.memory.readByte(addr)).toBe(1);
  });

  it('maps ROM page n into the window of the port written (00h = ROM, bits 5-0 = page)', () => {
    const m = build();
    out(m, 0x11, 0x03);
    expect(m.memory.readByte(0x4000)).toBe(4);
    expect(m.memory.readByte(0x0000)).toBe(1);        // other windows untouched
    out(m, 0x13, 0x0f);
    expect(m.memory.readByte(0xC000)).toBe(16);
  });

  it('wraps a ROM page past the end: the 256K part has sixteen pages', () => {
    const m = build();
    out(m, 0x12, 0x13);                                // page 19 → page 3
    expect(m.memory.readByte(0x8000)).toBe(4);
  });

  it('repeats a 128K ROM image to fill the 256K socket', () => {
    const half = pagedRom().subarray(0, 0x20000);
    const m = build(half);
    out(m, 0x11, 0x08);                                // page 8 = page 0 of the repeat
    expect(m.memory.readByte(0x4000)).toBe(1);
  });

  it('puts a tiny ROM at the bottom of the socket without repeating it', () => {
    const tiny = new Uint8Array(426).fill(0x21);       // the size of the public-domain ROM
    const m = build(tiny);
    expect(m.memory.readByte(0)).toBe(0x21);
    expect(m.memory.readByte(425)).toBe(0x21);
    expect(m.memory.readByte(426)).toBe(0xFF);         // not a second copy
    out(m, 0x13, 0x00);
    expect(m.memory.readByte(0xC000 + 426)).toBe(0xFF);
  });

  it('selects internal RAM with bits 7-6 = 01 and keeps writes in the page', () => {
    const m = build();
    out(m, 0x11, 0x42);                                // RAM page 2
    m.memory.writeByte(0x4000, 0xAB);
    out(m, 0x12, 0x42);
    expect(m.memory.readByte(0x8000)).toBe(0xAB);      // the same page through another window
    out(m, 0x12, 0x43);
    expect(m.memory.readByte(0x8000)).toBe(0x00);      // a different page
  });

  it('wraps a RAM page past the end: the 64K has four pages', () => {
    const m = build();
    out(m, 0x11, 0x42);
    m.memory.writeByte(0x4001, 0x5C);
    out(m, 0x12, 0x46);                                // page 6 → page 2
    expect(m.memory.readByte(0x8001)).toBe(0x5C);
  });

  it('drops writes to ROM', () => {
    const m = build();
    m.memory.writeByte(0x0000, 0x99);
    expect(m.memory.readByte(0x0000)).toBe(1);
  });

  it('reads FFh from the undefined source (bits 7-6 = 11) and drops writes to it', () => {
    const m = build();
    out(m, 0x11, 0xC0);
    expect(m.memory.readByte(0x4000)).toBe(0xFF);
    m.memory.writeByte(0x4000, 0x12);
    expect(m.memory.readByte(0x4000)).toBe(0xFF);
  });

  it('reads FFh from the card window with no card fitted', () => {
    const m = build();
    out(m, 0x11, 0x80);
    expect(m.memory.readByte(0x4000)).toBe(0xFF);
  });

  it('reads and writes a fitted card, wrapping a page past its size', () => {
    const m = build();
    const card = new Uint8Array(0x8000);               // 32K = two pages
    card.fill(0x11, 0, 0x4000);
    card.fill(0x22, 0x4000);
    m.memory.setCard(card);
    out(m, 0x11, 0x80);
    expect(m.memory.readByte(0x4000)).toBe(0x11);
    out(m, 0x11, 0x81);
    expect(m.memory.readByte(0x4000)).toBe(0x22);
    out(m, 0x11, 0x82);                                // page 2 → page 0
    expect(m.memory.readByte(0x4000)).toBe(0x11);
    out(m, 0x11, 0x81);
    m.memory.writeByte(0x4005, 0x77);
    expect(card[0x4005]).toBe(0x77);
  });

  it('refuses writes to a write-protected card', () => {
    const m = build();
    m.memory.setCard(new Uint8Array(0x4000), true);
    out(m, 0x11, 0x80);
    m.memory.writeByte(0x4000, 0x55);
    expect(m.memory.readByte(0x4000)).toBe(0x00);
  });

  it('rejects a card smaller than a page or larger than 1MB', () => {
    const m = build();
    expect(() => m.memory.setCard(new Uint8Array(0x100))).toThrow(RangeError);
    expect(() => m.memory.setCard(new Uint8Array(0x100001))).toThrow(RangeError);
  });

  it('reads a paging port back as written, across the block (A1-A0 pick the window)', () => {
    const m = build();
    out(m, 0x12, 0x5A);
    expect(inp(m, 0x12)).toBe(0x5A);
    out(m, 0x16, 0x07);                                // 0x16 mirrors 0x12
    expect(inp(m, 0x12)).toBe(0x07);
  });

  it('keeps RAM across a reset but returns the paging to ROM page 0', () => {
    const m = build();
    out(m, 0x11, 0x41);
    m.memory.writeByte(0x4000, 0xEE);
    m.reset();
    expect(m.memory.readByte(0x4000)).toBe(1);
    out(m, 0x11, 0x41);
    expect(m.memory.readByte(0x4000)).toBe(0xEE);
  });
});

describe('NC100 interrupts', () => {
  it('raises the key-scan interrupt every 10ms and only when it is unmasked', () => {
    const m = build();
    expect(NC100_TSTATES_PER_KEYSCAN).toBeCloseTo(NC100_CPU_CLOCK / 100, 6);
    m.asic.scan(NC100_TSTATES_PER_KEYSCAN - 1);
    expect(m.asic.active & 0x08).toBe(0);
    m.asic.scan(NC100_TSTATES_PER_KEYSCAN);
    expect(m.asic.active & 0x08).toBe(0x08);
    expect(m.asic.irqLine).toBe(false);                // mask is 0 after reset
    out(m, 0x60, 0x08);
    expect(m.asic.irqLine).toBe(true);
    out(m, 0x60, 0x07);                                // other sources only
    expect(m.asic.irqLine).toBe(false);
  });

  it('acknowledges key-scan by reading B9h, and not by reading B8h', () => {
    const m = build();
    out(m, 0x60, 0x08);
    m.asic.scan(NC100_TSTATES_PER_KEYSCAN);
    inp(m, 0xB8);
    expect(m.asic.irqLine).toBe(true);
    inp(m, 0xB9);
    expect(m.asic.irqLine).toBe(false);
  });

  it('clears a latched source by writing 0 to its bit of port 90h, leaving a 1 alone', () => {
    const m = build();
    out(m, 0x60, 0x08);
    m.asic.scan(NC100_TSTATES_PER_KEYSCAN);
    out(m, 0x90, 0x08);                                // 1 in the bit: no change
    expect(m.asic.irqLine).toBe(true);
    out(m, 0x90, 0x00);
    expect(m.asic.irqLine).toBe(false);
  });

  it('catches up on several missed scans without raising more than one pending interrupt', () => {
    const m = build();
    out(m, 0x60, 0x08);
    m.asic.scan(NC100_TSTATES_PER_KEYSCAN * 5 + 3);
    expect(m.asic.nextScanT).toBeCloseTo(NC100_TSTATES_PER_KEYSCAN * 6, 6);
    inp(m, 0xB9);
    expect(m.asic.irqLine).toBe(false);
  });

  it('asserts the UART Tx-ready source once the transmitter is enabled', () => {
    const m = build();
    out(m, 0x60, 0x02);
    expect(m.asic.irqLine).toBe(false);
    out(m, 0xC1, 0x4E);                                // mode: ×16, 8 bits, 1 stop
    out(m, 0xC1, 0x01);                                // command: TxEN
    expect(m.asic.irqLine).toBe(true);
  });

  // The terminal's handler does nothing for this source but write FDh to port 90h.
  // If the pin alone held the line down, the program would never run again.
  it('clears the Tx-ready source by a write to port 90h, until the transmitter is next ready', () => {
    const m = build();
    out(m, 0x60, 0x02);
    out(m, 0xC1, 0x4E);
    out(m, 0xC1, 0x01);
    expect(inp(m, 0x90) & 0x02).toBe(0);
    out(m, 0x90, 0xFD);
    expect(m.asic.irqLine).toBe(false);
    expect(inp(m, 0x90) & 0x02).toBe(0x02);
    out(m, 0xC0, 0x41);                                // a byte to send: the buffer fills
    expect(m.asic.irqLine).toBe(false);
    m.uart.tick(m.cpu.tStates + 2 * m.asic.uartBitCycles);   // and empties into the shifter
    expect(m.asic.irqLine).toBe(true);
  });
});

describe('NC100 keyboard', () => {
  it('reads each pressed key as a set bit of its byte, B0h-B9h', () => {
    const m = build();
    m.keyboard.press(3, 5);
    m.keyboard.press(9, 0);
    expect(inp(m, 0xB3)).toBe(0x20);
    expect(inp(m, 0xB9)).toBe(0x01);
    expect(inp(m, 0xB0)).toBe(0x00);
    m.keyboard.release(3, 5);
    expect(inp(m, 0xB3)).toBe(0x00);
  });

  it('finds nothing driving the bus past B9h', () => {
    const m = build();
    expect(inp(m, 0xBA)).toBe(0xFF);
  });
});

describe('NC100 control, parallel and power ports', () => {
  it('selects the UART bit rate from port 30h bits 2-0', () => {
    const m = build();
    const rates = [150, 300, 600, 1200, 2400, 4800, 9600, 19200];
    rates.forEach((baud, code) => {
      out(m, 0x30, code);
      expect(m.asic.baud).toBe(baud);
      expect(m.uart.rxBitCycles).toBeCloseTo(NC100_CPU_CLOCK / baud, 6);
      expect(m.uart.txBitCycles).toBeCloseTo(NC100_CPU_CLOCK / baud, 6);
    });
  });

  it('prints the latched byte on the rising edge of the strobe, once per strobe', () => {
    const m = build();
    out(m, 0x40, 0x41);
    out(m, 0x30, 0x00);
    out(m, 0x30, 0x40);                                // strobe up
    out(m, 0x30, 0x40);                                // still up: no new edge
    out(m, 0x30, 0x00);
    out(m, 0x40, 0x42);
    out(m, 0x30, 0x40);
    expect(m.asic.printerOut).toEqual([0x41, 0x42]);
  });

  it('powers off on a 0 in bit 0 of port 70h and ignores a 1', () => {
    const m = build();
    out(m, 0x70, 0xFF);
    expect(m.asic.poweredOff).toBe(false);
    out(m, 0x70, 0xFE);
    expect(m.asic.poweredOff).toBe(true);
  });

  it('reports the card, battery and printer status in port A0h', () => {
    const m = build();
    // no card: bit 7 set; input voltage ok (5); printer not busy (1)
    expect(inp(m, 0xA0)).toBe(0xA2);
    m.memory.setCard(new Uint8Array(0x4000));
    // card in: bit 7 clear; card battery good (4)
    expect(inp(m, 0xA0)).toBe(0x32);
    m.memory.setCard(new Uint8Array(0x4000), true);
    expect(inp(m, 0xA0) & 0x40).toBe(0x40);            // write-protected
    m.asic.lithiumLow = true;
    m.asic.alkalineLow = true;
    expect(inp(m, 0xA0) & 0x0c).toBe(0x0c);
  });
});

describe('NC100 beeper', () => {
  it('sounds at 1,000,000 / (period × 2 × 1.6276) Hz', () => {
    expect(Nc100Beeper.frequency(1000)).toBeCloseTo(307.2, 1);
    expect(Nc100Beeper.frequency(500)).toBeCloseTo(614.4, 1);
  });

  it('starts silent, with both channels off', () => {
    const b = new Nc100Beeper(NC100_CPU_CLOCK);
    b.reset();
    expect(b.audible).toBe(false);
    expect(b.advance(10000)).toBe(0);
  });

  it('turns a channel on with bit 7 of its high byte clear, and off with it set', () => {
    const b = new Nc100Beeper(NC100_CPU_CLOCK);
    b.reset();
    b.write(0, 0xE8); b.write(1, 0x03);                // channel A, period 0x03E8 = 1000
    expect(b.audible).toBe(true);
    b.write(1, 0x83);
    expect(b.audible).toBe(false);
  });

  it('outputs a 50% square wave: half the cycle high, so one channel averages 0.25 of the mixed pair', () => {
    const b = new Nc100Beeper(NC100_CPU_CLOCK);
    b.reset();
    b.write(0, 0xE8); b.write(1, 0x03);                // period 1000
    const half = 1000 * NC100_CPU_CLOCK * 1.6276e-6;   // T-states per half cycle
    expect(b.advance(half * 0.5)).toBe(0);             // the first half cycle is low
    const b2 = new Nc100Beeper(NC100_CPU_CLOCK);
    b2.reset();
    b2.write(0, 0xE8); b2.write(1, 0x03);
    // Two whole cycles: one channel is high half the time; the other is off.
    expect(b2.advance(half * 4)).toBeCloseTo(0.25, 3);
  });
});

describe('NC100 clock and UART on the bus', () => {
  it('reads a clock register on the low nibble with the upper bits floating high', () => {
    const m = build();
    m.rtc.setTime({ year: 2024, month: 5, day: 17, weekday: 5, hour: 13, min: 42, sec: 9 });
    out(m, 0xDD, 0x00);                                // mode: clock page
    expect(inp(m, 0xD2)).toBe(0xF2);                   // minutes units
    expect(inp(m, 0xD3)).toBe(0xF4);                   // minutes tens
  });

  it('writes a clock register', () => {
    const m = build();
    m.rtc.setTime({ year: 2024, month: 5, day: 17, weekday: 5, hour: 13, min: 42, sec: 20 });
    out(m, 0xDD, 0x00);
    out(m, 0xD0, 0x07);                                // seconds units digit
    expect(m.rtc.getTime().sec).toBe(27);
    out(m, 0xD1, 0x05);                                // seconds tens digit
    expect(m.rtc.getTime().sec).toBe(57);
  });

  it('answers the UART on C0h (data) and C1h (status): idle transmitter is ready and empty', () => {
    const m = build();
    out(m, 0xC1, 0x4E);
    out(m, 0xC1, 0x05);
    expect(inp(m, 0xC1) & 0x07).toBe(0x05);           // TxRDY | TxEMPTY, no RxRDY
  });

  it('collects bytes sent out of the serial port', () => {
    const m = build();
    out(m, 0x30, 0x06);                                // 9600 baud
    out(m, 0xC1, 0x4E);
    out(m, 0xC1, 0x01);
    out(m, 0xC0, 0x5A);
    m.uart.tick(m.cpu.tStates + NC100_CPU_CLOCK / 9600 + 1);
    expect(m.serialOut).toEqual([0x5A]);
  });
});

describe('NC100 LCD', () => {
  it('draws 480×64 from the RAM block at port 00h, bit 7 leftmost and 1 dark', () => {
    const m = build();
    m.memory.ram[0xF000] = 0x80;                       // line 0, first dot
    m.memory.ram[0xF001] = 0x01;                       // line 0, dot 15
    m.memory.ram[0xF040] = 0x40;                       // line 1 starts 64 bytes on: dot 1
    out(m, 0x00, 0xF0);
    m.tick();
    const px = m.video.pixels;
    expect(px.length).toBe(NC100_LCD_WIDTH * NC100_LCD_HEIGHT);
    expect(px[0]).toBe(NC100_LCD_ON);
    expect(px[1]).toBe(NC100_LCD_OFF);
    expect(px[15]).toBe(NC100_LCD_ON);
    expect(px[NC100_LCD_WIDTH + 1]).toBe(NC100_LCD_ON);
    expect(px[NC100_LCD_WIDTH]).toBe(NC100_LCD_OFF);
  });

  it('uses only the first 60 bytes of each 64-byte line', () => {
    const m = build();
    m.memory.ram[0xF000 + 60] = 0xFF;                  // unused tail of line 0
    out(m, 0x00, 0xF0);
    m.tick();
    expect(m.video.pixels.every(p => p === NC100_LCD_OFF)).toBe(true);
  });

  it('takes the display start from the high nibble only (A15-A12)', () => {
    const m = build();
    m.memory.ram[0x3000] = 0x80;
    out(m, 0x00, 0x3F);                                // low nibble ignored → 0x3000
    m.tick();
    expect(m.video.pixels[0]).toBe(NC100_LCD_ON);
  });

  it('blanks when powered off', () => {
    const m = build();
    m.memory.ram[0xF000] = 0xFF;
    out(m, 0x00, 0xF0);
    out(m, 0x70, 0x00);
    m.tick();
    expect(m.video.pixels.every(p => p === NC100_LCD_OFF)).toBe(true);
  });
});

describe('NC100 on a flat panel', () => {
  const BLACK = 0xFF000000, WHITE = 0xFFFFFFFF;
  /** A machine showing one dark dot, at the top left. */
  const oneDot = () => {
    const m = build();
    m.memory.ram[0xF000] = 0x80;
    out(m, 0x00, 0xF0);
    return m;
  };

  it('draws black on white, and the LCD\'s own colours again on a tube', () => {
    const m = oneDot();
    expect(m.setFlatPanel(true)).toBe(true);
    m.tick();
    expect([...m.video.pixels.subarray(0, 2)]).toEqual([BLACK, WHITE]);
    expect(m.setFlatPanel(true), 'nothing changed').toBe(false);
    expect(m.setFlatPanel(false)).toBe(true);
    m.tick();
    expect([...m.video.pixels.subarray(0, 2)]).toEqual([NC100_LCD_ON, NC100_LCD_OFF]);
  });

  it('repaints the picture of a paused machine as it was, not from RAM', () => {
    const m = oneDot();
    m.refreshColors();
    m.tick();
    m.memory.ram[0xF000] = 0;
    m.setFlatPanel(true);
    expect(m.refreshColors()).toBe(true);
    expect([...m.video.pixels.subarray(0, 2)]).toEqual([BLACK, WHITE]);
  });

  it('is white all over when powered off', () => {
    const m = oneDot();
    m.setFlatPanel(true);
    out(m, 0x70, 0x00);
    m.tick();
    expect(m.video.pixels.every(p => p === WHITE)).toBe(true);
  });
});

describe('NC100 running a program', () => {
  /**
   * Main at 0000h pages RAM into the third window, sets the stack, unmasks the
   * key-scan interrupt and loops in IM 1 with interrupts on. The handler at
   * 0038h acknowledges key-scan by reading B9h and counts in RAM at 8000h.
   */
  function counterRom(acknowledge: boolean): Uint8Array {
    const rom = new Uint8Array(NC100_ROM_SIZE).fill(0xFF);
    rom.set([
      0x3E, 0x41,             // LD A,41h
      0xD3, 0x12,             // OUT (12h),A      window 2 = RAM page 1
      0x31, 0x00, 0xC0,       // LD SP,C000h
      0x3E, 0x08,             // LD A,08h
      0xD3, 0x60,             // OUT (60h),A      unmask key-scan
      0xED, 0x56,             // IM 1
      0xFB,                   // EI
      0x18, 0xFE,             // JR $
    ], 0x0000);
    rom.set([
      ...(acknowledge ? [0xDB, 0xB9] : [0x00, 0x00]),   // IN A,(B9h)
      0x21, 0x00, 0x80,       // LD HL,8000h
      0x34,                   // INC (HL)
      0x20, 0x02,             // JR NZ,+2         16-bit count: carry into 8001h
      0x23,                   // INC HL
      0x34,                   // INC (HL)
      0xFB,                   // EI
      0xED, 0x4D,             // RETI
    ], 0x0038);
    return rom;
  }

  /** The handler's counter at 8000h: window 2 is RAM page 1, which is ram[0x4000]. */
  function interruptCount(m: Nc100Machine): number {
    return m.memory.ram[0x4000] | (m.memory.ram[0x4001] << 8);
  }

  it('executes OUT instructions through the port decode', () => {
    const rom = new Uint8Array(NC100_ROM_SIZE).fill(0xFF);
    rom.set([0x3E, 0x42, 0xD3, 0x11, 0x76], 0);        // LD A,42h; OUT (11h),A; HALT
    const m = build(rom);
    m.tick();
    expect(m.memory.ports[1]).toBe(0x42);
    expect(m.memory.slotLabels[1]).toBe('RAM page 2');
  });

  it('takes one interrupt per key scan, 100 a second, when the handler acknowledges it', () => {
    const m = build(counterRom(true));
    for (let i = 0; i < 5; i++) m.tick();              // five 20ms frames = ten scans
    const count = interruptCount(m);
    expect(count).toBeGreaterThanOrEqual(9);
    expect(count).toBeLessThanOrEqual(10);
  });

  it('keeps retaking the interrupt while the source is still active (/INT is a level)', () => {
    const m = build(counterRom(false));
    m.tick();
    expect(interruptCount(m)).toBeGreaterThan(100);
  });

  it('stops the CPU on power-off and keeps RAM', () => {
    const rom = new Uint8Array(NC100_ROM_SIZE).fill(0xFF);
    rom.set([
      0x3E, 0x41, 0xD3, 0x11,     // window 1 = RAM page 1
      0x3E, 0x99, 0x32, 0x00, 0x40,   // LD A,99h; LD (4000h),A
      0x3E, 0x00, 0xD3, 0x70,     // LD A,0; OUT (70h),A     power off
      0x3E, 0x01, 0x32, 0x01, 0x40,   // LD A,1; LD (4001h),A    must not run
      0x76,
    ], 0);
    const m = build(rom);
    m.tick();
    expect(m.asic.poweredOff).toBe(true);
    expect(m.memory.ram[0x4000]).toBe(0x99);
    expect(m.memory.ram[0x4001]).toBe(0x00);
  });
});

describe('NC100 registration', () => {
  it('recognises a 256K or 128K image as an NC100 ROM and nothing else', () => {
    expect(nc100Entry.detectModelForRom!(new Uint8Array(0x40000))).toBe('nc100');
    expect(nc100Entry.detectModelForRom!(new Uint8Array(0x20000))).toBe('nc100');
    expect(nc100Entry.detectModelForRom!(new Uint8Array(0x10000))).toBeNull();
  });

  it('describes a 480×64 screen', () => {
    const d = nc100Entry.descriptor('nc100');
    expect(d.screen.width).toBe(480);
    expect(d.screen.height).toBe(64);
    expect(d.cpuFamily).toBe('z80');
  });
});
