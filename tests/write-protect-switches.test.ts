/**
 * The Drives pane's write-protect switches belong to the drive: they are set
 * again on a rebuilt machine, and changing the disk does not move them. And a
 * disk that has just been saved has no unsaved changes.
 */

import { factoryFor } from './machine-factories.ts';
import { describe, it, expect } from 'vitest';
import { entryForModel } from '@/machines/registry.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { Disk2 } from '@/machines/shared/apple/disk2.ts';
import { AtariMachine } from '@/machines/atari/atari-machine.ts';
import { EnterpriseMachine } from '@/machines/enterprise/enterprise-machine.ts';
import { LynxMachine } from '@/machines/lynx/lynx-machine.ts';
import { blankFatImage } from '@/media/floppy/fat-image.ts';
import { blankLdfDisk } from '@/media/floppy/ldf-image.ts';
import type { Machine, SettingsView } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';

const viewOf = (settings: Record<string, unknown>): SettingsView => ({
  get: <T,>(key: string, def: T): T => (key in settings ? settings[key] as T : def),
});

/** The settings push and hardware fit the shell does on every machine build. */
function build(model: MachineModel, settings: Record<string, unknown>): Machine {
  const m = factoryFor(entryForModel(model))(model, null);
  m.applySettings(viewOf(settings));
  m.prepare?.(viewOf(settings));
  return m;
}

const jv1 = (fill: number): Uint8Array => new Uint8Array(40 * 10 * 256).fill(fill);

describe('write protect on a newly built machine', () => {
  it.each<[MachineModel, Record<string, unknown>]>([
    ['trs80m1', { 'trs80-expansion': true }],
    ['atmos', { 'oric-microdisc': true }],
    ['ep128', {}],
    ['lynx128', {}],
    ['bbc-b', {}],
    ['electron', { 'electron-plus3': true }],
    ['apple2-plus', {}],
    ['atari800xl', { 'drive-models:atari': ['1050', '1050'] }],
  ])('%s: protects the drive whose switch is on, and only that one', (model, extra) => {
    const m = build(model, { ...extra, 'write-protect-b': true });
    expect(m.services.disks!.drives.slice(0, 2).map(d => d.writeProtected)).toEqual([false, true]);
  });
});

describe('TRS-80 write protect', () => {
  it('stays on when an unprotected disk goes in', async () => {
    const m = new Trs80Machine('trs80m1', null);
    m.services.disks.setWriteProtect('b', true);
    expect((await m.services.media.mount(jv1(1), 'data.jv1', 'b')).ok).toBe(true);
    expect(m.services.disks.drives[1].writeProtected).toBe(true);
  });

  it('that came with a disk goes when the next disk goes in', async () => {
    const m = new Trs80Machine('trs80m1', null);
    await m.services.media.mount(jv1(1), 'a.jv1', 'b');
    m.services.disks.protectDisk('b');
    await m.services.media.mount(jv1(2), 'b.jv1', 'b');
    expect(m.services.disks.drives[1].writeProtected).toBe(false);
  });
});

describe.each<[MachineModel, Record<string, unknown>]>([
  ['dragon32', { 'dragon-fdc': true }],
  ['coco2', { 'coco-fdc': true }],
])('%s write protect', (model, fitted) => {
  /** The controller is only there once its 8K ROM is in; a blank one will do. */
  const withDrives = (settings: Record<string, unknown>): Machine => {
    const m = factoryFor(entryForModel(model))(model, null);
    for (const rom of m.prepare?.(viewOf(settings)) ?? []) rom.apply(new Uint8Array(8192));
    return m;
  };
  /** A 180K VDK; bit 0 of header byte 10 is the image's own protection. */
  const vdk = (locked: boolean): Uint8Array => {
    const data = new Uint8Array(12 + 40 * 18 * 256);
    data.set([0x64, 0x6B, 12, 0, 0x10, 0x10, 0, 0, 40, 1, locked ? 1 : 0, 0]);
    return data;
  };
  const mount = async (m: Machine, locked: boolean): Promise<boolean> => {
    expect((await m.services.media.mount(vdk(locked), 'disk.vdk', 'b')).ok).toBe(true);
    return m.services.disks!.drives[1].writeProtected;
  };

  it('comes with a protected disk and goes with it', async () => {
    const m = withDrives(fitted);
    expect(await mount(m, true)).toBe(true);
    expect(await mount(m, false)).toBe(false);
  });

  it('goes when a protected disk is ejected', async () => {
    const m = withDrives(fitted);
    await mount(m, true);
    m.services.disks!.eject('b');
    expect(m.services.disks!.drives[1].writeProtected).toBe(false);
  });

  it('stays on for every disk while the switch is on', async () => {
    const m = withDrives({ ...fitted, 'write-protect-b': true });
    expect([await mount(m, true), await mount(m, false)]).toEqual([true, true]);
  });
});

describe('Atari write protect', () => {
  it('stays on when the disk is ejected', () => {
    const m = build('atari800xl', { 'write-protect-a': true }) as AtariMachine;
    m.services.disks!.eject('a');
    expect(m.services.disks!.drives[0].writeProtected).toBe(true);
  });
});

describe('Disk II write protect', () => {
  it('stays on when the disk is ejected', () => {
    const drive = new Disk2(() => 0);
    drive.setWriteProtect(0, true);
    drive.ejectDisk(0);
    expect(drive.writeProtect[0]).toBe(true);
  });
});

describe('saving a disk clears its unsaved-changes mark', () => {
  /** As a written sector leaves the controller. */
  const markWritten = (fdc: unknown): void => { (fdc as { dirty: boolean[] }).dirty[0] = true; };

  it('on the TRS-80', async () => {
    const m = new Trs80Machine('trs80m1', null);
    await m.services.media.mount(jv1(1), 'a.jv1', 'a');
    markWritten(m.fdc);
    m.services.disks.save('a');
    expect(m.fdc.isDirty(0)).toBe(false);
  });

  it('on the Enterprise', () => {
    const m = build('ep128', {}) as EnterpriseMachine;
    m.services.disks.insert('a', blankFatImage(80, 2), 'a.img');
    markWritten(m.exdos!.fdc);
    m.services.disks.save('a');
    expect(m.exdos!.fdc.isDirty(0)).toBe(false);
  });

  it('on the Lynx', () => {
    const m = build('lynx128', {}) as LynxMachine;
    m.services.disks.insert('a', blankLdfDisk(80, 2), 'a.ldf');
    markWritten(m.fdc);
    m.services.disks.save('a');
    expect(m.fdc.isDirty(0)).toBe(false);
  });
});
