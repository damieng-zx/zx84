/**
 * The clock's alarm switching the Notepad on. The registers are set here the way
 * the A2 firmware sets them as it switches off: page 1, clear the alarm, day,
 * hour, minute, then page 0 with the timer and the alarm enabled. The last block
 * lets the firmware do it, and is skipped where its ROM is not in the cache.
 */

import { existsSync, readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { NC100_KEYS } from '@/machines/nc100/nc100-keyboard.ts';
import { NC100_ROM_SIZE } from '@/machines/nc100/constants.ts';

const START = Date.UTC(2026, 5, 1, 9, 0, 0);

/** A machine at 07:58:30 on the 14th with its alarm set for 08:00 that day. */
function asleep(enable = 0x0c) {
  const m = new Nc100Machine('nc100');
  const time = { now: START };
  m.wallClock = () => time.now;
  const rom = new Uint8Array(NC100_ROM_SIZE);
  rom.set([0x18, 0xfe]);                               // JR $
  m.loadROM(rom);
  m.reset();
  m.tick();
  m.rtc.setTime({ year: 1992, month: 9, day: 14, weekday: 1, hour: 7, min: 58, sec: 30 });
  const out = (reg: number, value: number) => m.cpu.portOut(0xd0 + reg, value);
  out(0xd, 0x9); out(0xf, 0xd);
  out(8, 1); out(7, 4); out(5, 0); out(4, 8); out(3, 0); out(2, 0);
  out(0xd, enable);
  m.cpu.portOut(0x70, 0);
  m.tick();
  /** Let host time pass, a frame a second. */
  const wait = (seconds: number) => {
    for (let i = 0; i < seconds; i++) { time.now += 1000; m.tick(); }
  };
  return { m, time, wait };
}

describe('NC100 alarm', () => {
  it('switches the machine on when its time comes, and not before', () => {
    const { m, wait } = asleep();
    wait(89);
    expect(m.asic.poweredOff).toBe(true);
    wait(1);
    expect(m.asic.poweredOff).toBe(false);
  });

  it('is not missed when the browser sleeps through it', () => {
    const { m, time } = asleep();
    time.now += 5 * 3600_000;
    for (let i = 0; i < 60; i++) m.tick();
    expect(m.asic.poweredOff).toBe(false);
  });

  it('does nothing when it is not enabled', () => {
    const { m, wait } = asleep(0x08);
    wait(120);
    expect(m.asic.poweredOff).toBe(true);
  });

  it('does not press the button on a machine that is already on', () => {
    const { m, wait } = asleep();
    m.pressPower();
    m.memory.ram[0x100] = 0x42;
    m.tick();
    const { pc } = m.cpu;
    wait(120);
    expect(m.asic.poweredOff).toBe(false);
    expect(m.cpu.pc).toBe(pc);
  });
});

const ROM = 'mcp/.cache/nc100/nc100.rom';

describe.skipIf(!existsSync(ROM))('NC100 alarm with the A2 firmware', () => {
  it('wakes the Notepad to show the alarm call', () => {
    const m = new Nc100Machine('nc100');
    let now = START;
    m.wallClock = () => now;
    m.loadROM(new Uint8Array(readFileSync(ROM)));
    m.clearBatteryRam();                               // the clock starts at 00:00:00
    const run = (frames: number) => { for (let i = 0; i < frames; i++) m.tick(); };
    const tap = (...names: (keyof typeof NC100_KEYS)[]) => {
      for (const n of names) { m.keyboard.setCell(NC100_KEYS[n], true); run(4); }
      for (const n of names) m.keyboard.setCell(NC100_KEYS[n], false);
      run(30);
    };
    run(150);
    tap('Stop'); tap('Stop');
    tap('Function', 'Down');                           // diary
    tap('Down');                                       // time manager
    tap('Left');                                       // set an alarm, for two minutes past
    tap('Return'); tap('Up'); tap('Up'); tap('Return');
    tap('M');                                          // with a message
    for (const c of 'WAKE') tap(c as 'W');
    tap('Return'); tap('Stop'); tap('Stop');
    m.pressPower();
    run(20);
    expect(m.asic.poweredOff).toBe(true);
    for (let i = 0; i < 115; i++) { now += 1000; run(1); }
    expect(m.asic.poweredOff).toBe(true);
    for (let i = 0; i < 10; i++) { now += 1000; run(1); }
    run(100);
    expect(m.asic.poweredOff).toBe(false);
    expect(m.ocrScreenForMcp()).toMatch(/Alarm call[^]*00:02 wake/i);
  }, 20_000);
});
