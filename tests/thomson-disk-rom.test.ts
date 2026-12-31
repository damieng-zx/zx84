/**
 * The machines' own DOS on the CD 90-640: it starts from disk, formats, lists, saves
 * and loads. Skipped where the ROMs and disks are not in `mcp/.cache/thomson/`: they
 * are Thomson's and Microsoft's, and not ours to keep in the repository.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isDiskRom } from '@/machines/thomson/cd90-640.ts';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';
import { blankThomsonDisk } from '@/media/floppy/thomson-disk.ts';
import { sameBytes, screenText } from './thomson-support.ts';

const file = (...name: string[]) => join(process.cwd(), 'mcp', '.cache', 'thomson', ...name);
const read = (path: string) => new Uint8Array(readFileSync(path));
const CONTROLLER = file('cd90-640.rom');
const MO5 = file('mo5.rom'), TO770 = file('to770.rom'), BASIC = file('to7-basic.rom');
const SINGLE = file('disks', 'mo5', "MO5 Disk BASIC v1.0 (1985)(Microsoft)[5.25'' SD].fd");
const DOUBLE = file('disks', 'mo5', "MO5 Disk BASIC v1.1 (1985)(Microsoft)[5.25'' DD].fd");
const SYSTEM = file('disks', 'to8', 'System Disk (198x)(-).sap');
const missing = (...paths: string[]) => !paths.every((path) => existsSync(path));

describe.skipIf(missing(CONTROLLER, MO5, TO770, BASIC, SINGLE, DOUBLE, SYSTEM))('with the real ROMs and disks', () => {
  let m: Mo5Machine | To770Machine;
  afterEach(() => m.destroy());

  const screen = () => screenText(m.memory.shapes, m.memory.rom.subarray(m.name === 'MO5' ? 0x3C9E : 0x45));
  function type(text: string, frames: number): void {
    m.typeText(text);
    for (let i = 0; m.pasteRemaining > 0 && i < 10_000; i++) m.tick();
    m.runUntil(frames);
  }
  /** Type a line and wait until the drive has been still for half a second. */
  function command(line: string): void {
    type(`${line}\n`, 30);
    for (let still = 0, i = 0; still < 25 && i < 4000; i++) {
      m.runUntil(1);
      still = m.disk.fdc.motorOn ? 0 : still + 1;
    }
  }
  /** A machine with the drives fitted, started from a disk. */
  async function start(model: 'mo5' | 'to770', disk: string, second: Uint8Array, name = 'blank.fd'): Promise<void> {
    m = model === 'mo5' ? new Mo5Machine() : new To770Machine();
    m.loadROM(read(model === 'mo5' ? MO5 : TO770));
    expect((await m.services.media.mount(read(CONTROLLER), 'cd90-640.rom')).ok).toBe(true);
    if (model === 'to770') m.insertCartridge(read(BASIC), '');
    expect((await m.services.media.mount(read(disk), disk, 'unit:0')).ok).toBe(true);
    expect((await m.services.media.mount(second, name, 'unit:1')).ok).toBe(true);
    m.reset();
    if (model === 'mo5') m.runUntil(700);
    else { m.runUntil(100); type('1', 700); }
  }

  it('know the controller\'s ROM', () => {
    m = new Mo5Machine();
    expect(isDiskRom(read(CONTROLLER))).toBe(true);
    expect(isDiskRom(read(CONTROLLER).fill(0, 0, 1))).toBe(false);
  });

  it.each([
    ['mo5', SINGLE, 'MO5 Disk BASIC 1.0', 81_920],
    ['mo5', DOUBLE, 'MO5 Disk BASIC 1.1', 163_840],
    ['to770', SYSTEM, '3"  Disk BASIC 1.1', 163_840],
  ] as const)('%s: starts from disk, formats another, saves on it and loads back', async (model, disk, title, size) => {
    await start(model, disk, new Uint8Array(size));
    expect(screen()[0]).toBe(title);
    command('DSKINI 2');
    command('10 PRINT "BONJOUR"');
    command('SAVE "2:ESSAI"');
    command('NEW');
    command('CLS');
    command('DIR "2:"');
    expect(screen().some((line) => line.startsWith('ESSAI    BAS'))).toBe(true);
    command('LOAD "2:ESSAI"');
    command('RUN');
    expect(screen().slice(-2)).toEqual(['BONJOUR', 'OK']);

    // What was saved goes in a fresh machine as an ordinary file.
    const saved = m.services.disks.save('b')!;
    expect([saved.name, saved.data.length]).toEqual(['blank.fd', size]);
    m.destroy();
    await start(model, disk, saved.data);
    command('RUN "2:ESSAI"');
    expect(screen().slice(-2)).toEqual(['BONJOUR', 'OK']);
  }, 60_000);

  it('formats the second side of a disk to what a new disk of ours is', async () => {
    const scrambled = blankThomsonDisk();
    scrambled.fill(0x77, 163_840, 163_840 + 20 * 4096);
    await start('mo5', DOUBLE, scrambled);
    command('DSKINI 3');
    expect(sameBytes(m.services.disks.save('b')!.data, blankThomsonDisk())).toBe(true);
  }, 30_000);

  it('says so when a disk is protected, or not there', async () => {
    await start('mo5', DOUBLE, blankThomsonDisk());
    m.services.disks.setWriteProtect('b', true);
    command('CLS');
    command('SAVE "2:NON"');
    expect(screen()).toContain('Error 72');
    m.services.disks.eject('b');
    command('DIR "2:"');
    expect(screen()).toContain('Error 71');
  }, 30_000);
});
