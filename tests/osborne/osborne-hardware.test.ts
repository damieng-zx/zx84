/**
 * Osborne 1 hardware, without its ROMs: banks, the dim chip, the keyboard
 * matrix, scrolling, interrupts and the disk controller's wiring.
 *
 * Expected values are from the Osborne 1 Technical Manual (2F00153-01) and
 * schematic 1A10063 rev B: sheet 1 (interrupt vectors), 3 (bank ports), 4 (dim
 * chip), 5 and 6 (video) and 8 (keyboard and device decode). The wait states are
 * the manual's figures in section 3.5, in T-states of a 3.9936 MHz clock.
 */

import { describe, expect, it } from 'vitest';
import { OsborneMachine } from '@/machines/osborne/osborne-machine.ts';
import { OSB_DIM_INK, OSB_INK, OSB_PAPER } from '@/machines/osborne/video.ts';

const VIDEO_PIA = 0x2C00;
const WIDTH = 480;

/** A machine whose ROM holds `code` at the given addresses, and a character
 *  generator where code 41 has its leftmost dot set on line 0. */
function machine(rom: Record<number, number[]> = {}): OsborneMachine {
  const m = new OsborneMachine('osborne1', null);
  const image = new Uint8Array(0x1800);
  for (const [at, bytes] of Object.entries(rom)) image.set(bytes, Number(at));
  image[0x1000 + 0x41] = 0x80;
  m.loadROM(image);
  m.reset();
  return m;
}

const out = (m: OsborneMachine, port: number): void => m.cpu.portOutHandler!(port, 0x00);

/** Set the video PIA's ports as outputs and write them. */
function scroll(m: OsborneMachine, portA: number, portB = 0): void {
  const w = (reg: number, v: number): void => m.memory.writeByte(VIDEO_PIA + reg, v);
  w(1, 0x00); w(0, 0xFF); w(1, 0x04); w(0, portA);
  w(3, 0x00); w(2, 0xFF); w(3, 0x04); w(2, portB);
}

/** The picture's colour at a dot of a cell in the 52 × 24 window. */
function dot(m: OsborneMachine, col: number, row: number, x = 0, line = 0): number {
  return new Uint32Array(m.pixels.buffer)[(24 + row * 10 + line) * WIDTH + 32 + col * 8 + x];
}

describe('Osborne 1 banks', () => {
  it('reads the 4K ROM twice in ROM mode and loses writes to it', () => {
    const m = machine({ 0x123: [0x5A] });
    m.memory.writeByte(0x0123, 0x99);
    expect([m.memory.readByte(0x0123), m.memory.readByte(0x1123)]).toEqual([0x5A, 0x5A]);
    out(m, 1);
    expect(m.memory.readByte(0x0123)).toBe(0x00);
  });

  it('decodes only A1 and A0 of a bank port', () => {
    const m = machine();
    out(m, 0xFD);
    expect(m.memory.romMode).toBe(false);
    out(m, 0xFC);
    expect(m.memory.romMode).toBe(true);
  });

  it.each([0xC000, 0xF000, 0xFFFF])('BIT 9 puts the one-bit dim chip over RAM at %i', addr => {
    const m = machine();
    m.memory.writeByte(addr, 0x41);
    out(m, 2);
    m.memory.writeByte(addr, 0x00);
    expect(m.memory.readByte(addr)).toBe(0x7F);
    m.memory.writeByte(addr, 0x80);
    expect(m.memory.readByte(addr)).toBe(0xFF);
    out(m, 3);
    expect(m.memory.readByte(addr)).toBe(0x41);
  });

  it('leaves RAM below C000 alone with BIT 9 on', () => {
    const m = machine();
    out(m, 2);
    m.memory.writeByte(0xBFFF, 0x12);
    expect(m.memory.readByte(0xBFFF)).toBe(0x12);
  });
});

describe('Osborne 1 wait states', () => {
  /** What `run` costs when it starts in each of the four phases of a character. */
  const costs = (m: OsborneMachine, run: () => void): number[] => [0, 1, 2, 3].map(phase => {
    m.cpu.tStates = 4000 + phase;
    run();
    return m.cpu.tStates - 4000 - phase;
  });
  const mean = (a: number[]): number => a.reduce((x, y) => x + y) / a.length;

  it('makes an opcode fetch from RAM wait 188 ns on average', () => {
    const m = machine();
    // NOPs all through the RAM, 4 T each before waits.
    expect(mean(costs(m, () => { m.cpu.pc = 0x8000; m.cpu.step(); })) - 4).toBe(0.75);
  });

  it('makes other uses of RAM wait 375 ns on average', () => {
    const m = machine();
    expect(mean(costs(m, () => m.cpu.write8(0x8000, 0)))).toBe(1.5);
    expect(mean(costs(m, () => { m.cpu.read8(0x8000); }))).toBe(1.5);
  });

  it('makes only the first of a run of opcode fetches wait', () => {
    const m = machine();
    for (const cost of costs(m, () => { m.cpu.pc = 0x8000; for (let i = 0; i < 100; i++) m.cpu.step(); })) {
      expect(cost - 400).toBeLessThanOrEqual(2);
    }
  });

  it('does not make the ROM wait', () => {
    const m = machine();                                  // LD HL,(0000) is NOPs here
    expect(costs(m, () => { m.cpu.pc = 0x0000; m.cpu.step(); })).toEqual([4, 4, 4, 4]);
  });

  it('does not make an interrupt acknowledge wait', () => {
    const m = machine();
    out(m, 1);
    m.cpu.pc = 0x8000; m.cpu.sp = 0x9000;
    m.cpu.im = 2; m.cpu.i = 0xEF; m.cpu.iff1 = true;
    m.cpu.tStates = 4003;
    m.cpu.step();                                         // a fetch that waits 2 T
    m.cpu.tStates = 4000;
    m.ieeePia.write(1, 0x07); m.ieeePia.setCA1(true);
    m['serveInterrupts']();
    // 19 T, with the two pushes and two table reads in phases 3, 0, 0 and 0.
    expect(m.cpu.tStates).toBe(4000 + 19 + 2 + 1 + 1 + 1);
  });
});

describe('Osborne 1 RESET button', () => {
  it('is an NMI: it enters the ROM at 0066 and leaves the memory alone', () => {
    const m = machine();
    out(m, 1);
    m.memory.writeByte(0x0100, 0x77);
    m.cpu.pc = 0x8123; m.cpu.sp = 0x3000; m.cpu.iff1 = false;
    m.pressReset();
    expect([m.cpu.pc, m.memory.romMode]).toEqual([0x0066, true]);
    // The return address went to RAM, which was still in place below 4000.
    expect([...m.memory.getRam().subarray(0x2FFE, 0x3000)]).toEqual([0x23, 0x81]);
    expect(m.memory.getRam()[0x0100]).toBe(0x77);
  });
});

describe('Osborne 1 keyboard', () => {
  it('keeps ALPHA LOCK down until it is pushed again', () => {
    const m = machine();
    m.keyboard.alphaLock = true;
    m.services.input.releaseAll();
    m.reset();
    expect(m.memory.readByte(0x2280)).toBe(0xF7);
    m.keyboard.alphaLock = false;
    expect(m.memory.readByte(0x2280)).toBe(0xFF);
  });

  it('reads FF with no key down, on every row at once', () => {
    expect(machine().memory.readByte(0x22FF)).toBe(0xFF);
  });

  it('combines the rows whose address bits are set', () => {
    const m = machine();
    m.keyboard.setCell(1, 0, true);                       // 1
    m.keyboard.setCell(2, 7, true);                       // I
    expect(m.memory.readByte(0x2202)).toBe(0xFE);
    expect(m.memory.readByte(0x2204)).toBe(0x7F);
    expect(m.memory.readByte(0x2206)).toBe(0x7E);
    expect(m.memory.readByte(0x2201)).toBe(0xFF);
  });

  it.each([
    [':', 6, 4, true, false], ['*', 1, 7, true, false], ['=', 6, 7, false, false],
    ['"', 0, 6, true, false], ['_', 6, 2, true, false], ['{', 4, 7, false, true],
    ['a', 3, 0, false, false], ['\r', 0, 5, false, false], ['\x7F', 6, 3, true, true],
  ] as const)('types %j', (ch, row, bit, shift, ctrl) => {
    const m = machine();
    expect(m.services.input.charDown!(ch)).toBe(true);
    const want = new Uint8Array(8);
    want[row] |= 1 << bit;
    if (shift) want[0] |= 0x10;
    if (ctrl) want[0] |= 0x04;
    expect([...m.keyboard.rows]).toEqual([...want]);
  });

  it('drops the host SHIFT for a symbol the Osborne types without it', () => {
    const m = machine();
    const key = (code: string, k: string, shift: boolean) => ({ code, key: k, shift, ctrl: false, alt: false });
    m.services.input.keyDown(key('ShiftLeft', 'Shift', true));
    m.services.input.keyDown(key('Digit2', '\'', true));   // as on a German keyboard
    expect(m.memory.readByte(0x2201)).toBe(0xFF & ~0x40);
    m.services.input.keyUp(key('Digit2', '\'', true));
    expect(m.memory.readByte(0x2201)).toBe(0xFF & ~0x10);
  });

  it('sends control keys by position', () => {
    const m = machine();
    const c = { code: 'KeyC', key: 'c', shift: false, ctrl: true, alt: false };
    m.services.input.keyDown({ code: 'ControlLeft', key: 'Control', shift: false, ctrl: true, alt: false });
    m.services.input.keyDown(c);
    expect(m.memory.readByte(0x2201)).toBe(0xFB);
    expect(m.memory.readByte(0x2210)).toBe(0xFB);
  });
});

describe('Osborne 1 video', () => {
  it('runs 260 lines of 256 T-states at 60 Hz', () => {
    const m = machine();
    expect(m.tStatesPerFrame).toBe(66560);
    expect(m.refreshHz).toBeCloseTo(60, 6);
  });

  it.each([
    [0xEA, 0, 0], [0xEC, 1, 0], [0xE8, 0, 1], [0xB2, 100, 0], [0xB2, 0, 28],
  ])('port A = %i shows page column %i in window column %i', (portA, page, col) => {
    const m = machine();
    scroll(m, portA);
    m.memory.writeByte(0xF000 + page, 0x41);
    m.tick();
    expect(dot(m, col, 0)).toBe(OSB_INK);
    expect(dot(m, col, 0, 1)).toBe(OSB_PAPER);
  });

  it('wraps from page row 31 to row 0', () => {
    const m = machine();
    scroll(m, 0xEA, 20);
    m.memory.writeByte(0xF000, 0x41);
    m.memory.writeByte(0xF000 + 31 * 128, 0x41);
    m.tick();
    expect([dot(m, 0, 11), dot(m, 0, 12), dot(m, 0, 13)]).toEqual([OSB_INK, OSB_INK, OSB_PAPER]);
  });

  it('underlines the full width of the last line for bit 7, and leaves the character alone', () => {
    const m = machine();
    scroll(m, 0xEA);
    m.memory.writeByte(0xF000, 0xC1);
    m.tick();
    expect(Array.from({ length: 8 }, (_, x) => dot(m, 0, 0, x, 9))).toEqual(Array(8).fill(OSB_INK));
    expect([dot(m, 0, 0), dot(m, 0, 0, 1), dot(m, 0, 0, 0, 8), dot(m, 1, 0, 0, 9)])
      .toEqual([OSB_INK, OSB_PAPER, OSB_PAPER, OSB_PAPER]);
  });

  it('draws a cell dim when its dim bit is 0', () => {
    const m = machine();
    scroll(m, 0xEA);
    m.memory.writeByte(0xF000, 0x41);
    m.memory.writeByte(0xF001, 0x41);
    out(m, 2);
    m.memory.writeByte(0xF001, 0x00);
    m.tick();
    expect([dot(m, 0, 0), dot(m, 1, 0)]).toEqual([OSB_INK, OSB_DIM_INK]);
  });

  it('reads the window as text', () => {
    const m = machine();
    scroll(m, 0xEC, 1);
    [...'xHello'].forEach((c, i) => m.memory.writeByte(0xF080 + i, c.charCodeAt(0) | (i === 1 ? 0x80 : 0)));
    expect(m.ocrScreenForMcp()).toBe('[52x24]\nHello');
  });

  it('reads all 128 columns of the page, wherever the window is', () => {
    const m = machine();
    scroll(m, 0xB2, 3);
    [...'left'].forEach((c, i) => m.memory.writeByte(0xF000 + i, c.charCodeAt(0)));
    [...'right'].forEach((c, i) => m.memory.writeByte(0xF07B + i, c.charCodeAt(0)));
    m.memory.writeByte(0xFFFF, 0x21);
    const rows = m.ocrScreenForMcp('128x32').split('\n');
    expect(rows[0]).toBe('[128x32]');
    expect(rows[1]).toBe('left' + ' '.repeat(119) + 'right');
    expect(rows).toHaveLength(33);
    expect(rows[32]).toBe(' '.repeat(127) + '!');
  });
});

describe('Osborne 1 interrupts', () => {
  const IDLE = [0x18, 0xFE];                              // JR $
  /** LD SP,3000 / LD A,EF / LD I,A / IM 2 / OUT (1) / EI / JR $ */
  const START = [0x31, 0x00, 0x30, 0x3E, 0xEF, 0xED, 0x47, 0xED, 0x5E, 0xD3, 0x01, 0xFB, ...IDLE];

  /** In RAM mode at the idle loop, with a handler address for each vector. */
  function waiting(): OsborneMachine {
    const m = machine({ 0: [0xC3, 0x00, 0x40], 0x200: IDLE, 0x208: IDLE, 0x20C: IDLE });
    m.memory.getRam().set(START, 0x4000);
    const table = m.memory.getRam();
    [[0xF0, 0x00], [0xF8, 0x08], [0xFC, 0x0C]].forEach(([v, lo]) => { table[0xEF00 + v] = lo; table[0xEF01 + v] = 0x02; });
    m.tick();
    expect(m.cpu.pc).toBe(0x400C);
    return m;
  }
  const raise = {
    ieee: (m: OsborneMachine) => { m.ieeePia.write(1, 0x07); m.ieeePia.setCA1(true); },
    video: (m: OsborneMachine) => { m.videoPia.write(1, 0x07); m.videoPia.setCA1(false); m.videoPia.setCA1(true); },
    acia: (m: OsborneMachine) => { m.acia.write(0, 0x03); m.acia.write(0, 0x35); },
  };

  it.each([
    [['ieee'], 0x200], [['video'], 0x208], [['acia'], 0x20C],
    [['video', 'acia'], 0x208], [['ieee', 'video', 'acia'], 0x200],
  ] as [(keyof typeof raise)[], number][])('%j goes to the handler at %i', (sources, handler) => {
    const m = waiting();
    for (const s of sources) raise[s](m);
    m.tick();
    expect(m.cpu.pc).toBe(handler);
  });

  it('pushes the return address in RAM mode, then runs the handler from ROM', () => {
    const m = waiting();
    raise.video(m);
    m.tick();
    // 2FFE is RAM in RAM mode; in ROM mode it is I/O space and the push is lost.
    expect([...m.memory.getRam().subarray(0x2FFE, 0x3000)]).toEqual([0x0C, 0x40]);
    expect(m.memory.romMode).toBe(true);
  });

  it('interrupts once a frame at the start of the vertical blank', () => {
    const m = waiting();
    // Handler: INC (HL) / LD A,(2C00) clears the flag / EI / RET, in ROM.
    const rom = m.memory.getRom();
    rom.set([0x34, 0x3A, 0x00, 0x2C, 0xFB, 0xC9], 0x208);
    m.cpu.hl = 0x5000;
    m.cpu.sp = 0x7000;
    m.videoPia.write(1, 0x07);
    m.videoPia.read(0);
    for (let i = 0; i < 10; i++) m.tick();
    expect(m.memory.getRam()[0x5000]).toBe(10);
  });
});

describe('Osborne 1 disk controller', () => {
  it('always reports ready, with no disk in', () => {
    expect(machine().memory.readByte(0x2100) & 0x80).toBe(0);
  });

  it('selects drive A with PB6 and drive B with PB7', () => {
    const m = machine();
    scroll(m, 0xEB, 0x80);
    expect([m.fdc.driveSelected, m.fdc.currentDrive]).toEqual([true, 1]);
    scroll(m, 0xEB, 0x40);
    expect([m.fdc.driveSelected, m.fdc.currentDrive]).toEqual([true, 0]);
    scroll(m, 0xEB, 0x00);
    expect(m.fdc.driveSelected).toBe(false);
  });

  it('is in single density while PA0 is high, as it is at power-on', () => {
    const m = machine();
    expect(m.fdc.singleDensity).toBe(true);
    scroll(m, 0xEA);
    expect(m.fdc.singleDensity).toBe(false);
    scroll(m, 0xEB);
    expect(m.fdc.singleDensity).toBe(true);
  });

  it('shows the index hole once a turn, at 300 rpm', async () => {
    const m = machine();
    await m.services.media.mount(new Uint8Array(102400), 'work.img', 'a');
    scroll(m, 0xEB, 0x40);
    m.fdc.writeCommand(0x00);                             // RESTORE, for a Type I status
    while (m.fdc.readStatus() & 0x01);
    const starts: number[] = [];
    let last = true;
    for (let t = 0; t < 4_000_000; t += 1000) {
      m.cpu.tStates = t;
      const index = (m.fdc.readStatus() & 0x02) !== 0;
      if (index && !last) starts.push(t);
      last = index;
    }
    expect(starts).toHaveLength(5);
    // 200 ms is 798,720 T-states, sampled here every 1000.
    for (let i = 1; i < starts.length; i++) expect(Math.abs(starts[i] - starts[i - 1] - 798_720)).toBeLessThan(1001);
  });

  it('cannot leave single density without the double-density board', () => {
    const m = machine();
    scroll(m, 0xEA);
    m.setDoubleDensity(false);
    expect(m.fdc.singleDensity).toBe(true);
    scroll(m, 0xEB); scroll(m, 0xEA);
    expect(m.fdc.singleDensity).toBe(true);
    m.setDoubleDensity(true);                             // PA0 still asks for double
    expect(m.fdc.singleDensity).toBe(false);
  });

  it.each([
    [102400, 10, 256, 'fm'], [204800, 5, 1024, 'mfm'],
  ])('lays out a bare image of %i bytes', async (size, sectors, bytes, encoding) => {
    const m = machine();
    const data = new Uint8Array(size);
    data[size - 1] = 0x77;
    data[bytes] = 0x22;
    expect(await m.services.media.mount(data, 'work.img', 'b')).toMatchObject({ ok: true, target: 'b' });
    const image = m.services.disks.image('b')!;
    expect([image.tracks.length, image.numSides]).toEqual([40, 1]);
    const first = image.tracks[0][0]!, last = image.tracks[39][0]!;
    expect(first.encoding).toBe(encoding);
    expect(first.sectors.map(s => s.r)).toEqual(Array.from({ length: sectors }, (_, i) => i + 1));
    expect(first.sectors[1].data[0]).toBe(0x22);
    expect(last.sectors[sectors - 1].data[bytes - 1]).toBe(0x77);
  });

  it('refuses an image of any other size', async () => {
    const m = machine();
    const r = await m.services.media.mount(new Uint8Array(102401), 'odd.img');
    expect(r.ok).toBe(false);
    expect(m.services.disks.drives[0].loaded).toBe(false);
  });
});
