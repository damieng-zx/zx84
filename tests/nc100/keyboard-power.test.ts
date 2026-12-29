/**
 * NC100 keyboard and power. Key positions are the ones the A2 (UK) firmware's
 * scan table gives (ROM 1B81h: key byte × 8 + bit → key number). The power tests
 * run a stub ROM that switches off the way the firmware does; the last block
 * runs the real firmware and is skipped where its ROM is not in the cache.
 */

import { existsSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { nvKeys } from '@/machines/nc100/nonvolatile.ts';
import { NC100_ROM_SIZE } from '@/machines/nc100/constants.ts';
import type { HostKeyEvent, MachineHost } from '@/machines/machine.ts';

const { ram: NV_RAM, clock: NV_CLOCK } = nvKeys('nc100');

const ev = (code: string, key: string, shift = false): HostKeyEvent => ({ code, key, shift, ctrl: false, alt: false });
const inp = (m: Nc100Machine, port: number) => m.cpu.portIn(port) & 0xff;
/** What the interrupt handler finds in the ten key bytes. The next scan follows. */
const scan = (m: Nc100Machine) => {
  const rows = Array.from({ length: 10 }, (_, i) => inp(m, 0xb0 + i));
  m.keyboard.scan();
  return rows;
};
const only = (row: number, value: number) => Array.from({ length: 10 }, (_, i) => (i === row ? value : 0));

describe('NC100 host keys', () => {
  it.each([
    ['Escape', 'Escape', 1, 0x04],                     // Stop
    ['KeyA', 'a', 4, 0x10],
    ['Digit5', '5', 1, 0x40],
    ['Enter', 'Enter', 0, 0x10],
    ['Backspace', 'Backspace', 9, 0x04],
    ['Delete', 'Delete', 6, 0x04],
    ['AltLeft', 'Alt', 1, 0x01],                       // Function
    ['ControlLeft', 'Control', 1, 0x02],
    ['AltRight', 'AltGraph', 2, 0x02],                 // Symbol
    ['ContextMenu', 'ContextMenu', 7, 0x10],           // Menu
    ['ArrowLeft', 'ArrowLeft', 0, 0x08],
    ['ArrowDown', 'ArrowDown', 6, 0x02],
  ])('puts %s on its key', (code, key, row, bits) => {
    const m = new Nc100Machine('nc100');
    expect(m.services.input.keyDown(ev(code, key))).toBe(true);
    expect(scan(m)).toEqual(only(row, bits));
    m.services.input.keyUp(ev(code, key));
    expect(scan(m)).toEqual(only(0, 0));
  });

  it('leaves a key it does not have to the browser', () => {
    const m = new Nc100Machine('nc100');
    expect(m.services.input.keyDown(ev('F5', 'F5'))).toBe(false);
    expect(scan(m)).toEqual(only(0, 0));
  });

  it('shows two keys that arrive together in two scans, first come first', () => {
    const m = new Nc100Machine('nc100');
    m.services.input.keyDown(ev('ShiftLeft', 'Shift', true));
    m.services.input.keyDown(ev('KeyA', 'A', true));
    expect(scan(m)).toEqual(only(0, 0x01));
    expect(scan(m)).toEqual([0x01, 0, 0, 0, 0x10, 0, 0, 0, 0, 0]);
  });

  it('shows a key that went down and up between two scans', () => {
    const m = new Nc100Machine('nc100');
    m.services.input.keyDown(ev('KeyA', 'a'));
    m.services.input.keyUp(ev('KeyA', 'a'));
    expect(scan(m)).toEqual(only(4, 0x10));
    expect(scan(m)).toEqual(only(4, 0));
  });

  it('shows a key up between two presses that arrive together', () => {
    const m = new Nc100Machine('nc100');               // the double t of "letter"
    for (let i = 0; i < 2; i++) {
      m.services.input.keyDown(ev('KeyT', 't'));
      m.services.input.keyUp(ev('KeyT', 't'));
    }
    expect([scan(m)[5], scan(m)[5], scan(m)[5], scan(m)[5]]).toEqual([0x10, 0, 0x10, 0]);
  });

  it('presses Shift for a character that needs it, before its key', () => {
    const m = new Nc100Machine('nc100');               // " is Shift+2 on the NC100, and types itself
    expect(m.services.input.charDown!('"')).toBe(true);
    expect(scan(m)).toEqual(only(0, 0x01));
    expect(scan(m)).toEqual([0x01, 0, 0, 0x02, 0, 0, 0, 0, 0, 0]);
    m.services.input.charUp!('"');
    expect(scan(m)).toEqual(only(0, 0));
  });

  it('lifts Shift for a character that a PC shifts and the NC100 does not', () => {
    const m = new Nc100Machine('nc100');               // US Shift+3 is #, a key of its own here
    m.services.input.keyDown(ev('ShiftLeft', 'Shift', true));
    scan(m);
    m.services.input.keyDown(ev('Digit3', '#', true));
    expect(scan(m)).toEqual(only(6, 0x10));
    m.services.input.keyUp(ev('Digit3', '#', true));
    expect(scan(m)).toEqual(only(0, 0x01));
  });

  it('goes by position with Function held, whatever the key prints', () => {
    const m = new Nc100Machine('nc100');               // macOS types ∫ for Alt+B
    m.services.input.keyDown(ev('AltLeft', 'Alt'));
    scan(m);
    m.services.input.keyDown(ev('KeyB', '∫'));
    expect(scan(m)).toEqual([0, 0x01, 0, 0, 0, 0x04, 0, 0, 0, 0]);
  });

  it('refuses a character the keyboard cannot type', () => {
    expect(new Nc100Machine('nc100').services.input.charDown!('é')).toBe(false);
  });
});

function fakeHost() {
  const store = new Map<string, { data: Uint8Array; name: string }>();
  const host: MachineHost = {
    setStatus() {},
    async requestModel() { return false; },
    persistMedia(kind, data, name) { if (data) store.set(kind, { data, name }); else store.delete(kind); },
    async restoreMedia(kind) { return store.get(kind) ?? null; },
  };
  return { host, store };
}

/** Physical RAM address the stub ROM signs as it switches off (page 1 at 4000h). */
const SIGNATURE_AT = 0x4000;

/** Loops with RAM at 4000h; on the NMI writes A5h to 4000h and switches off. */
function stubRom(): Uint8Array {
  const rom = new Uint8Array(NC100_ROM_SIZE);
  rom.set([0x3e, 0x41, 0xd3, 0x11, 0x18, 0xfe]);                         // LD A,41h: OUT (11h),A: JR $
  rom.set([0x3e, 0xa5, 0x32, 0x00, 0x40, 0xaf, 0xd3, 0x70, 0x18, 0xfe], 0x66); // LD A,A5h: LD (4000h),A: XOR A: OUT (70h),A: JR $
  return rom;
}

async function stubMachine() {
  const m = new Nc100Machine('nc100');
  const fake = fakeHost();
  m.attachHost(fake.host);
  await m.restorePersisted();
  m.loadROM(stubRom());
  m.reset();
  return { m, ...fake };
}

describe('NC100 power', () => {
  it('lets the program switch itself off on the button, and restarts it on the next press', async () => {
    const { m } = await stubMachine();
    m.tick();
    m.pressPower();
    m.tick();
    expect(m.asic.poweredOff).toBe(true);
    expect(m.memory.ram[SIGNATURE_AT]).toBe(0xa5);
    m.pressPower();
    expect(m.asic.poweredOff).toBe(false);
    expect(m.cpu.pc).toBe(0);
    expect(m.memory.ram[SIGNATURE_AT]).toBe(0xa5);
  });

  it('wakes on one of its keys, and not on another', async () => {
    const { m } = await stubMachine();
    m.tick();
    m.pressPower();
    m.tick();
    m.services.input.keyDown(ev('F5', 'F5'));
    expect(m.asic.poweredOff).toBe(true);
    m.services.input.keyDown(ev('KeyA', 'a'));
    expect(m.asic.poweredOff).toBe(false);
  });

  it('stores memory as switching off leaves it, without disturbing the running machine', async () => {
    const { m, store } = await stubMachine();
    m.insertCard(new Uint8Array(0x4000).fill(7), 'a.card');
    m.cpu.portOut(0x50, 0x00);
    m.cpu.portOut(0x51, 0x04);                         // channel A sounding
    m.tick();
    m.memory.ram[0x100] = 0x42;
    const pc = m.cpu.pc;
    const t = m.cpu.tStates;
    const ports = [...m.memory.ports];
    m.flushNonVolatile();
    expect(store.get(NV_RAM)!.data[SIGNATURE_AT]).toBe(0xa5);
    expect(store.get(NV_RAM)!.data[0x100]).toBe(0x42);
    expect(store.has(NV_CLOCK)).toBe(true);

    expect(m.asic.poweredOff).toBe(false);
    expect(m.memory.ram[SIGNATURE_AT]).toBe(0);
    expect([m.cpu.pc, m.cpu.tStates]).toEqual([pc, t]);
    expect([...m.memory.ports]).toEqual(ports);
    expect(m.memory.cardWriteProtected).toBe(false);
    expect(m.asic.beeper.audible).toBe(true);
  });

  it('switches off before a reset, so the program finds its memory signed', async () => {
    const { m } = await stubMachine();
    m.tick();
    m.reset();
    expect(m.memory.ram[SIGNATURE_AT]).toBe(0xa5);
    expect(m.asic.poweredOff).toBe(false);
  });

  it('gives up on a program that will not switch off, leaving it as it was', async () => {
    const { m, store } = await stubMachine();
    const rom = stubRom();
    rom.set([0x34, 0x18, 0xfd], 0x66);                 // INC (HL): JR $-1
    m.loadROM(rom);
    m.cpu.h = 0x40; m.cpu.l = 0x00;
    m.tick();
    const pc = m.cpu.pc;
    m.memory.ram[0x100] = 0x42;
    m.flushNonVolatile();
    expect(m.cpu.pc).toBe(pc);
    expect(m.memory.ram[SIGNATURE_AT]).toBe(0);
    expect(store.get(NV_RAM)!.data[0x100]).toBe(0x42);
  });

  it('keeps the clock going while the machine is away', async () => {
    const start = Date.UTC(2026, 0, 31, 12, 0, 0);
    let now = start;
    const { m, host } = await stubMachine();
    m.wallClock = () => now;
    m.rtc.setTime({ year: 1992, month: 2, day: 28, weekday: 5, hour: 23, min: 59, sec: 30 });
    m.memory.ram[0x100] = 1;
    m.flushNonVolatile();
    now = start + 31_000;                              // over midnight in a leap year
    const again = new Nc100Machine('nc100');
    again.wallClock = () => now;
    again.attachHost(host);
    await again.restorePersisted();
    // Registers D0h up: seconds, minutes, hours, weekday, day; units before tens.
    const digit = (r: number) => again.rtc.read(r) & 0x0f;
    again.rtc.write(0x0d, 0x08);
    expect([digit(1), digit(0)]).toEqual([0, 1]);
    expect([digit(3), digit(2)]).toEqual([0, 0]);
    expect([digit(8), digit(7)]).toEqual([2, 9]);
  });

  it('prints nothing on the first write to the control port after a reset', () => {
    const m = new Nc100Machine('nc100');               // the strobe bit is already 1
    m.cpu.portOut(0x30, 0xff);
    expect(m.asic.printerOut).toEqual([]);
  });
});

const ROM = 'mcp/.cache/nc100/nc100.rom';

describe.skipIf(!existsSync(ROM))('NC100 with the A2 firmware', () => {
  it('keeps a document through a reload of the page', async () => {
    const { host } = fakeHost();
    const rom = new Uint8Array(readFileSync(ROM));
    const start = async () => {
      const m = new Nc100Machine('nc100');
      m.attachHost(host);
      await m.restorePersisted();
      m.loadROM(rom);
      m.reset();
      return m;
    };
    const run = (m: Nc100Machine, frames: number) => { for (let i = 0; i < frames; i++) m.tick(); };
    const tap = (m: Nc100Machine, ...codes: string[]) => {
      for (const c of codes) { m.services.input.keyDown(ev(c, c)); run(m, 4); }
      for (const c of codes) m.services.input.keyUp(ev(c, c));
      run(m, 4);
    };
    const type = (m: Nc100Machine, text: string) => {
      for (const c of text) { m.services.input.charDown!(c); run(m, 3); m.services.input.charUp!(c); run(m, 3); }
    };
    const inRam = (m: Nc100Machine, text: string) => Buffer.from(m.memory.ram).includes(text, 0, 'latin1');

    let m = await start();
    run(m, 100);                                       // a cold start asks for the time
    tap(m, 'Escape');
    run(m, 50);
    tap(m, 'AltLeft', 'KeyN');                         // Function+N: a new document
    run(m, 60);
    type(m, 'letter');
    tap(m, 'Enter');
    run(m, 80);
    type(m, 'Hello, "World"!');
    run(m, 10);
    expect(inRam(m, 'Hello, "World"!')).toBe(true);
    m.destroy();

    m = await start();
    run(m, 150);
    expect(m.asic.poweredOff).toBe(false);
    expect(inRam(m, 'Hello, "World"!')).toBe(true);
  });
});
