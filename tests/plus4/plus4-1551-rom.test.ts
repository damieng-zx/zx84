/**
 * The Commodore 1551 on a Plus/4 and a C16, with the Commodore ROMs: judged by
 * what a user does. Its own DOS (318008-01) runs on the drive and the KERNAL
 * talks to it through the chip in its plug; skipped when a ROM is not there.
 *
 * With only a 1551 fitted, nothing answers on the serial bus, so a directory
 * listing at all means the parallel link works.
 */

import { describe, it, expect } from 'vitest';
import type { Drive1551 } from '@/machines/plus4/drive-1551.ts';
import type { Plus4Machine } from '@/machines/plus4/plus4-machine.ts';
import type { Plus4Model } from '@/machines/plus4/models.ts';
import type { CbmDriveModel } from '@/machines/shared/cbm/drive/drive-unit.ts';
import { blankC64Disk, exportD64 } from '@/media/floppy/c64-disk.ts';
import { d64WithFiles, PRINT_B_PRG } from '../c64/d64-helper.ts';
import { expectExactFromFile, romImage } from '../snapshot/native-state-helpers.ts';
import { machine } from './firmware.ts';

const kernal = romImage('plus4/kernal-318004-05.rom');
const basic = romImage('plus4/basic-318006-01.rom');
const dosRom = (name: string): Uint8Array | null => romImage(name) ?? romImage(`c64/${name}`);
const dos: Partial<Record<CbmDriveModel, Uint8Array | null>> = {
  '1551': dosRom('dos1551-318008-01.rom'),
  '1541': dosRom('dos1541-325302-01-901229-05.rom'),
};
const haveRoms = !!(kernal && basic && dos['1551']);

/** A machine at READY with these drives, device 8 first, each with its disk. */
function booted(models: CbmDriveModel[], disks: (Uint8Array | undefined)[] = [], model: Plus4Model = 'plus4'): Plus4Machine {
  const rom = new Uint8Array(model === 'c16' ? 0x8000 : 0x10000);
  rom.set(kernal!, 0);
  rom.set(basic!, 0x4000);
  const m = machine(rom, model);
  m.fitDrives(models);
  for (const d of new Set(models)) m.installDriveRom(d, dos[d]!);
  disks.forEach((d, i) => { if (d) m.drives[i].mountImage(d, `disk${8 + i}.d64`); });
  m.reset();
  for (let f = 0; f < 200; f++) m.tick();
  return m;
}

function typeText(m: Plus4Machine, text: string): void {
  for (const ch of text) {
    const ev = ch === '\n'
      ? { code: 'Enter', key: 'Enter', shift: false, ctrl: false, alt: false }
      : { code: '', key: ch, shift: false, ctrl: false, alt: false };
    m.services.input.keyDown(ev);
    for (let f = 0; f < 3; f++) m.tick();
    m.services.input.keyUp(ev);
    for (let f = 0; f < (ch === '\n' ? 10 : 3); f++) m.tick();
  }
}

const screen = (m: Plus4Machine): string => m.ocrScreenForMcp();
const ready = /READY\.\s*$/;
const loaded = /LOADING\s+READY\.\s*$/;

/** Run until the screen matches, failing the test after `max` frames; returns the frames taken. */
function runUntil(m: Plus4Machine, re: RegExp, max = 6000): number {
  let f = 0;
  while (!re.test(screen(m)) && f < max) { m.tick(); f++; }
  expect(screen(m), `after ${f} frames`).toMatch(re);
  return f;
}

function directory(m: Plus4Machine, device = 8): string {
  typeText(m, `\nLOAD"$",${device}\n`);
  runUntil(m, loaded);
  typeText(m, 'LIST\n');
  for (let f = 0; f < 60; f++) m.tick();
  return screen(m);
}

/** Run until the drive's motor has stopped and stayed stopped. */
function runUntilIdle(m: Plus4Machine, max: number): void {
  let still = 0;
  for (let f = 0; f < max && still < 100; f++) {
    m.tick();
    still = m.drive!.motorOn || f < 300 ? 0 : still + 1;
  }
  expect(still, 'the drive finished').toBeGreaterThanOrEqual(100);
}

const drive = (m: Plus4Machine, i = 0): Drive1551 => m.drives[i] as Drive1551;
const hello = () => d64WithFiles([{ name: 'HELLO', data: PRINT_B_PRG }]);

describe.skipIf(!haveRoms)('Plus/4 with a 1551 and the Commodore ROMs', () => {
  it('lists the directory, and loads and runs a program', { timeout: 120_000 }, () => {
    const m = booted(['1551'], [hello()]);
    const s = directory(m);
    expect(s).toContain('0 "DEVDISK         " 99 2A');
    expect(s).toContain('1    "HELLO"            PRG');
    expect(s).toContain('663 BLOCKS FREE.');
    expect(m.drive!.currentTrack, 'the head went to the directory track').toBe(18);
    typeText(m, 'LOAD"HELLO",8\n');
    runUntil(m, loaded);
    typeText(m, 'RUN\n');
    for (let f = 0; f < 40; f++) m.tick();
    expect(screen(m)).toMatch(/RUN\nB\n\nREADY\.$/);
  });

  it('SAVEs so that the file reads back, and the disk exports as a clean .d64', { timeout: 180_000 }, () => {
    const m = booted(['1551'], [hello()]);
    typeText(m, '10 PRINT "SAVED OK"\n');
    typeText(m, 'SAVE"TEST",8\n');
    runUntil(m, /SAVING TEST\s+READY\.\s*$/);
    for (let f = 0; f < 100; f++) m.tick();
    expect(m.drive!.dirty).toBe(true);
    expect(exportD64(drive(m).disk!), 'every sector still decodes').not.toBeNull();
    typeText(m, 'NEW\n');
    typeText(m, 'LOAD"TEST",8\n');
    runUntil(m, loaded);
    typeText(m, 'RUN\n');
    for (let f = 0; f < 40; f++) m.tick();
    expect(screen(m)).toMatch(/RUN\nSAVED OK\n/);
  });

  it('formats a disk with N:', { timeout: 400_000 }, () => {
    const m = booted(['1551']);
    drive(m).insertDisk(blankC64Disk('OLD', '00'), false, 'blank.d64');
    for (let f = 0; f < 150; f++) m.tick();
    typeText(m, 'OPEN15,8,15,"N:FRESH,42":CLOSE15\n');
    runUntilIdle(m, 8000);
    const s = directory(m);
    expect(s).toContain('0 "FRESH           " 42 2A');
    expect(s).toContain('664 BLOCKS FREE.');
    expect(exportD64(drive(m).disk!), 'every track was rewritten readably').not.toBeNull();
  });

  it('leaves a write-protected disk alone', { timeout: 180_000 }, () => {
    const m = booted(['1551'], [hello()]);
    m.drive!.setWriteProtect(true);
    for (let f = 0; f < 60; f++) m.tick();
    typeText(m, '10 PRINT "NO"\nSAVE"BLOCKED",8\n');
    for (let f = 0; f < 800; f++) m.tick();
    expect(m.drive!.dirty).toBe(false);
    expect(exportD64(drive(m).disk!)).toEqual(hello());
    typeText(m, '?DS$\n');
    runUntil(m, /26,\s*WRITE PROTECT ON/);
  });

  it('notices a changed disk', { timeout: 180_000 }, () => {
    const m = booted(['1551'], [hello()]);
    directory(m);
    m.drive!.mountImage(d64WithFiles([{ name: 'OTHER', data: PRINT_B_PRG }], 'SECOND', '77'), 'second.d64');
    for (let f = 0; f < 120; f++) m.tick();
    const s = directory(m);
    expect(s).toContain('0 "SECOND          " 77 2A');
    expect(s).toContain('"OTHER"');
  });

  it('restores exactly from a snapshot taken part-way through a load', { timeout: 120_000 }, async () => {
    const m = booted(['1551'], [hello()]);
    typeText(m, 'LOAD"$",8\n');
    let f = 0;
    while (!m.drive!.motorOn && f++ < 500) m.tick();
    for (let i = 0; i < 20; i++) m.tick();
    expect(m.drive!.motorOn, 'the drive is still working').toBe(true);
    expect(screen(m)).not.toMatch(loaded);
    await expectExactFromFile(m, booted(['1551']), '.plus4state', 30);
    runUntil(m, loaded);
  });

  it('runs two at once, as devices 8 and 9', { timeout: 180_000 }, () => {
    const second = d64WithFiles([{ name: 'OTHER', data: PRINT_B_PRG }], 'SECOND', '77');
    const m = booted(['1551', '1551'], [hello(), second]);
    expect(m.drives.map((_, i) => drive(m, i).deviceNumber), 'each took its number from its jumper').toEqual([8, 9]);
    const nine = directory(m, 9);
    expect(nine).toContain('"SECOND          " 77 2A');
    expect(nine).not.toContain('HELLO');
    expect(directory(m, 8)).toContain('"HELLO"');
  });

  it('changes its device number when a program tells the DOS to', { timeout: 120_000 }, () => {
    // The 1551's own command, "%" and the number: it moves the DEV line, and so the plug's address.
    const m = booted(['1551'], [hello()]);
    typeText(m, 'OPEN15,8,15,"%9":CLOSE15\n');
    runUntil(m, ready);
    for (let f = 0; f < 30; f++) m.tick();
    expect(drive(m).deviceNumber).toBe(9);
    expect(directory(m, 9)).toContain('"HELLO"');
  });

  it('works on a C16 too', { timeout: 120_000 }, () => {
    const m = booted(['1551'], [hello()], 'c16');
    expect(directory(m)).toContain('1    "HELLO"            PRG');
  });

  it('is found missing once unplugged', { timeout: 60_000 }, () => {
    const m = booted(['1551'], [hello()]);
    m.installDrive(null);
    typeText(m, 'LOAD"$",8\n');
    runUntil(m, /DEVICE NOT PRESENT/, 3000);
  });
});

describe.skipIf(!haveRoms || !dos['1541'])('Plus/4 with a 1551 beside a serial drive', () => {
  const big = new Uint8Array(12_002);
  big.set([0x01, 0x10]);
  for (let i = 2; i < big.length; i++) big[i] = (i * 7 + (i >> 8)) & 0xFF;
  const bigDisk = () => d64WithFiles([{ name: 'BIG', data: big }], 'SERIAL', '41');

  it('reaches both, whichever way round they are', { timeout: 300_000 }, () => {
    for (const models of [['1551', '1541'], ['1541', '1551']] as CbmDriveModel[][]) {
      const m = booted(models, [hello(), bigDisk()]);
      expect(directory(m, 9), `${models[1]} as device 9`).toContain('"SERIAL          " 41 2A');
      expect(directory(m, 8), `${models[0]} as device 8`).toContain('"HELLO"');
    }
  });

  it('reads a file into memory byte for byte, several times as fast as the 1541', { timeout: 300_000 }, () => {
    // Commodore gave 400 bytes a second for the 1541 on the serial bus and 1600 for the 1551.
    const m = booted(['1551', '1541'], [bigDisk(), bigDisk()]);
    const frames = [8, 9].map((device) => {
      m.memory.ram.fill(0, 0x1001, 0x4000);
      typeText(m, `\nLOAD"BIG",${device},1\n`);
      const f = runUntil(m, loaded, 8000);
      expect(Array.from(m.memory.ram.subarray(0x1005, 0x1001 + 12_000)), `device ${device}`)
        .toEqual(Array.from(big.subarray(6)));
      return f;
    });
    expect(frames[1] / frames[0]).toBeGreaterThan(2.5);
  });

  it('restores exactly with the serial drive part-way through a load', { timeout: 120_000 }, async () => {
    const m = booted(['1551', '1541'], [hello(), bigDisk()]);
    typeText(m, 'LOAD"BIG",9,1\n');
    let f = 0;
    while (!/LOADING/.test(screen(m)) && f++ < 1500) m.tick();
    for (let i = 0; i < 20; i++) m.tick();
    expect(m.drives[1].motorOn, 'the 1541 is still sending').toBe(true);
    expect(screen(m)).not.toMatch(loaded);
    await expectExactFromFile(m, booted(['1551', '1541']), '.plus4state', 30);
    runUntil(m, loaded);
  });

  it('has two serial drives share the bus under a 1551', { timeout: 300_000 }, () => {
    // Both serial drives answer ATN on the same lines, so each has to let go for
    // the other to be heard; device 10 is a number no 1551 can have.
    const m = booted(['1551', '1541', '1541'], [hello(), bigDisk(), d64WithFiles([], 'TENTH', '10')]);
    expect(directory(m, 10)).toContain('"TENTH           " 10 2A');
    expect(directory(m, 9)).toContain('"SERIAL          " 41 2A');
    expect(directory(m, 8)).toContain('"HELLO"');
  });

  it('works the serial drive alone as before', { timeout: 120_000 }, () => {
    const m = booted(['1541'], [hello()]);
    expect(directory(m)).toContain('"HELLO"');
  });
});
