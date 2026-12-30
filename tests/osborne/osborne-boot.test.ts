/**
 * The Osborne 1 with its real ROMs: the start-up screen, then CP/M from disk.
 *
 * Needs mcp/.cache/osborne/osborne1-144.rom and osborne1-char.rom, where the
 * MCP server caches them, and for the disk tests OS1SYSD.IMD (double density)
 * and OS1UTLS.IMD (single density) beside them. Skipped without.
 */

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { osborneDescriptor } from '@/machines/osborne/descriptor.ts';
import { OsborneMachine } from '@/machines/osborne/osborne-machine.ts';

const DIR = join(import.meta.dirname, '../../mcp/.cache/osborne');
const path = (name: string): string => join(DIR, name);
const file = (name: string): Uint8Array => new Uint8Array(readFileSync(path(name)));
const have = (...names: string[]): boolean => names.every(n => existsSync(path(n)));
const ROMS = ['osborne1-144.rom', 'osborne1-char.rom'];

function boot(): OsborneMachine {
  const m = new OsborneMachine('osborne1', null);
  m.loadROM(new Uint8Array([...file(ROMS[0]), ...file(ROMS[1])]));
  m.reset();
  m.setSpeedMultiplier(null);                              // no sound to make
  return m;
}
const run = (m: OsborneMachine, frames: number): void => { for (let i = 0; i < frames; i++) m.tick(); };
const screen = (m: OsborneMachine): string => m.ocrScreenForMcp();
/** Run until the screen shows `text`, or fail with what it shows instead. */
function until(m: OsborneMachine, text: RegExp, maxFrames = 6000): void {
  for (let f = 0; f < maxFrames && !text.test(screen(m)); f += 10) run(m, 10);
  expect(screen(m)).toMatch(text);
}
function type(m: OsborneMachine, text: string): void {
  for (const ch of text) {
    expect(m.services.input.charDown!(ch), `a key for ${JSON.stringify(ch)}`).toBe(true);
    run(m, 4);
    m.services.input.charUp!(ch);
    run(m, 4);
  }
}
async function start(m: OsborneMachine, name: string): Promise<void> {
  expect(await m.services.media.mount(file(name), name)).toMatchObject({ ok: true, target: 'a' });
  until(m, /press RETURN/);
  type(m, '\r');
}
/** Start the double-density system disk and leave the HELP program it opens. */
async function startSystem(m: OsborneMachine): Promise<void> {
  await start(m, 'OS1SYSD.IMD');
  until(m, /Press the ESCAPE key/);
  type(m, '\x1b');
  until(m, /\nA>$/);
}

describe.skipIf(!have(...ROMS))('Osborne 1 ROM 1.44', () => {
  it('asks for a disk', () => {
    const m = boot();
    until(m, /Insert disk in Drive A and press RETURN\./);
    expect(screen(m)).toMatch(/OSBORNE 1\s+Rev 1\.44 \(c\) 1983 OCC/);
  });
});

describe.skipIf(!have(...ROMS, 'OS1UTLS.IMD'))('Osborne 1 single-density CP/M', () => {
  it('starts again from RESET with the memory as it was', async () => {
    const m = boot();
    await start(m, 'OS1UTLS.IMD');
    until(m, /\nA>$/);
    m.memory.getRam()[0x4000] = 0x5A;
    m.pressReset();
    until(m, /Insert disk in Drive A and press RETURN\./);
    expect(m.memory.getRam()[0x4000]).toBe(0x5A);
    type(m, '\r');
    until(m, /\nA>$/);
  }, 30000);

  it('goes on from a snapshot taken while the disk is being read, as if nothing happened', async () => {
    const m = boot();
    await start(m, 'OS1UTLS.IMD');
    until(m, /\nA>$/);
    m.keyboard.alphaLock = true;
    type(m, 'stat *.*\r');
    for (let i = 0; i < 600 && !(m.fdc.debugState().status & 0x01); i++) run(m, 1);
    expect(m.fdc.debugState().status & 0x01).toBe(1);     // BUSY: a command in flight
    const state = await m.services.snapshots.save('.osbornestate');

    const n = boot();
    n.start = async () => {};                             // this test turns the frames
    expect(await n.services.media.mount(state, 'saved.osbornestate')).toMatchObject({ ok: true, target: 'snapshot' });
    expect(n.services.disks.drives[0].mediaName).toBe('OS1UTLS.IMD');
    n.setSpeedMultiplier(null);
    run(m, 900); run(n, 900);
    expect(screen(m)).toMatch(/STAT \*\.\*[^]*Bytes Remaining On A:/);
    expect(screen(n)).toBe(screen(m));
    expect([n.cpu.tStates, n.cpu.pc, n.frameNumber]).toEqual([m.cpu.tStates, m.cpu.pc, m.frameNumber]);
    expect(n.memory.getRam()).toEqual(m.memory.getRam());
  }, 60000);

  it('boots to the A> prompt and lists the disk', async () => {
    const m = boot();
    await start(m, 'OS1UTLS.IMD');
    until(m, /\nA>$/);
    type(m, 'DIR\r');
    until(m, /A>DIR\s+A: \w+[^>]*SYSGEN +COM[^>]*\nA>$/);
  }, 30000);
});

describe.skipIf(!have(...ROMS, 'OS1SYSD.IMD'))('Osborne 1 double-density CP/M', () => {
  it('copies a file to drive B, and a fresh machine runs it from the saved disk', async () => {
    const m = boot();
    const blank = osborneDescriptor('osborne1').ui.blankDisk!;
    await m.services.media.mount(blank.create(), blank.name, 'b');
    await startSystem(m);
    type(m, 'PIP B:=A:STAT.COM[V]\r');
    until(m, /\[V\]\s+A>$/);
    const saved = m.services.disks.save('b')!;

    const n = boot();
    expect(await n.services.media.mount(saved.data, saved.name, 'b')).toMatchObject({ ok: true, target: 'b' });
    await startSystem(n);
    type(n, 'B:STAT B:\r');
    // 102,400 bytes less three system tracks, a 2K directory and the 6K file.
    until(n, /Bytes Remaining On B: 84k\s+A>$/);
  }, 60000);

  it.each([['S', 'fm', 10, 256], ['D', 'mfm', 5, 1024]] as const)(
    'COPY formats a disk in density %s', async (key, encoding, sectors, bytes) => {
      const m = boot();
      const blank = osborneDescriptor('osborne1').ui.blankDisk!;
      await m.services.media.mount(blank.create(), blank.name, 'b');
      await startSystem(m);
      type(m, 'COPY\r');
      until(m, /Press C to Copy, F to Format/);
      type(m, 'F');
      until(m, /Select diskette to FORMAT/);
      type(m, 'B');
      until(m, /press RETURN when ready/);
      type(m, '\r');
      until(m, /Press S for Single density/);
      type(m, key);
      until(m, /FORMAT completed successfully/);
      const tracks = m.services.disks.image('b')!.tracks.map(t => t[0]!);
      expect(tracks.map(t => [t.encoding, t.sectors.length, t.sectors[0].data.length]))
        .toEqual(Array(40).fill([encoding, sectors, bytes]));
    }, 60000);
});

describe.skipIf(!have(...ROMS, 'OS1SYSD.IMD', 'OS1UTLS.IMD'))('the hidden CP/M disk', { timeout: 60_000 }, () => {
  /** Mount it as the shell does: in drive A, with no name. */
  function insertHidden(m: OsborneMachine): void {
    const disks = m.services.disks;
    expect(disks.bootDisk!.source).toBe('osborne/os1sysd.imd');
    disks.insert('a', disks.bootDisk!.parse(file('OS1SYSD.IMD')), '');
  }

  it('starts by itself, whether it comes before or after the ROM asks for a disk', () => {
    for (const late of [false, true]) {
      const m = boot();
      if (late) { until(m, /press RETURN/); run(m, 300); }
      insertHidden(m);
      until(m, /Press the ESCAPE key/);
      type(m, '\x1b');
      until(m, /\nA>$/);
    }
  });

  it('starts again after a reset and after the RESET button', () => {
    const m = boot();
    insertHidden(m);
    until(m, /Press the ESCAPE key/);
    for (const restart of [() => m.reset(), () => m.pressReset()]) {
      restart();
      until(m, /Insert disk/);
      until(m, /Press the ESCAPE key/);
    }
  });

  it('leaves RETURN to the user for a disk of their own', async () => {
    const m = boot();
    expect(await m.services.media.mount(file('OS1UTLS.IMD'), 'OS1UTLS.IMD')).toMatchObject({ ok: true });
    until(m, /press RETURN/);
    run(m, 600);
    expect(screen(m)).toMatch(/press RETURN/);
  });

  it('gives way to a disk of the user\'s that arrives just after it, as on a page load', async () => {
    const m = boot();
    until(m, /press RETURN/);
    insertHidden(m);
    run(m, 15);
    await m.services.media.mount(file('OS1UTLS.IMD'), 'OS1UTLS.IMD');
    run(m, 600);
    expect(screen(m)).toMatch(/press RETURN/);
  });

  it('presses nothing when it goes in under a running program', async () => {
    const m = boot();
    await startSystem(m);
    // The shell puts it back when the user's own disk comes out.
    m.services.disks.eject('a');
    insertHidden(m);
    run(m, 300);
    expect(screen(m)).toMatch(/\nA>$/);
    expect(screen(m).match(/A>/g)).toHaveLength(1);
  });

  it('still starts after a refresh at the start-up screen, and presses nothing after one in CP/M', async () => {
    const waiting = boot();
    until(waiting, /press RETURN/);
    const fresh = boot();
    await fresh.services.snapshots.restoreSync(waiting.services.snapshots.saveSync());
    insertHidden(fresh);
    until(fresh, /Press the ESCAPE key/);

    const running = boot();
    await startSystem(running);
    const resumed = boot();
    await resumed.services.snapshots.restoreSync(running.services.snapshots.saveSync());
    insertHidden(resumed);
    run(resumed, 300);
    expect(screen(resumed).match(/A>/g)).toHaveLength(1);
  });

  it('is not offered when switched off, or without the board to read it', () => {
    const m = boot();
    m.services.disks.setBootDiskEnabled(false);
    expect(m.services.disks.bootDisk).toBeNull();
    m.services.disks.setBootDiskEnabled(true);
    m.setDoubleDensity(false);
    expect(m.services.disks.bootDisk).toBeNull();
  });
});
