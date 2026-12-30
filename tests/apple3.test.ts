/**
 * Apple III board, against the Level 2 Service Reference Manual's account of
 * the registers and the SOS 1.3 source's use of them. The programs here are put
 * in RAM: no ROM is needed.
 */
import { describe, expect, it } from 'vitest';
import { Apple3Machine } from '@/machines/apple3/apple3-machine.ts';
import { APPLE3_TICKS_PER_FRAME, APPLE3_TICKS_PER_LINE } from '@/machines/apple3/constants.ts';
import { parseApple2Media } from '@/media/floppy/apple2-media.ts';

const ENV = 0xFFDF, ZP = 0xFFD0, BANK = 0xFFEF;
/** 2 MHz, I/O and video on, no protection, normal stack, no ROM. */
const NATIVE_RAM = 0x74;

function machine(ram: 128 | 256 | 512 = 256): Apple3Machine {
  const m = new Apple3Machine('apple3', null);
  m.fit({ ram, drives: 4 });
  m.reset();
  m.memory.writeByte(0xFFD3, 0xFF);
  m.memory.writeByte(ENV, NATIVE_RAM);
  m.memory.writeByte(0xFFD2, 0xFF);
  m.memory.writeByte(ZP, 0);
  m.memory.writeByte(0xFFE3, 0x0F);
  m.memory.writeByte(BANK, 0);
  return m;
}

/** Put code at $A000 and run `steps` instructions of it. */
function run(m: Apple3Machine, code: number[], steps: number): void {
  code.forEach((b, i) => m.memory.writeByte(0xA000 + i, b));
  m.cpu.pc = 0xA000;
  for (let i = 0; i < steps; i++) m.stepInstruction();
}
const userBank = (m: Apple3Machine, n: number): Uint8Array => m.memory.ram.subarray(n * 0x8000, (n + 1) * 0x8000);
const systemBank = (m: Apple3Machine): Uint8Array => m.memory.ram.subarray(m.memory.ram.length - 0x8000);

describe('Apple III memory map', () => {
  it('has 3, 7 or 15 user banks beside the system bank', () => {
    expect([128, 256, 512].map(k => machine(k as 128).memory.banks)).toEqual([3, 7, 15]);
  });

  it('switches $2000-$9FFF and nothing either side of it', () => {
    const m = machine();
    for (const a of [0x1FFF, 0x2000, 0x9FFF, 0xA000]) m.memory.writeByte(a, 0x11);
    m.memory.writeByte(BANK, 3);
    for (const a of [0x2000, 0x9FFF]) m.memory.writeByte(a, 0x33);
    expect([0x1FFF, 0x2000, 0x9FFF, 0xA000].map(a => m.memory.readByte(a))).toEqual([0x11, 0x33, 0x33, 0x11]);
    expect([userBank(m, 3)[0], userBank(m, 3)[0x7FFF]]).toEqual([0x33, 0x33]);
    expect([userBank(m, 0)[0], userBank(m, 0)[0x7FFF]]).toEqual([0x11, 0x11]);
    expect([systemBank(m)[0x1FFF], systemBank(m)[0x2000]]).toEqual([0x11, 0x11]);
  });

  it('keeps nothing in a bank that is not fitted, which is how SOS counts them', () => {
    const m = machine(128);
    // SOS 1.1 stores a zero at $2000 of bank 6, 5, 4... until one reads back.
    let bank = 7;
    do {
      m.memory.writeByte(BANK, --bank);
      m.memory.writeByte(0x2000, 0);
    } while (m.memory.readByte(0x2000) !== 0);
    expect(bank).toBe(2);
  });

  it('does not let a write to a missing bank reach one that is there', () => {
    const m = machine(128);
    m.memory.writeByte(BANK, 0);
    m.memory.writeByte(0x9FFF, 0x11);
    m.memory.writeByte(BANK, 3);
    m.memory.writeByte(0x9FFF, 0x22);
    expect(Array.from(m.memory.ram).filter(b => b === 0x22)).toEqual([]);
  });

  it('moves the zero page, and the stack with it only when the alternate stack is on', () => {
    const m = machine();
    m.memory.writeByte(ZP, 0x1A);
    m.memory.writeByte(0x0005, 0xAA);
    expect(m.memory.readByte(0x1A05)).toBe(0xAA);
    m.memory.writeByte(0x0105, 0xBB);
    expect(systemBank(m)[0x0105]).toBe(0xBB);
    m.memory.writeByte(ENV, NATIVE_RAM & ~0x04);
    m.memory.writeByte(0x0105, 0xCC);
    expect(systemBank(m)[0x1B05]).toBe(0xCC);
    expect(systemBank(m)[0x0105]).toBe(0xBB);
  });

  it('reads ROM at $F000 while it is on, and writes to the RAM under it', () => {
    const m = machine();
    m.loadROM(new Uint8Array(0x1000).fill(0x5A));
    m.memory.writeByte(ENV, NATIVE_RAM | 0x01);
    m.memory.writeByte(0xF123, 0x77);
    expect(m.memory.readByte(0xF123)).toBe(0x5A);
    m.memory.writeByte(ENV, NATIVE_RAM);
    expect(m.memory.readByte(0xF123)).toBe(0x77);
  });

  it('protects $C000-$FFFF but not the VIAs, or it could never be undone', () => {
    const m = machine();
    m.memory.writeByte(0xD000, 1);
    m.memory.writeByte(ENV, NATIVE_RAM | 0x08);
    m.memory.writeByte(0xD000, 2);
    m.memory.writeByte(0xBFFF, 2);
    expect([m.memory.readByte(0xD000), m.memory.readByte(0xBFFF)]).toEqual([1, 2]);
    m.memory.writeByte(ENV, NATIVE_RAM);
    m.memory.writeByte(0xD000, 3);
    expect(m.memory.readByte(0xD000)).toBe(3);
  });

  it('has RAM at $C500-$C7FF with I/O on, and everywhere with it off', () => {
    const m = machine();
    m.memory.writeByte(ENV, NATIVE_RAM & ~0x40);
    for (const a of [0xC030, 0xC100, 0xC500, 0xC7FF, 0xC800]) m.memory.writeByte(a, 0x42);
    m.memory.writeByte(ENV, NATIVE_RAM);
    expect([0xC100, 0xC500, 0xC7FF, 0xC800].map(a => m.memory.readByte(a))).toEqual([0xFF, 0x42, 0x42, 0xFF]);
    m.memory.writeByte(ENV, NATIVE_RAM & ~0x40);
    expect(m.memory.readByte(0xC030)).toBe(0x42);
  });
});

describe('Apple III enhanced indirect addressing', () => {
  /** A pointer to `addr` at $00 of zero page $1A, with its X byte. */
  function pointed(addr: number, xByte: number): Apple3Machine {
    const m = machine();
    m.memory.writeByte(ZP, 0x1A);
    m.memory.writeByte(0x0000, addr & 0xFF);
    m.memory.writeByte(0x0001, addr >> 8);
    m.memory.writeByte(0x1601, xByte);     // $1A01 XOR $0C00
    return m;
  }

  it('reaches bank n in the low half of the 64K and n+1 in the high half', () => {
    const low = pointed(0x1234, 0x82);
    userBank(low, 2)[0x1234] = 0xA1;
    run(low, [0xA0, 0x00, 0xB1, 0x00], 2);         // LDY #0; LDA ($00),Y
    expect(low.cpu.a).toBe(0xA1);
    const high = pointed(0x9234, 0x82);
    userBank(high, 3)[0x1234] = 0xA2;
    run(high, [0xA0, 0x00, 0xB1, 0x00], 2);
    expect(high.cpu.a).toBe(0xA2);
  });

  it('indexes across the boundary between the two banks', () => {
    const m = pointed(0x7FFF, 0x81);
    userBank(m, 2)[0] = 0x5C;
    run(m, [0xA0, 0x01, 0xB1, 0x00], 2);
    expect(m.cpu.a).toBe(0x5C);
  });

  it('finds nothing past the last bank', () => {
    const m = pointed(0x8000, 0x86);               // bank 7 of a 256K machine
    run(m, [0xA9, 0x77, 0xA0, 0x00, 0x91, 0x00, 0xB1, 0x00], 4);
    expect(m.cpu.a).toBe(0xFF);
    expect(Array.from(m.memory.ram.subarray(0, m.memory.system)).filter(b => b === 0x77)).toEqual([]);
  });

  it('works for (zp,X) and for stores', () => {
    const m = pointed(0x4000, 0x84);
    run(m, [0xA9, 0x99, 0xA2, 0x04, 0x81, 0xFC], 3);   // LDA #$99; LDX #4; STA ($FC,X)
    expect(userBank(m, 4)[0x4000]).toBe(0x99);
    expect(userBank(m, 0)[0x2000]).toBe(0);
  });

  it('is off for an X byte with bit 7 clear, and outside zero pages $18-$1F', () => {
    const plain = pointed(0x2000, 0x02);
    userBank(plain, 0)[0] = 0x31;
    run(plain, [0xA0, 0x00, 0xB1, 0x00], 2);
    expect(plain.cpu.a).toBe(0x31);
    const m = machine();
    m.memory.writeByte(ZP, 0x17);
    m.memory.writeByte(0x0000, 0x00);
    m.memory.writeByte(0x0001, 0x20);
    m.memory.writeByte(0x1B01, 0x82);
    userBank(m, 0)[0] = 0x32;
    run(m, [0xA0, 0x00, 0xB1, 0x00], 2);
    expect(m.cpu.a).toBe(0x32);
  });

  it('applies to that one access: the next instruction is fetched as usual', () => {
    const m = pointed(0x3000, 0x83);
    userBank(m, 3)[0x3000] = 0x71;
    userBank(m, 0)[0x1000] = 0x72;
    run(m, [0xA0, 0x00, 0xB1, 0x00, 0xAA, 0xAD, 0x00, 0x30], 4);   // LDY #0; LDA ($00),Y; TAX; LDA $3000
    expect([m.cpu.x, m.cpu.a]).toEqual([0x71, 0x72]);
  });

  it('$8F reaches the RAM under the I/O and the VIAs', () => {
    const m = pointed(0xFFDF, 0x8F);
    run(m, [0xA9, 0x66, 0xA0, 0x00, 0x91, 0x00], 3);
    expect(systemBank(m)[0x7FDF]).toBe(0x66);
    expect(m.memory.env).toBe(NATIVE_RAM);
  });
});

describe('Apple III clock', () => {
  /** CPU cycles in the frame after this one, from a string of two-cycle NOPs. */
  function cyclesPerFrame(env: number): number {
    const m = machine();
    m.memory.writeByte(ENV, env);
    for (let a = 0xA000; a < 0xBFFD; a++) m.memory.writeByte(a, 0xEA);
    [0x4C, 0x00, 0xA0].forEach((b, i) => m.memory.writeByte(0xBFFD + i, b));   // JMP $A000
    m.cpu.pc = 0xA000;
    m.tick();
    let cycles = 0;
    m.onTrap = (pc) => { cycles += pc === 0xBFFD ? 3 : 2; return false; };
    m.tick();
    return cycles;
  }

  it('gives the CPU every other tick in 1 MHz mode', () => {
    expect(Math.abs(cyclesPerFrame(NATIVE_RAM | 0x80) - APPLE3_TICKS_PER_FRAME / 2)).toBeLessThanOrEqual(3);
  });

  it('takes 40 cycles from each displayed line in 2 MHz mode', () => {
    // 192 lines of 90 and 70 of 130.
    expect(Math.abs(cyclesPerFrame(NATIVE_RAM) - 26_380)).toBeLessThanOrEqual(3);
  });

  it('takes none with the video off', () => {
    expect(Math.abs(cyclesPerFrame(NATIVE_RAM & ~0x20) - APPLE3_TICKS_PER_FRAME)).toBeLessThanOrEqual(3);
  });
});

describe('Apple III interrupts', () => {
  /** An endless loop with interrupts on, and a handler that counts in $1000. */
  function looping(): Apple3Machine {
    const m = machine();
    const put = (at: number, bytes: number[]): void => bytes.forEach((b, i) => m.memory.writeByte(at + i, b));
    put(0xA000, [0x58, 0x4C, 0x01, 0xA0]);
    put(0xA100, [0xEE, 0x00, 0x10, 0xA9, 0x7F, 0x8D, 0xED, 0xFF, 0x40]);   // INC $1000; clear the E-VIA's flags; RTI
    put(0xFFFE, [0x00, 0xA1]);
    put(0xFFFA, [0x00, 0xA1]);
    m.cpu.pc = 0xA000;
    return m;
  }

  it('raises one for each edge of vertical blanking', () => {
    const m = looping();
    m.memory.writeByte(0xFFEC, 0x63);              // SOS's setting: CB1 falling, CB2 rising
    m.memory.writeByte(0xFFEE, 0x98);
    m.tick();                                      // blanking starts on line 192
    expect(m.memory.readByte(0x1000)).toBe(1);
    m.tick();                                      // and ends as the next frame opens
    expect(m.memory.readByte(0x1000)).toBe(3);
  });

  it('counts displayed lines with the E-VIA timer 2', () => {
    const m = looping();
    m.memory.writeByte(0xFFEB, 0x20);
    m.memory.writeByte(0xFFEE, 0xA0);
    m.memory.writeByte(0xFFE8, 0x1F);
    m.memory.writeByte(0xFFE9, 0x00);
    m.beamTarget = { frame: 0, t: 31 * APPLE3_TICKS_PER_LINE + 40 };
    m.tick();
    expect(m.memory.readByte(0x1000)).toBe(0);     // 31 lines have passed zero to the last count
    m.beamTarget = { frame: 0, t: 32 * APPLE3_TICKS_PER_LINE };
    m.tick();
    expect(m.memory.readByte(0x1000)).toBe(1);
  });

  it('shows the CPU line on E-VIA port A bit 7, low while asserted', () => {
    const m = machine();
    run(m, [0x78, 0xEA, 0xEA], 1);
    expect(m.memory.readByte(BANK) & 0x80).toBe(0x80);
    m.memory.writeByte(0xFFEE, 0x81);
    m.keyboard.press('KeyA', true);
    m.stepInstruction();
    expect(m.memory.readByte(BANK) & 0x80).toBe(0);
  });

  it('lets RESET alone through as an NMI only while the environment allows it', () => {
    const m = looping();
    m.memory.writeByte(ENV, NATIVE_RAM & ~0x10);
    m.pressResetKey(false);
    m.tick();
    expect(m.memory.readByte(0x1000)).toBe(0);
    m.memory.writeByte(ENV, NATIVE_RAM);
    m.pressResetKey(false);
    m.tick();
    expect(m.memory.readByte(0x1000)).toBe(1);
  });

  it('CONTROL-RESET puts the power-on map back: ROM on, 1 MHz', () => {
    const m = machine();
    m.pressResetKey(true);
    expect(m.memory.readByte(ENV)).toBe(0xFF);
  });
});

describe('Apple III keyboard', () => {
  it('gives letters as capitals, and says at $C008 what SHIFT was doing', () => {
    const m = machine();
    m.keyboard.typeChar('a', true);
    expect(m.memory.readByte(0xC000)).toBe(0xC1);
    expect(m.memory.readByte(0xC008) & 0x03).toBe(0x01);
    m.keyboard.typeChar('a', false);
    m.keyboard.typeChar('A', true);
    expect(m.memory.readByte(0xC000)).toBe(0xC1);
    expect(m.memory.readByte(0xC008) & 0x03).toBe(0x03);
    m.memory.readByte(0xC010);
    expect(m.memory.readByte(0xC000)).toBe(0x41);
  });

  it('marks the keys that are not characters in bit 7 of $C008', () => {
    const m = machine();
    m.keyboard.press('ArrowUp', true);
    expect([m.memory.readByte(0xC000), m.memory.readByte(0xC008) & 0x80]).toEqual([0x8B, 0x80]);
    m.keyboard.press('Enter', true);
    expect([m.memory.readByte(0xC000), m.memory.readByte(0xC008) & 0x80]).toEqual([0x8D, 0]);
  });

  it('repeats a held key after half a second, ten times a second', () => {
    const m = machine();
    let keys = 0;
    const { onKey } = m.keyboard;
    m.keyboard.onKey = () => { keys++; onKey(); };
    m.keyboard.press('KeyA', true);
    for (let i = 0; i < 29; i++) m.keyboard.tick();
    expect(keys).toBe(1);
    m.keyboard.tick();
    expect(keys).toBe(2);
    for (let i = 0; i < 60; i++) m.keyboard.tick();
    expect(keys).toBe(12);
  });
});

describe('Apple III drives', () => {
  it('selects each external drive by its pair of switches', () => {
    const m = machine();
    for (let unit = 0; unit < 4; unit++) m.disk.insertDisk(parseApple2Media(new Uint8Array(143_360), 'blank.dsk'), unit);
    const read = (a: number): void => { m.memory.readByte(a); };
    read(0xC0E9);
    expect([m.disk.currentDriveIndex, m.disk.motorOn]).toEqual([0, true]);
    read(0xC0EB);
    expect(m.disk.motorOn).toBe(false);                 // none chosen on the cable
    read(0xC0D1); read(0xC0D2);
    expect([m.disk.currentDriveIndex, m.disk.motorOn]).toEqual([1, true]);
    read(0xC0D0); read(0xC0D3);
    expect([m.disk.currentDriveIndex, m.disk.motorOn]).toEqual([2, true]);
    read(0xC0D1);
    expect([m.disk.currentDriveIndex, m.disk.motorOn]).toEqual([3, true]);
    read(0xC0EA);
    expect([m.disk.currentDriveIndex, m.disk.motorOn]).toEqual([0, true]);
    read(0xC0D5);
    expect(m.disk.motorOn).toBe(false);
  });
});

describe('Apple III clock chip at power-on', () => {
  it('has the year where SOS keeps it, in the last two latches', () => {
    // SOS writes year OR $CC to register $E and (year / 4) OR $CC to $F, and
    // reads it as (($F) * 4 + 3) AND ($E). 1987 is BCD $87.
    const m = new Apple3Machine('apple3', null);
    m.hostTime = () => new Date(1987, 0, 2, 3, 4, 5);
    m.reset();
    const e = m.clock.peek(0x0E), f = m.clock.peek(0x0F);
    expect([e, f]).toEqual([0xCF, 0xED]);
    expect(((f << 2) | 3) & e & 0xFF).toBe(0x87);
  });
});

describe('Apple III turbo while loading', () => {
  const settings = (turbo: boolean): never => ({
    get: (key: string, fallback: unknown) => (key === 'tape-turbo-load' ? turbo : fallback),
  }) as never;
  /** A machine in a loop at $A000: `code`, then a jump back to it. */
  function looping(turbo: boolean, code: number[]): Apple3Machine {
    const m = machine();
    m.applySettings(settings(turbo));
    m.disk.insertDisk(parseApple2Media(new Uint8Array(143360), 'blank.dsk'), 0);
    m.disk.read(0x09);                             // motor on
    [...code, 0x4C, 0x00, 0xA0].forEach((b, i) => m.memory.writeByte(0xA000 + i, b));
    m.cpu.pc = 0xA000;
    return m;
  }
  const READ_DISK = [0xAD, 0xEC, 0xC0];            // LDA $C0EC
  const READ_KEYS = [0xAD, 0x00, 0xC0];            // LDA $C000
  const frames = (m: Apple3Machine, n: number): void => { for (let i = 0; i < n; i++) m.tick(); };

  it('is on while a disk is being read, and only with the setting on', () => {
    const empty = looping(true, READ_DISK);
    empty.disk.ejectDisk(0);
    const on = looping(true, READ_DISK), off = looping(false, READ_DISK), idle = looping(true, READ_KEYS);
    for (const m of [on, off, idle, empty]) frames(m, 2);
    expect([on, off, idle, empty].map(m => m.loadTurbo.active)).toEqual([true, false, false, false]);
  });

  it('lets go 25 frames after the last read, or at once when it is turned off', () => {
    const m = looping(true, READ_DISK);
    frames(m, 2);
    m.memory.writeByte(0xA002, 0xA0);              // LDA $A0EC: RAM
    frames(m, 24);
    expect(m.loadTurbo.active).toBe(true);
    frames(m, 2);
    expect(m.loadTurbo.active).toBe(false);
    m.memory.writeByte(0xA002, 0xC0);
    frames(m, 2);
    m.applySettings(settings(false));
    expect(m.loadTurbo.active).toBe(false);
  });

  it('does not repeat a key that is held down', () => {
    // Each repeat is another falling edge on CA2, so count what onKey is told.
    const count = (code: number[]): number => {
      const m = looping(true, code);
      frames(m, 2);
      let keys = 0;
      m.keyboard.onKey = () => { keys++; };
      m.keyboard.press('KeyA', true);
      frames(m, 60);
      return keys;
    };
    expect(count(READ_DISK)).toBe(1);
    expect(count(READ_KEYS)).toBeGreaterThan(1);
  });

  it('leaves the clock chip on real time', () => {
    const m = looping(true, READ_DISK);
    let host = new Date(1985, 0, 1, 12, 0, 0).getTime();
    m.hostTime = () => new Date(host);
    m.reset();
    m.disk.read(0x09);
    [...READ_DISK, 0x4C, 0x00, 0xA0].forEach((b, i) => m.memory.writeByte(0xA000 + i, b));
    m.memory.writeByte(0xFFD3, 0xFF);
    m.memory.writeByte(ENV, NATIVE_RAM);
    m.cpu.pc = 0xA000;
    // Ten seconds of the machine's time in two of the host's.
    for (let i = 0; i < 600; i++) { host += 2000 / 600; m.tick(); }
    expect(m.clock.getTime().sec).toBeGreaterThanOrEqual(1);
    expect(m.clock.getTime().sec).toBeLessThanOrEqual(2);
  });
});
