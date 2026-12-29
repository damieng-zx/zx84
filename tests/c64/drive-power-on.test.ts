/**
 * Commodore drives powered on while the computer is already running.
 *
 * A drive is a computer of its own with its own clock, so one plugged in a
 * minute after the computer has run for no time at all, not a minute: it must
 * start then, and run at its own rate from there (1 MHz for a 1541; the 1551
 * and the 1571's and 1581's time base is 2 MHz). Counted in the drive's cycles, on a stub ROM
 * that jumps to itself, with the real DOS judged on a C64 at the end.
 */

import { describe, it, expect } from 'vitest';
import { C64Machine } from '@/machines/c64/c64-machine.ts';
import { Drive1551 } from '@/machines/plus4/drive-1551.ts';
import type { CbmDriveModel, CbmDriveUnit } from '@/machines/shared/cbm/drive/drive-unit.ts';
import { CbmSerialBus } from '@/machines/shared/cbm/serial-bus.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { d64WithFiles, PRINT_B_PRG } from './d64-helper.ts';
import { expectExactFromFile, romImage } from '../snapshot/native-state-helpers.ts';

const HOST_HZ = 1_000_000;
const MINUTE = 60 * HOST_HZ;
const MS = HOST_HZ / 1000;
/** The longest a drive can overshoot by: one instruction, at two ticks a cycle. */
const SLACK = 16;

const TICKS_PER_MS: Record<string, number> = { '1541': 1000, '1541-II': 1000, '1551': 2000, '1571': 2000, '1581': 2000 };

/** A DOS ROM that is only `JMP *` at $E000. */
function stubRom(model: CbmDriveModel): Uint8Array {
  const rom = new Uint8Array(model === '1571' || model === '1581' ? 0x8000 : 0x4000);
  const top = rom.length - 0x2000;               // $E000
  rom.set([0x4C, 0x00, 0xE0], top);
  rom.set([0x00, 0xE0], top + 0x1FFC);
  return rom;
}

function busWith(...models: CbmDriveModel[]): CbmSerialBus {
  const bus = new CbmSerialBus(() => 0, () => new Drive1551());
  bus.fitDrives(models);
  for (const m of new Set(models)) bus.installDriveRom(m, stubRom(m));
  bus.reset();
  return bus;
}

/** A bus whose drives started with the computer and ran beside it to `t`.
 *  The clock is moved on, not run: a minute of four drives is slow to emulate. */
function runningAt(t: number, ...models: CbmDriveModel[]): CbmSerialBus {
  const bus = busWith(...models);
  for (const d of bus.drives) d.cpu.tStates = t * d.clockHz / HOST_HZ;
  bus.syncTo(t, HOST_HZ);
  return bus;
}

/** A drive powered on at `t` has run for nothing then, and for a millisecond a
 *  millisecond later. */
function expectStartsAt(bus: CbmSerialBus, d: CbmDriveUnit, t: number): void {
  bus.syncTo(t, HOST_HZ);
  expect(d.cycles, 'on being powered on').toBeLessThanOrEqual(SLACK);
  bus.syncTo(t + MS, HOST_HZ);
  expect(d.cycles, 'a millisecond later').toBeGreaterThanOrEqual(TICKS_PER_MS[d.model]);
  expect(d.cycles, 'a millisecond later').toBeLessThanOrEqual(TICKS_PER_MS[d.model] + SLACK);
}

describe('a Commodore drive powered on while the computer runs', () => {
  it.each(['1541', '1541-II', '1551', '1571', '1581'] as const)('starts a %s from when it was added', (model) => {
    const bus = runningAt(MINUTE, model);
    expect(bus.insertDriveAt(1, model)).toBe(true);
    expectStartsAt(bus, bus.drives[1], MINUTE);
  });

  it('starts a drive put in as device 8, and the one it moves down', () => {
    const bus = runningAt(MINUTE, '1541');
    bus.insertDriveAt(0, '1541');
    const [added, moved] = bus.drives;
    bus.syncTo(MINUTE, HOST_HZ);
    expect(added.cycles).toBeLessThanOrEqual(SLACK);
    expect(moved.cycles).toBeLessThanOrEqual(SLACK);
  });

  it('starts a drive that moves up when the one above is taken out', () => {
    const bus = runningAt(MINUTE, '1541', '1581');
    bus.removeDriveAt(0);
    expectStartsAt(bus, bus.drives[0], MINUTE);
  });

  it('starts a drive swapped for another model', () => {
    const bus = runningAt(MINUTE, '1541', '1581');
    expect(bus.replaceDriveAt(0, '1581')).toBe(true);
    expectStartsAt(bus, bus.drives[0], MINUTE);
  });

  it('starts a drive whose DOS ROM arrives late, or is changed', () => {
    const bus = new CbmSerialBus(() => 0);
    bus.fitDrives(['1571']);
    bus.syncTo(MINUTE, HOST_HZ);                 // no ROM: it cannot run yet
    bus.installDriveRom('1571', stubRom('1571'));
    expectStartsAt(bus, bus.drives[0], MINUTE);
    bus.installDriveRom('1571', stubRom('1571'));
    expectStartsAt(bus, bus.drives[0], MINUTE + MS);
  });

  it('leaves a drive that stays in its place running', () => {
    const bus = runningAt(MINUTE, '1541');
    const first = bus.drives[0];
    bus.insertDriveAt(1, '1541');
    bus.syncTo(MINUTE + MS, HOST_HZ);
    expect(first.cycles).toBeGreaterThanOrEqual(MINUTE + 1000);
    expect(first.cycles).toBeLessThanOrEqual(MINUTE + 1000 + SLACK);
  });

  it('takes turns by the time it is, not by how long each drive has been on', () => {
    // Drives read each other's pulls, so none may run ahead of another.
    const bus = runningAt(MINUTE, '1541');
    bus.insertDriveAt(1, '1541');
    bus.syncTo(MINUTE, HOST_HZ);
    const [first, added] = bus.drives;
    const before = first.cycles;
    let widest = 0;
    for (const d of bus.drives) {
      const step = d.cpu.step.bind(d.cpu);
      d.cpu.step = () => {
        const cycles = step();
        widest = Math.max(widest, Math.abs((first.cycles - before) - added.cycles));
        return cycles;
      };
    }
    bus.syncTo(MINUTE + MS, HOST_HZ);
    expect(first.cycles - before, 'the first drive ran').toBeGreaterThanOrEqual(1000 - SLACK);
    expect(widest, 'cycles between the two').toBeLessThanOrEqual(SLACK);
  });

  it('starts every drive with the computer when that is reset, clock and all', () => {
    const bus = runningAt(MINUTE, '1541');
    bus.insertDriveAt(1, '1541');
    bus.syncTo(MINUTE, HOST_HZ);
    bus.reset();
    bus.syncTo(MS, HOST_HZ);
    for (const d of bus.drives) {
      expect(d.cycles).toBeGreaterThanOrEqual(1000);
      expect(d.cycles).toBeLessThanOrEqual(1000 + SLACK);
    }
  });
});

describe('a snapshot of drives powered on at different times', () => {
  const saved = (bus: CbmSerialBus): StateReader => {
    const w = new StateWriter();
    bus.saveState(w, false);
    return new StateReader(w.finish());
  };

  it('keeps each drive\'s own time, so none stalls or races after it is restored', () => {
    const a = runningAt(MINUTE, '1541');
    a.insertDriveAt(1, '1541');
    a.syncTo(MINUTE, HOST_HZ);
    a.syncTo(MINUTE + MS, HOST_HZ);
    const b = busWith('1541', '1541');
    b.loadState(saved(a));
    expect(b.drives.map(d => d.cycles)).toEqual(a.drives.map(d => d.cycles));
    a.syncTo(MINUTE + 2 * MS, HOST_HZ);
    b.syncTo(MINUTE + 2 * MS, HOST_HZ);
    expect(b.drives.map(d => d.cycles)).toEqual(a.drives.map(d => d.cycles));
    expect(b.drives[1].cycles).toBeLessThanOrEqual(2000 + SLACK);
  });

  it('starts a drive saved before it had run at all when the restored machine runs', () => {
    const a = runningAt(MINUTE, '1541');
    a.insertDriveAt(1, '1541');
    const b = busWith('1541', '1541');
    b.loadState(saved(a));
    expectStartsAt(b, b.drives[1], MINUTE);
  });

  it('starts a drive the snapshot did not have', () => {
    const b = busWith('1541', '1541');
    b.loadState(saved(runningAt(MINUTE, '1541')));
    expectStartsAt(b, b.drives[1], MINUTE);
  });

  it('reads one from before the time was kept as a drive that started with the computer', () => {
    const a = runningAt(MINUTE, '1541');
    const w = new StateWriter();
    w.section('DRVM', () => w.str('1541'));
    w.section('DRV ', () => a.drives[0].saveState(w));
    w.section('MEDA', () => w.bool(false));
    const b = busWith('1541');
    b.loadState(new StateReader(w.finish()));
    b.syncTo(MINUTE + MS, HOST_HZ);
    expect(b.drives[0].cycles).toBeGreaterThanOrEqual(MINUTE + 1000);
    expect(b.drives[0].cycles).toBeLessThanOrEqual(MINUTE + 1000 + SLACK);
  });
});

// ── With the Commodore ROMs ─────────────────────────────────────────────────

const basic = romImage('basic-901226-01.rom');
const kernal = romImage('kernal-901227-03.rom');
const chargen = romImage('chargen-901225-01.rom');
const dos = romImage('dos1541-325302-01-901229-05.rom');

describe.skipIf(!basic || !kernal || !chargen || !dos)('a 1541 added to a running C64, with the Commodore ROMs', () => {
  function c64(): C64Machine {
    const rom = new Uint8Array(0x5000);
    rom.set(basic!, 0);
    rom.set(kernal!, 0x2000);
    rom.set(chargen!, 0x4000);
    const m = new C64Machine('c64', null);
    m.loadROM(rom);
    m.installDrive(dos!);
    m.reset();
    return m;
  }

  function typeText(m: C64Machine, text: string): void {
    for (const ch of text) {
      const ev = { code: ch === '\n' ? 'Enter' : '', key: ch === '\n' ? 'Enter' : ch, shift: false, ctrl: false, alt: false };
      m.services.input.keyDown(ev);
      for (let f = 0; f < 3; f++) m.tick();
      m.services.input.keyUp(ev);
      for (let f = 0; f < 3; f++) m.tick();
    }
  }

  it('starts its DOS then, answers as device 9, and restores exactly from a snapshot', { timeout: 120_000 }, async () => {
    const m = c64();
    for (let f = 0; f < 500; f++) m.tick();      // ten seconds
    expect(m.services.disks.addDrive!(0)).toBe(true);
    const added = m.drives[1];
    added.mountImage(d64WithFiles([{ name: 'HELLO', data: PRINT_B_PRG }]), 'nine.d64');
    m.tick();
    expect(added.cycles, 'one PAL frame, not ten seconds').toBeLessThan(21_000);
    for (let f = 0; f < 150; f++) m.tick();      // the DOS checks its RAM and ROM
    typeText(m, 'LOAD"$",9\n');
    let f = 0;
    while (!/LOADING\s+READY\.\s*$/.test(m.ocrScreenForMcp()) && f++ < 3000) m.tick();
    typeText(m, 'LIST\n');
    for (f = 0; f < 60; f++) m.tick();
    expect(m.ocrScreenForMcp()).toContain('HELLO');
    const other = c64();
    other.services.disks.addDrive!(0);
    await expectExactFromFile(m, other, '.c64state', 8);
    m.destroy(); other.destroy();
  });
});
