/**
 * Sharp MZ-80K hardware: memory decode, the 8255's timing inputs, the 8253's
 * clock interrupt and sound, the keyboard matrix and the picture. No ROM.
 *
 * Times are worked out from the 8 MHz crystal: 2 MHz for the Z80, 128 T-states
 * a line, 260 lines, 31.25 kHz (64 T-states) into counter 1.
 */

import { describe, expect, it } from 'vitest';
import { AudioMixer } from '@/machines/shared/audio-mixer.ts';
import { Mz80Board } from '@/machines/mz80/board.ts';
import { Mz80Cassette } from '@/machines/mz80/cassette.ts';
import { Mz80Keyboard } from '@/machines/mz80/keyboard.ts';
import { Mz80Machine } from '@/machines/mz80/mz80-machine.ts';

/** The monitor's own 8255 setup (0FC9), then every PA bit high. */
function programmedBoard(): Mz80Board {
  const board = new Mz80Board(new Mz80Keyboard(), new Mz80Cassette(2_000_000));
  board.reset(0);
  board.write(0xE003, 0x8A);
  board.write(0xE000, 0xFF);
  return board;
}

/** A machine whose CPU spins in RAM: 1200: JR 1200. */
function machine(code: readonly number[] = [0x18, 0xFE]): Mz80Machine {
  const m = new Mz80Machine('mz80k');
  m.loadROM(new Uint8Array(0x1000));
  m.reset();
  code.forEach((b, i) => m.memory.writeByte(0x1200 + i, b));
  m.cpu.pc = 0x1200;
  return m;
}

const key = (code: string, ch = code) => ({ code, key: ch, shift: false, ctrl: false, alt: false });

describe('MZ-80K memory', () => {
  it('repeats its 1K of video RAM through D000-DFFF', () => {
    const { memory } = machine();
    memory.writeByte(0xD3FF, 0x42);
    memory.writeByte(0xD400, 0x17);
    expect([memory.readByte(0xDFFF), memory.readByte(0xD000), memory.getRam().includes(0x17)]).toEqual([0x42, 0x17, false]);
  });

  it('has RAM from 1000 to CFFF, ROM that ignores writes, and an empty bus elsewhere', () => {
    const { memory } = machine();
    for (const a of [0x0FFF, 0x1000, 0xCFFF, 0xE00C, 0xF000, 0xFFFF]) memory.writeByte(a, 0x5A);
    expect([0x0FFF, 0x1000, 0xCFFF, 0xE00C, 0xF000, 0xFFFF].map(a => memory.readByte(a)))
      .toEqual([0x00, 0x5A, 0x5A, 0xFF, 0xFF, 0xFF]);
  });

  it('shows the 8253 to a debugger without moving its byte order on', () => {
    const board = programmedBoard();
    board.write(0xE007, 0x34); board.write(0xE004, 0xCD); board.write(0xE004, 0xAB);
    board.advance(1, null);
    const seen = [true, true, false, true, false].map(peek => board.read(0xE004, peek));
    expect(seen).toEqual([0xCD, 0xCD, 0xCD, 0xAB, 0xAB]);
  });
});

describe('MZ-80K timing inputs', () => {
  it('drops PC7 for lines 200 to 259', () => {
    const board = programmedBoard();
    const vblank = (t: number): number => { board.advance(t, null); return board.read(0xE002) & 0x80; };
    expect([vblank(1), vblank(200 * 128 - 1), vblank(200 * 128), vblank(260 * 128 - 1)]).toEqual([0x80, 0x80, 0, 0]);
  });

  it('starts the frame, and PC7, again every 33,280 T-states', () => {
    const m = machine();
    m.runUntil(3);
    m.syncBoard();
    expect(m.board.frameStartT).toBe(2 * 33_280);
  });

  it('holds the cursor timer low while PA7 is 0 and restarts it after', () => {
    const board = programmedBoard();
    const cursor = (): number => board.read(0xE002) & 0x40;
    board.advance(1_200_000, null);
    expect(cursor()).toBe(0x40);
    board.write(0xE000, 0x00);
    expect(cursor()).toBe(0);
    board.write(0xE000, 0xFF);
    board.advance(2_200_000, null);
    expect(cursor()).toBe(0);
    board.advance(2_400_000, null);
    expect(cursor()).toBe(0x40);
  });

  it('gives a tempo oscillator of 34 Hz on E008 bit 0, the other bits undriven', () => {
    const board = programmedBoard();
    let rises = 0, last = 0, others = 0xFF;
    for (let t = 1000; t <= 2_000_000; t += 1000) {
      board.advance(t, null);
      const v = board.read(0xE008);
      others &= v | 1;
      if ((v & 1) > last) rises++;
      last = v & 1;
    }
    expect([rises, others]).toEqual([34, 0xFF]);
  });
});

describe('MZ-80K clock interrupt', () => {
  /** Counter 1 ÷ 10 (mode 2) into counter 2 counting 3 (mode 0). */
  function setClock(write: (addr: number, val: number) => void): void {
    write(0xE007, 0x74); write(0xE005, 10); write(0xE005, 0);
    write(0xE007, 0xB0); write(0xE006, 3); write(0xE006, 0);
  }

  it('comes after the programmed count of counter 1 periods', () => {
    // Counter 1 loads on tick 1 and drops OUT on tick 10, then every 10. The
    // first of those loads counter 2 and three more run it out: tick 40.
    const board = programmedBoard();
    setClock((a, v) => board.write(a, v));
    board.advance(40 * 64 - 1, null);
    expect(board.intLine).toBe(false);
    board.advance(40 * 64, null);
    expect(board.intLine).toBe(true);
  });

  it('interrupts through 0038 and is held until the counter is set again', () => {
    // EI ; JR $     0038: INC A ; EI ; RET, with the line still up.
    const m = machine([0xFB, 0x18, 0xFE]);
    const rom = new Uint8Array(0x1000);
    rom.set([0x3C, 0xFB, 0xC9], 0x38);
    m.memory.loadROM(rom);
    m.cpu.im = 1;
    m.cpu.a = 0;
    m.cpu.sp = 0x2000;
    setClock((a, v) => m.memory.writeByte(a, v));
    m.runUntil(1);
    expect(m.cpu.a).toBeGreaterThan(1);
    m.memory.writeByte(0xE006, 0);
    const taken = m.cpu.a;
    m.runUntil(1);
    expect(m.cpu.a).toBeLessThanOrEqual(taken + 1);
  });
});

describe('MZ-80K sound', () => {
  /** Rising edges of the speaker in one second with counter 0 dividing by `n`. */
  function pitch(n: number, gate = 1): number {
    const board = programmedBoard();
    board.write(0xE007, 0x34);
    board.write(0xE004, n & 0xFF);
    board.write(0xE004, n >> 8);
    board.write(0xE008, gate);
    let rises = 0, last = board.speaker ? 1 : 0;
    const mixer = new AudioMixer(2_000_000);
    mixer.accumulateLevel = (level: number) => { if (level > last) rises++; last = level; };
    board.advance(2_000_000, mixer);
    return rises;
  }

  it('plays the monitor\'s A, 2274, as concert pitch', () => {
    // 2 MHz ÷ 2274 ÷ 2 is 439.75 Hz: 439 whole cycles in the second.
    expect(pitch(2274)).toBe(439);
  });

  it('is silent with E008 bit 0 off', () => {
    expect(pitch(2274, 0)).toBe(0);
  });

  it('gives the mixer every T-state of the time it passes', () => {
    const board = programmedBoard();
    board.write(0xE007, 0x34); board.write(0xE004, 7); board.write(0xE004, 0); board.write(0xE008, 1);
    let total = 0;
    const mixer = new AudioMixer(2_000_000);
    mixer.accumulateLevel = (_l: number, elapsed: number) => { total += elapsed; };
    for (let t = 11; t <= 1100; t += 11) board.advance(t, mixer);
    expect(total).toBe(1100);
  });
});

describe('MZ-80K keyboard', () => {
  it('reads the strobed row, 0 for a key that is down, and nothing past row 9', () => {
    const kb = new Mz80Keyboard();
    kb.handleEvent(key('KeyA', 'a'), true);
    expect([kb.read(4), kb.read(5), kb.read(10), kb.read(15)]).toEqual([0xFE, 0xFF, 0xFF, 0xFF]);
    kb.handleEvent(key('KeyA', 'a'), false);
    expect(kb.read(4)).toBe(0xFF);
  });

  it('types a symbol with the machine\'s SHIFT, not the host\'s', () => {
    const kb = new Mz80Keyboard();
    // "'" is unshifted on a PC and SHIFT+7 here. The PC's Shift+2 on a layout
    // that makes it "2" must not reach the Sharp as SHIFT+2, its quote mark.
    kb.handleEvent(key('Quote', "'"), true);
    expect([kb.read(8), kb.read(0)]).toEqual([0xFE, 0xF7]);
    kb.handleEvent(key('Quote', "'"), false);
    kb.handleEvent(key('ShiftRight', 'Shift'), true);
    expect(kb.read(8)).toBe(0xDF);
    kb.handleEvent(key('Digit2', '2'), true);
    expect([kb.read(8), kb.read(1)]).toEqual([0xFF, 0xFE]);
  });

  it('keeps a symbol\'s key up until the program has looked at SHIFT', () => {
    const kb = new Mz80Keyboard();
    kb.charDown('#');
    expect(kb.read(0)).toBe(0xFF);
    kb.charUp('#');
    kb.charDown('#');
    expect([kb.read(8), kb.read(0)]).toEqual([0xFE, 0xFD]);
  });

  it('shows that key on the second read to a program that ignores SHIFT', () => {
    const kb = new Mz80Keyboard();
    kb.charDown('1');
    expect([kb.read(0), kb.read(0)]).toEqual([0xFF, 0xFE]);
  });

  it('puts the PC cursor keys on the two the machine has', () => {
    const kb = new Mz80Keyboard();
    kb.handleEvent(key('ArrowLeft'), true);
    expect(kb.read(8)).toBe(0xF6);
    kb.handleEvent(key('ArrowLeft'), false);
    kb.handleEvent(key('ArrowDown'), true);
    expect([kb.read(8), kb.read(9)]).toEqual([0xFF, 0xFB]);
  });

  it('reaches the bus through the row on port A', () => {
    const board = programmedBoard();
    const kb = new Mz80Keyboard();
    const wired = new Mz80Board(kb, new Mz80Cassette(2_000_000));
    wired.write(0xE003, 0x8A);
    kb.handleEvent(key('KeyM', 'm'), true);
    wired.write(0xE000, 0xF6);
    expect([wired.read(0xE001), board.read(0xE001)]).toEqual([0xF7, 0xFF]);
  });
});

describe('MZ-80K picture', () => {
  const lit = (m: Mz80Machine): number => new Uint32Array(m.pixels.buffer).filter(p => p === 0xFFFFFFFF).length;

  it('draws bit 7 of a glyph row leftmost, and blanks the lot when PC0 is 0', () => {
    const m = machine();
    const rom = new Uint8Array(0x1800);
    rom[0x1000 + 0x55 * 8] = 0x80;
    rom.set([0x18, 0xFE], 0);
    m.loadROM(rom);
    m.memory.writeByte(0xD000 + 40 * 24 + 39, 0x55);
    m.runUntil(1);
    const pixels = new Uint32Array(m.pixels.buffer);
    expect([lit(m), pixels[(24 + 192) * 384 + 32 + 312]]).toEqual([1, 0xFFFFFFFF]);
    m.memory.writeByte(0xE003, 0x8A);
    m.runUntil(1);
    expect(lit(m)).toBe(0);
    m.memory.writeByte(0xE003, 0x01);
    m.runUntil(1);
    expect(lit(m)).toBe(1);
  });
});
