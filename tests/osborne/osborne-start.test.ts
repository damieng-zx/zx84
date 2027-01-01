/**
 * Starting an Osborne 1 disk for the user, turbo while a disk is read, and the
 * order of the sectors on a track. The ROM tests need the files that
 * osborne-boot.test.ts names, and are skipped without.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { osborneDescriptor } from '@/machines/osborne/descriptor.ts';
import { OsborneMachine } from '@/machines/osborne/osborne-machine.ts';
import { parseOsborneDisk } from '@/machines/osborne/services/disks.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import { serializeImd } from '@/media/floppy/imd.ts';

const blank = osborneDescriptor('osborne1').ui.blankDisk!;

/** An ImageDisk file of a blank disk, its sectors listed in `order`. */
function imageDisk(order: readonly number[]): Uint8Array {
  const image = parseOsborneDisk(blank.create());
  for (const [track] of image.tracks) {
    track!.sectors = order.map(r => ({ ...track!.sectors[r - 1], data: new Uint8Array(256).fill(r) }));
  }
  return serializeImd(image);
}
const order = (image: DskImage, track: number): number[] => image.tracks[track][0]!.sectors.map(s => s.r);

describe('the order of an Osborne disk\'s sectors', () => {
  it('is 1 upwards, where ImageDisk found one late', () => {
    const image = parseOsborneDisk(imageDisk([1, 2, 3, 4, 6, 7, 8, 9, 10, 5]));
    expect(order(image, 0)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(order(image, 39)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    const track = image.tracks[20][0]!;
    for (let r = 1; r <= 10; r++) expect(track.sectors[track.sectorMap.get(r)!].data[0]).toBe(r);
  });

  it('is left alone on a track of another make', () => {
    expect(order(parseOsborneDisk(imageDisk([2, 1, 3, 4, 5, 6, 7, 8, 9])), 5)).toEqual([2, 1, 3, 4, 5, 6, 7, 8, 9]);
  });
});

const DIR = join(import.meta.dirname, '../../mcp/.cache/osborne');
const file = (name: string): Uint8Array => new Uint8Array(readFileSync(join(DIR, name)));
const FILES = ['osborne1-144.rom', 'osborne1-char.rom', 'OS1SYSD.IMD'];

describe.skipIf(!FILES.every(f => existsSync(join(DIR, f))))('starting a disk', { timeout: 60_000 }, () => {
  function boot(): OsborneMachine {
    const m = new OsborneMachine('osborne1', null);
    m.start = async () => {};                                // the test turns the frames
    m.loadROM(new Uint8Array([...file(FILES[0]), ...file(FILES[1])]));
    m.setSpeedMultiplier(null);                              // no sound to make
    return m;
  }
  const hideSystemDisk = (m: OsborneMachine): void => m.services.disks.insert('a', parseOsborneDisk(file('OS1SYSD.IMD')), '');
  /** As the shell does it: a reset, then the start. */
  function start(m: OsborneMachine, typed: string): void { m.reset(); m.armBootTrap('disk', typed); }
  const run = (m: OsborneMachine, frames: number): void => { for (let f = 0; f < frames; f++) m.tick(); };
  function until(m: OsborneMachine, text: RegExp, frames = 3000): void {
    for (let f = 0; f < frames && !text.test(m.ocrScreenForMcp()); f += 10) run(m, 10);
    expect(m.ocrScreenForMcp()).toMatch(text);
  }

  it('starts a disk with no CP/M from drive B, under the hidden one', async () => {
    const m = boot();
    hideSystemDisk(m);
    // CP/M takes this disk only if its sectors come round in order.
    await m.services.media.mount(imageDisk([1, 2, 6, 7, 8, 9, 10, 4, 5, 3]), 'late.imd', 'b');
    for (const [track] of m.services.disks.image('b')!.tracks) for (const s of track!.sectors) s.data.fill(0xE5);
    start(m, 'B:\nDIR\n');
    until(m, /\nA>B:\nB>DIR\nNO FILE\nB>$/);
  });

  it('presses RETURN for a disk in drive A and types at its prompt', async () => {
    const m = boot();
    await m.services.media.mount(file('OS1SYSD.IMD'), 'mine.imd', 'a');
    start(m, '');
    until(m, /Press the ESCAPE key/);
  });

  it('stops for a disk put in drive A meanwhile, or a reset', async () => {
    for (const stop of [
      (m: OsborneMachine) => m.services.media.mount(blank.create(), 'other.img', 'a'),
      (m: OsborneMachine) => m.reset(),
    ]) {
      const m = boot();
      await m.services.media.mount(file('OS1SYSD.IMD'), 'mine.imd', 'a');
      start(m, 'DIR\n');
      await stop(m);
      run(m, 900);
      expect(m.ocrScreenForMcp()).toMatch(/press RETURN/);
    }
  });

  it('runs flat out while it starts and reads, and not at the prompt or with a key down', () => {
    const m = boot();
    hideSystemDisk(m);
    start(m, '');
    expect(m.diskTurboActive).toBe(true);
    until(m, /\nA>$/);
    run(m, 60);
    expect(m.diskTurboActive).toBe(false);
    for (const ch of 'dir\n') { m.services.input.charDown!(ch); run(m, 4); m.services.input.charUp!(ch); run(m, 4); }
    for (let f = 0; f < 120 && !m.diskTurboActive; f++) run(m, 1);
    expect(m.diskTurboActive).toBe(true);
    m.services.input.charDown!('x');
    expect(m.diskTurboActive).toBe(false);
    m.services.input.charUp!('x');
    m.diskTurboEnabled = false;
    expect(m.diskTurboActive).toBe(false);
  });
});
