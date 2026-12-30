/**
 * What the BBC Micro and the Electron share (`src/machines/shared/acorn/`),
 * where the two used to differ and one of them was wrong.
 *
 *  - WD1770 datasheet: /MR low resets the controller. It is not wired to the
 *    drive, so the head stays on the track it was on.
 *  - BBC Micro keyboard: with the hardware's scan switched off (IC32 output 3
 *    low), a program puts a key number on System VIA PA0-PA6 and reads PA7. The
 *    VIA's sixteen registers repeat through &FE40-&FE5F.
 *  - SHIFT+BREAK holds SHIFT only until the OS has looked at it.
 *  - SHIFT is a key like any other: the OS waits for it at the foot of a page and
 *    games read it. A PC's symbols are shifted differently, so a typed character
 *    brings the Acorn's own shift.
 */

import { describe, it, expect } from 'vitest';
import { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import { ElectronMachine } from '@/machines/electron/electron-machine.ts';
import { createFrameIndicators } from '@/machines/machine.ts';
import { blankSsd, serializeSsd } from '@/media/floppy/ssd.ts';

const BUSY = 0x01;
const DRQ = 0x02;
const SEEK = 0x10;

/** A system ROM that runs NOPs for ever: each is 2 cycles. */
function nopRom(vectors: number): Uint8Array {
  const rom = new Uint8Array(0x8000).fill(0xEA);
  for (let v = 0x3FFA; v < 0x4000; v += 2) { rom[vectors + v] = 0x00; rom[vectors + v + 1] = 0xC0; }
  return rom;
}

function bbc(): BbcMachine {
  const m = new BbcMachine('bbc-b', null);
  m.loadROM(nopRom(0));                                  // the OS is the first 16K
  m.reset();
  return m;
}

function electron(): ElectronMachine {
  const m = new ElectronMachine('electron', null);
  m.loadROM(nopRom(0x4000));                             // the OS is the second 16K
  m.setExpansions(false, true, true);
  m.reset();
  return m;
}

const disc = (): Uint8Array => serializeSsd(blankSsd(80, false), false);

describe('the WD1770 interface', () => {
  const boards = [
    { name: 'BBC 1770 DFS', make: bbc, latch: 0xFE80, regs: 0xFE84, fdc: (m: BbcMachine | ElectronMachine) => (m as BbcMachine).fdc1770 },
    { name: 'Electron Plus 3', make: electron, latch: 0xFCC0, regs: 0xFCC4, fdc: (m: BbcMachine | ElectronMachine) => (m as ElectronMachine).plus3 },
  ];
  for (const { name, make, latch, regs, fdc } of boards) {
    it(`${name}: resetting the controller leaves the drive head where it is`, () => {
      const m = make();
      const f = fdc(m);
      f.write(latch, 0x21);                              // drive 0, out of reset
      f.write(regs + 3, 20);
      f.write(regs, SEEK);
      for (let ms = 0; ms < 2000 && f.fdc.isExecuting; ms++) f.tick(1000);
      expect(f.getUnitTrack(0)).toBe(20);
      f.write(latch, 0x01);                              // /MR low
      f.write(latch, 0x21);
      expect(f.getUnitTrack(0)).toBe(20);
      m.destroy();
    });
  }
});

describe('BBC keyboard', () => {
  /** Switch the hardware's own scan on or off, as the OS does through IC32. */
  const autoScan = (m: BbcMachine, on: boolean): void => m.memory.writeByte(0xFE40, on ? 0x0B : 0x03);

  function scanning(): BbcMachine {
    const m = bbc();
    m.memory.writeByte(0xFE42, 0x0F);                    // DDRB: PB0-PB3 drive IC32
    m.memory.writeByte(0xFE43, 0x7F);                    // DDRA: PA7 is the input
    return m;
  }

  it('lights KEY when the program looks at a key, and not for the hardware scan', () => {
    const m = scanning();
    const { probe } = m.services;
    const out = createFrameIndicators();

    autoScan(m, true);
    m.memory.readByte(0xFE4F);
    probe.sample(out);
    expect(out.keyboard).toBe(0);

    autoScan(m, false);
    m.memory.writeByte(0xFE4F, 0x41);
    m.memory.readByte(0xFE4F);
    probe.sample(out);
    expect(out.keyboard).toBeGreaterThan(0);

    probe.frameTick(out);                                // a frame with no reads goes dark again
    probe.sample(out);
    expect(out.keyboard).toBe(0);
    m.destroy();
  });

  it('reads the same key through the repeat of the VIA at &FE50', () => {
    const m = scanning();
    autoScan(m, false);
    m.memory.writeByte(0xFE4F, 0x41);                    // key &41 (A): column 1, row 4
    expect(m.memory.readByte(0xFE5F) & 0x80).toBe(0);
    m.keyboard.setCell(1, 4, true);
    expect(m.memory.readByte(0xFE5F) & 0x80).toBe(0x80);
    m.destroy();
  });
});

describe('SHIFT+BREAK', () => {
  it('lets go of SHIFT when the machine is reset while it is still held', async () => {
    const b = bbc();
    await b.services.media.mount(disc(), 'boot.ssd', 'a');
    expect(b.keyboard.isPressed(0, 0)).toBe(true);
    b.reset();
    expect(b.keyboard.isPressed(0, 0)).toBe(false);
    b.destroy();

    const e = electron();
    await e.services.media.mount(disc(), 'boot.ssd', 'a');
    expect(e.keyboard.isPressed(13, 3)).toBe(true);
    e.reset();
    expect(e.keyboard.isPressed(13, 3)).toBe(false);
    e.destroy();
  });
});

describe("the debugger's step", () => {
  const boards = [
    { name: 'BBC', make: bbc, latch: 0xFE80, regs: 0xFE84, fdc: (m: BbcMachine | ElectronMachine) => (m as BbcMachine).fdc1770 },
    { name: 'Electron', make: electron, latch: 0xFCC0, regs: 0xFCC4, fdc: (m: BbcMachine | ElectronMachine) => (m as ElectronMachine).plus3 },
  ];
  for (const { name, make, latch, regs, fdc } of boards) {
    it(`${name}: runs the disc controller for the instruction's cycles`, () => {
      const m = make();
      fdc(m).insertDisk(blankSsd(80, false), 0);
      m.memory.writeByte(latch, 0x29);                   // drive 0, single density, out of reset
      m.memory.writeByte(regs + 2, 0);
      m.memory.writeByte(regs, 0x80);                    // READ SECTOR
      m.memory.readByte(regs + 3);                       // take the first byte
      expect(m.memory.readByte(regs) & (BUSY | DRQ)).toBe(BUSY);
      // A single-density byte passes in 64 us: 128 CPU cycles, 64 NOPs.
      for (let n = 0; n < 100; n++) m.services.debug.stepInto();
      expect(m.memory.readByte(regs) & (BUSY | DRQ)).toBe(BUSY | DRQ);
      m.destroy();
    });
  }
});

describe('a BBC with no disc interface', () => {
  it('has no drives, refuses discs and lights no drive', async () => {
    const m = bbc();
    m.setDiskSystem('none');
    const r = await m.services.media.mount(disc(), 'game.ssd', 'a');
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/disc interface/);
    expect(m.keyboard.isPressed(0, 0)).toBe(false);      // not booted
    expect(m.services.disks.drives).toEqual([]);

    const out = createFrameIndicators();
    m.services.probe.sample(out);
    expect([...out.driveLed]).toEqual([-1, -1, -1, -1]); // -1: no such drive
    expect(out.floppySlot).toBe(-1);

    m.setDiskSystem('acorn');
    expect((await m.services.media.mount(disc(), 'game.ssd', 'a')).ok).toBe(true);
    m.destroy();
  });
});

describe("the host's SHIFT key", () => {
  type M = BbcMachine | ElectronMachine;
  // SHIFT is column 0, row 0 on the BBC and column 13, row 3 on the Electron;
  // A is column 1, row 4 and column 12, row 2.
  const machines = [
    { name: 'BBC', make: bbc as () => M, shift: [0, 0], a: [1, 4] },
    { name: 'Electron', make: electron as () => M, shift: [13, 3], a: [12, 2] },
  ] as const;

  for (const { name, make, shift, a } of machines) {
    const setup = () => {
      const m = make();
      const send = (down: boolean) => (code: string, key: string, shifted = false) => {
        const event = { code, key, shift: shifted, ctrl: false, alt: false };
        return down ? m.services.input.keyDown(event) : m.services.input.keyUp(event);
      };
      const isShift = () => ((m.keyboard.columns[shift[0]] >> shift[1]) & 1) === 1;
      return { m, down: send(true), up: send(false), isShift };
    };

    it(`is SHIFT on the ${name} by itself, from either side`, () => {
      const { m, down, up, isShift } = setup();
      expect(down('ShiftLeft', 'Shift', true)).toBe(true);
      expect(isShift()).toBe(true);
      down('ShiftRight', 'Shift', true);
      up('ShiftLeft', 'Shift', true);                    // the right one is still down
      expect(isShift()).toBe(true);
      up('ShiftRight', 'Shift');
      expect(isShift()).toBe(false);
      m.destroy();
    });

    it(`hides SHIFT on the ${name} while a character that has none is typed`, () => {
      const { m, down, up, isShift } = setup();
      down('ShiftLeft', 'Shift', true);
      down('Semicolon', ':', true);                      // has a key of its own on both
      expect(isShift()).toBe(false);
      up('Semicolon', ':', true);
      expect(isShift()).toBe(true);
      down('Digit2', '"', true);
      up('ShiftLeft', 'Shift');
      expect(isShift()).toBe(true);                      // the character still needs it
      up('Digit2', '"');
      expect(isShift()).toBe(false);
      m.destroy();
    });

    it(`gives the ${name} a SHIFT pressed after another key, or with SPACE`, () => {
      const { m, down, up, isShift } = setup();
      down('Slash', '/');
      down('ShiftLeft', 'Shift', true);
      expect(isShift()).toBe(true);
      down('Space', ' ', true);
      expect(isShift()).toBe(true);
      up('Space', ' ', true);
      up('ShiftLeft', 'Shift');
      expect(isShift()).toBe(false);
      m.destroy();
    });

    it(`lets go of the ${name}'s key though SHIFT changed its character meanwhile`, () => {
      const { m, down, up } = setup();
      down('ShiftLeft', 'Shift', true);
      down('Digit2', '"', true);
      up('ShiftLeft', 'Shift');
      up('Digit2', '2');                                 // the host now calls it 2
      expect(m.keyboard.anyPressed()).toBe(false);
      m.destroy();
    });

    it(`lets go of SHIFT on the ${name} when the window loses the keyboard`, () => {
      const { m, down, isShift } = setup();
      down('ShiftLeft', 'Shift', true);
      m.services.input.releaseAll();
      expect(isShift()).toBe(false);
      down('KeyA', 'a');
      expect(((m.keyboard.columns[a[0]] >> a[1]) & 1)).toBe(1);
      expect(isShift()).toBe(false);
      m.destroy();
    });
  }
});
