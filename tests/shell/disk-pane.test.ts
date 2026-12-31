/**
 * The Drives and Tape panes against what is really in the machine: after a
 * snapshot, a blank disk, a flip and a model switch.
 */

import { factoryFor } from '../machine-factories.ts';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const stored = vi.hoisted(() => ({
  disks: new Map<number, { data: Uint8Array; name: string }>(),
  clearedTapes: [] as string[],
}));

vi.mock('@/shell/lifecycle.ts', () => ({ unpause: () => {}, autoBootLoad: () => {} }));
vi.mock('@/store/persistence.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/store/persistence.ts')>()),
  persistLastFile: () => {},
  persistTape: async () => {},
  clearTape: (kind: string) => { stored.clearedTapes.push(kind); },
  persistDisk: async (unit: number, data: Uint8Array, name: string) => { stored.disks.set(unit, { data, name }); },
  clearDisk: (unit: number) => { stored.disks.delete(unit); },
  restoreDisk: async (unit: number) => stored.disks.get(unit) ?? null,
  restoreTape: async () => null,
}));

import { romManager, setMachine, setRomData } from '@/shell/context.ts';
import * as media from '@/shell/media.ts';
import * as ds from '@/state/disk-state.ts';
import * as ts from '@/state/tape-state.ts';
import { entryForModel } from '@/machines/registry.ts';
import { Trs80Machine } from '@/machines/trs80/trs80-machine.ts';
import { DragonMachine } from '@/machines/dragon/dragon-machine.ts';
import { Dragon64Machine } from '@/machines/dragon/dragon64-machine.ts';
import { CocoMachine } from '@/machines/coco/coco-machine.ts';
import { Coco3Machine } from '@/machines/coco/coco3-machine.ts';
import { blankFatImage, serializeFatImage } from '@/media/floppy/fat-image.ts';
import { blankLdfDisk } from '@/media/floppy/ldf-image.ts';
import { blankSsd } from '@/media/floppy/ssd.ts';
import { blankAdfs } from '@/media/floppy/adfs.ts';
import { createBlankDisk, DISK_FORMATS } from '@/media/floppy/dsk.ts';
import { blankC64Disk, c64DiskImage } from '@/media/floppy/c64-disk.ts';
import type { DskImage } from '@/media/floppy/disk-image.ts';
import type { Machine, MachineHost, SettingsView } from '@/machines/machine.ts';
import type { MachineModel } from '@/models.ts';

const viewOf = (settings: Record<string, unknown>): SettingsView => ({
  get: <T,>(key: string, def: T): T => (key in settings ? settings[key] as T : def),
});
const jv1 = (fill: number): Uint8Array => new Uint8Array(40 * 10 * 256).fill(fill);
/** A CSAVEd BASIC tape: leader, sync, the $D3 header, a name and a program. */
const cas = Uint8Array.from([...new Array(256).fill(0), 0xA5, 0xD3, 0xD3, 0xD3, 0x41, 0, 0, 0]);

function build(model: MachineModel, settings: Record<string, unknown> = {}): Machine {
  const m = factoryFor(entryForModel(model))(model, null);
  m.applySettings(viewOf(settings));
  m.prepare?.(viewOf(settings));
  return m;
}

async function snapshotOf(m: Machine): Promise<Uint8Array> {
  const ext = m.services.snapshots!.formats()[0].ext;
  return (await m.services.snapshots!.save(ext))!;
}

beforeEach(() => {
  setRomData(new Uint8Array(1));
  stored.disks.clear();
  stored.clearedTapes.length = 0;
  ds.setCurrentDiskName(''); ds.setCurrentDiskNameB(''); ds.setCurrentDiskInfo(null);
  ds.setDiskSideA(0); ds.setDiskSideB(0);
  ts.setTapeName(''); ts.setTapeLoaded(false);
  media.resetBootDiskPhantom();
});

describe('a snapshot that carries its disks', () => {
  async function trs80Snapshot(diskName: string): Promise<Uint8Array> {
    const m = new Trs80Machine('trs80m1', null);
    await m.services.media.mount(jv1(2), diskName, 'b');
    return snapshotOf(m);
  }

  it('shows and persists its own disk in place of the old one', async () => {
    const snap = await trs80Snapshot('insnap.jv1');
    const m = new Trs80Machine('trs80m1', null);
    m.start = async () => {};
    setMachine(m);
    await media.loadFile(jv1(1), 'old.jv1', 1);
    await media.loadFile(snap, 'game' + m.services.snapshots.formats()[0].ext);
    expect(ds.currentDiskNameB()).toBe('insnap.jv1');
    expect(stored.disks.get(1)?.name).toBe('insnap.jv1');
  });

  it('leaves the tape in the deck alone, on the pane and in storage', async () => {
    const snap = await trs80Snapshot('insnap.jv1');
    const m = new Trs80Machine('trs80m1', null);
    m.start = async () => {};
    setMachine(m);
    await media.loadFile(cas, 'prog.cas');
    expect(ts.tapeName()).toBe('prog.cas');
    await media.loadFile(snap, 'game' + m.services.snapshots.formats()[0].ext);
    expect([ts.tapeLoaded(), ts.tapeName(), stored.clearedTapes]).toEqual([true, 'prog.cas', []]);
  });

  it.each<MachineModel>(['c64', 'c128', 'vic20', 'plus4', 'coco2', 'dragon32'])('is reported as such by the %s', async (model) => {
    const a = build(model), b = build(model);
    b.start = async () => {};
    const ext = a.services.snapshots!.formats()[0].ext;
    const result = await b.services.media.mount(await snapshotOf(a), `x${ext}`);
    expect(result).toMatchObject({ ok: true, target: 'snapshot', mediaChanged: true });
  });
});

describe('a snapshot of another model in the family', () => {
  const host = { requestModel: async () => true, setStatus: () => {} } as unknown as MachineHost;

  it.each<[string, () => Machine, () => Machine]>([
    ['Dragon', () => new Dragon64Machine(null), () => new DragonMachine(null)],
    ['CoCo', () => new Coco3Machine(null), () => new CocoMachine('coco2', null)],
  ])('is loaded again into the model it switched to (%s)', async (_name, saved, running) => {
    const a = saved(), b = running();
    b.attachHost?.(host);
    const ext = a.services.snapshots!.formats()[0].ext;
    expect((await b.services.media.mount(await snapshotOf(a), `x${ext}`)).replay).toBe(true);
  });
});

describe('the NC100 family\'s drives', () => {
  it('make, show and eject a card without touching the disks', () => {
    setMachine(build('nc200'));
    media.insertBlankCard(0x10000);
    expect(media.cardDrive()).toMatchObject({ loaded: true, mediaName: 'blank.card', capacity: 0x10000 });
    expect([ds.currentDiskName(), stored.disks.size]).toEqual(['', 0]);
    media.ejectCard();
    expect(media.cardDrive()!.loaded).toBe(false);
  });

  it.each([['nc200', 'work.img'], ['nc100', '']] as const)('put a kept disk back in the %s only if it has the drive', async (model, name) => {
    stored.disks.set(0, { data: serializeFatImage(blankFatImage()), name: 'work.img' });
    const m = build(model);
    setMachine(m);
    await media.restoreMedia();
    expect(ds.currentDiskName()).toBe(name);
    expect(m.services.disks!.drives.some(d => d.id !== 'card' && d.loaded)).toBe(name !== '');
  });
});

describe('the hidden boot disk', () => {
  it('is not carried to the next model, but a disk of the user\'s is', async () => {
    const m = new Trs80Machine('trs80m1', null);
    m.services.disks.setBootDiskEnabled(true);
    setMachine(m);
    vi.spyOn(romManager, 'fetchBootDisk').mockResolvedValue(jv1(1));
    await media.applyBootDisk();
    expect(m.services.disks.drives[0].loaded).toBe(true);
    await media.loadFile(jv1(2), 'mine.jv1', 1);
    expect(media.captureBuiltinDisks().map(d => d.name)).toEqual(['mine.jv1']);
  });
});

describe('the side shown for a turned-over disk', () => {
  it('goes back to A when another disk goes in', () => {
    const m = build('zx128kplus3');
    setMachine(m);
    // Marked as the parser marks a disk recorded one side at a time.
    const twoSided = (): DskImage => ({ ...createBlankDisk(DISK_FORMATS.find(f => f.sides === 2)!), flippy: true });
    media.insertBlankDisk(twoSided(), 'one.dsk', 0);
    media.flipDisk(0);
    expect(ds.diskSideA()).toBe(1);
    media.insertBlankDisk(twoSided(), 'two.dsk', 0);
    expect(ds.diskSideA()).toBe(0);
  });
});

describe('a blank disk', () => {
  it.each<[MachineModel, Record<string, unknown>, string, () => DskImage]>([
    ['zx128kplus3', {}, 'Blank 180K SS/40T', () => createBlankDisk(DISK_FORMATS[0])],
    ['pcw8256', {}, 'Blank 180K SS/40T', () => createBlankDisk(DISK_FORMATS[0])],
    ['ep128', {}, 'Blank 720K DS/80T', () => blankFatImage(80, 2)],
    ['lynx128', {}, 'Blank 800K', () => blankLdfDisk(80, 2)],
    ['bbc-b', {}, 'Blank 400K DS/80T', () => blankSsd(80, true)],
    ['electron', { 'electron-plus3': true }, 'Blank 640K DS/80T (L)', () => blankAdfs(80, true)],
    ['c64', {}, 'blank.d64', () => c64DiskImage(blankC64Disk())],
  ])('is what a reload puts back on the %s', async (model, settings, label, blank) => {
    const m = build(model, settings);
    setMachine(m);
    stored.disks.set(0, { data: new Uint8Array(1), name: 'previous disk' });
    media.insertBlankDisk(blank(), label, 0);

    const kept = stored.disks.get(0)!;
    expect(kept.name).not.toBe('previous disk');
    expect(m.services.disks!.drives[0].mediaName).toBe(kept.name);
    // What restoreMedia does with it on the reloaded machine.
    const reloaded = build(model, settings);
    expect(await reloaded.services.media.mount(kept.data, kept.name, 'a')).toMatchObject({ ok: true, target: 'a' });
  });
});
