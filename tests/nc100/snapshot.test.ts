/**
 * NC100 snapshots: zx84's native `.nc100state`. The exact-resume checks run a
 * program that is never still: its loop adds to the display and the 10ms key
 * interrupt adds to a counter beside it.
 */

import { describe, it, expect } from 'vitest';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { NC100_KEYS } from '@/machines/nc100/nc100-keyboard.ts';
import { NC100_ROM_SIZE } from '@/machines/nc100/constants.ts';
import { expectDamagedRefused, expectExactResume, observe } from '../machines/native-state-harness.ts';

const EXT = '.nc100state';
const NOON = Date.UTC(2026, 0, 1, 12, 0, 0);

function busyRom(): Uint8Array {
  const rom = new Uint8Array(NC100_ROM_SIZE);
  rom.set([
    0x3e, 0x43, 0xd3, 0x13,                            // RAM block 3 at C000h
    0x31, 0x00, 0xf0,                                  // LD SP,F000h
    0x3e, 0xc0, 0xd3, 0x00,                            // display at C000h
    0x3e, 0x08, 0xd3, 0x60,                            // key-scan interrupt on
    0xed, 0x56, 0xfb,                                  // IM 1: EI
    0x21, 0x00, 0xc0,                                  // LD HL,C000h
    0x34, 0x23, 0x7c, 0xe6, 0x0f, 0xf6, 0xc0, 0x67,    // INC (HL): INC HL: LD A,H: AND 0Fh: OR C0h: LD H,A
    0x18, 0xf6,                                        // JR to the INC
  ]);
  // PUSH AF: PUSH HL: LD HL,D000h: INC (HL): IN A,(B9h): LD A,F7h: OUT (90h),A: POP HL: POP AF: EI: RET
  rom.set([0xf5, 0xe5, 0x21, 0x00, 0xd0, 0x34, 0xdb, 0xb9, 0x3e, 0xf7, 0xd3, 0x90, 0xe1, 0xf1, 0xfb, 0xc9], 0x38);
  return rom;
}

function make(): Nc100Machine {
  const m = new Nc100Machine('nc100');
  m.wallClock = () => NOON;
  m.loadROM(busyRom());
  m.reset();
  return m;
}

describe('NC100 snapshots', () => {
  it('runs a program that uses the interrupt and the display', () => {
    const m = make();
    for (let i = 0; i < 20; i++) m.tick();
    expect(m.memory.ram[0xd000]).toBeGreaterThan(10);
    expect(m.memory.ram[0xc123]).toBeGreaterThan(0);
  });

  it('resumes exactly', async () => {
    await expectExactResume({
      make, ext: EXT, before: 20, after: 15,
      prepare: (m) => { m.cpu.portOut(0x50, 0x00); m.cpu.portOut(0x51, 0x04); },
      scramble: (m) => { m.memory.ram.fill(0x5a); m.cpu.portOut(0x12, 0x07); m.cpu.portOut(0x51, 0xff); },
    });
  });

  it('refuses a damaged file and leaves the machine alone', async () => {
    await expectDamagedRefused(make, EXT);
  });

  it('keeps the card in a file', async () => {
    const src = make();
    src.insertCard(new Uint8Array(0x4000).fill(7), 'mine.card', true);
    const file = await src.services.snapshots!.save(EXT);
    const dst = make();
    expect((await dst.services.media.mount(file, `a${EXT}`)).ok).toBe(true);
    expect(dst.cardName).toBe('mine.card');
    expect(dst.memory.cardWriteProtected).toBe(true);
    expect(dst.memory.card).toEqual(new Uint8Array(0x4000).fill(7));
  });

  it('takes the card out when the file had none', async () => {
    const file = await make().services.snapshots!.save(EXT);
    const dst = make();
    dst.insertCard(new Uint8Array(0x4000), 'a.card');
    await dst.services.snapshots!.apply(file, `a${EXT}`);
    expect(dst.memory.card).toBeNull();
  });

  it('leaves the card to the machine over a page refresh', async () => {
    const src = make();
    src.insertCard(new Uint8Array(0x4000).fill(1), 'old.card');
    const state = src.services.snapshots!.saveSync!()!;
    const dst = make();
    dst.insertCard(new Uint8Array(0x4000).fill(2), 'new.card');
    expect(await dst.services.snapshots!.restoreSync!(state)).toBe(true);
    expect(dst.cardName).toBe('new.card');
    expect(dst.memory.card![0]).toBe(2);
  });

  it('winds the clock on by the time that has passed, and lets go of the keys', async () => {
    const src = make();
    src.rtc.setTime({ year: 2026, month: 1, day: 1, weekday: 4, hour: 23, min: 58, sec: 50 });
    src.rtc.write(0x0d, 0x08);
    const file = await src.services.snapshots!.save(EXT);
    const dst = make();
    dst.wallClock = () => NOON + 75_000;
    dst.keyboard.setCell(NC100_KEYS.A, true);
    await dst.services.snapshots!.apply(file, `a${EXT}`);
    expect(dst.rtc.getTime()).toMatchObject({ day: 2, hour: 0, min: 0, sec: 5 });
    expect(dst.keyboard.anyDown).toBe(false);
  });

  it('restores a machine that is switched off, still off', async () => {
    const src = make();
    src.tick();
    src.cpu.portOut(0x70, 0);
    const file = await src.services.snapshots!.save(EXT);
    const dst = make();
    dst.tick();
    await dst.services.snapshots!.apply(file, `a${EXT}`);
    expect(dst.asic.poweredOff).toBe(true);
    src.tick(); dst.tick();
    expect(observe(dst)).toEqual(observe(src));
  });
});
