/**
 * NC100 memory card and battery-backed state: card insertion rules, the write
 * protect switch, the media service, and what the machine hands the host to keep
 * (and when), against a host that records every call.
 */

import { describe, it, expect } from 'vitest';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { NV_FLUSH_FRAMES, nvChecksum, nvKeys } from '@/machines/nc100/nonvolatile.ts';
import { NC100_RAM_SIZE, NC100_ROM_SIZE } from '@/machines/nc100/constants.ts';
import type { MachineHost } from '@/machines/machine.ts';

const { ram: NV_RAM, card: NV_CARD } = nvKeys('nc100');

interface Saved { kind: string; data: Uint8Array | null; name: string }

/** A host that keeps a store like the shell's and logs every persistMedia. */
function fakeHost(initial: Record<string, { data: Uint8Array; name: string }> = {}, canRestore = true) {
  const store = new Map(Object.entries(initial));
  const saves: Saved[] = [];
  const host: MachineHost = {
    setStatus() {},
    async requestModel() { return false; },
    persistMedia(kind, data, name) {
      saves.push({ kind, data, name });
      if (data) store.set(kind, { data, name }); else store.delete(kind);
    },
  };
  if (canRestore) host.restoreMedia = async (kind) => store.get(kind) ?? null;
  return { host, saves, store };
}

/** A machine whose ROM does nothing but HALT, so a frame leaves RAM alone. */
function build(): Nc100Machine {
  const rom = new Uint8Array(NC100_ROM_SIZE).fill(0x76);
  const m = new Nc100Machine('nc100');
  m.loadROM(rom);
  m.reset();
  return m;
}

async function buildWithHost(initial: Parameters<typeof fakeHost>[0] = {}, canRestore = true) {
  const m = build();
  const fake = fakeHost(initial, canRestore);
  m.attachHost(fake.host);
  await m.restorePersisted();
  return { m, ...fake };
}

const ramSaves = (saves: Saved[]) => saves.filter(s => s.kind === NV_RAM);
const cardSaves = (saves: Saved[]) => saves.filter(s => s.kind === NV_CARD);

describe('NC100 card insertion', () => {
  it.each([0x4000, 0x8000, 0x10000, 0x40000, 0x100000])('accepts a %i-byte card', (size) => {
    const m = build();
    m.insertCard(new Uint8Array(size), 'a.card');
    expect(m.memory.card?.length).toBe(size);
    expect(m.cardName).toBe('a.card');
  });

  it.each([0, 0x2000, 0x4001, 0xC000, 0x180000, 0x200000])('rejects a %i-byte card', (size) => {
    const m = build();
    expect(() => m.insertCard(new Uint8Array(size), 'bad.card')).toThrow(RangeError);
    expect(m.memory.card).toBeNull();
  });

  it('copies the image: the card belongs to the machine', () => {
    const m = build();
    const image = new Uint8Array(0x4000);
    m.insertCard(image, 'a.card');
    m.cpu.portOut(0x11, 0x80);
    m.memory.writeByte(0x4000, 0x66);
    expect(image[0]).toBe(0);
    expect(m.memory.card![0]).toBe(0x66);
  });

  it('removes the card and leaves its window reading FFh', () => {
    const m = build();
    m.insertCard(new Uint8Array(0x4000).fill(0x33), 'a.card');
    m.cpu.portOut(0x11, 0x80);
    expect(m.memory.readByte(0x4000)).toBe(0x33);
    m.ejectCard();
    expect(m.memory.card).toBeNull();
    expect(m.cardName).toBe('');
    expect(m.memory.readByte(0x4000)).toBe(0xFF);
  });

  it('switches write protection on a card in place', () => {
    const m = build();
    m.insertCard(new Uint8Array(0x4000), 'a.card');
    m.cpu.portOut(0x11, 0x80);
    m.setCardWriteProtected(true);
    m.memory.writeByte(0x4000, 0x11);
    expect(m.memory.readByte(0x4000)).toBe(0x00);
    expect(m.cpu.portIn(0xA0) & 0x40).toBe(0x40);
    m.setCardWriteProtected(false);
    m.memory.writeByte(0x4000, 0x11);
    expect(m.memory.readByte(0x4000)).toBe(0x11);
    expect(m.cpu.portIn(0xA0) & 0x40).toBe(0x00);
  });

  it('ignores the write-protect switch with no card in', () => {
    const m = build();
    expect(() => m.setCardWriteProtected(true)).not.toThrow();
    expect(m.memory.card).toBeNull();
  });

  it('returns a copy of the card including what has been written to it', () => {
    const m = build();
    m.insertCard(new Uint8Array(0x4000), 'a.card');
    m.cpu.portOut(0x11, 0x80);
    m.memory.writeByte(0x4010, 0xAA);
    const image = m.cardImage()!;
    expect(image[0x10]).toBe(0xAA);
    image[0x10] = 0;
    expect(m.memory.card![0x10]).toBe(0xAA);
    m.ejectCard();
    expect(m.cardImage()).toBeNull();
  });
});

describe('NC100 media service', () => {
  it('offers card images and its own snapshots', () => {
    const exts = build().services.media.accepts().map(t => t.ext);
    expect(exts).toEqual(['.card', '.crd', '.nc100state']);
  });

  it('mounts a .card or .crd into the slot and says it is a card', async () => {
    const m = build();
    const r = await m.services.media.mount(new Uint8Array(0x10000), 'ZCN.CRD');
    expect(r.ok).toBe(true);
    expect(r.target).toBe('card');
    expect(r.message).toContain('64K');
    expect(m.cardName).toBe('ZCN.CRD');
    const r2 = await m.services.media.mount(new Uint8Array(0x8000), 'other.card');
    expect(r2.ok).toBe(true);
    expect(m.memory.card!.length).toBe(0x8000);        // replaced, not stacked
  });

  it('refuses another extension and leaves the slot as it was', async () => {
    const m = build();
    const r = await m.services.media.mount(new Uint8Array(0x10000), 'tape.tap');
    expect(r.ok).toBe(false);
    expect(m.memory.card).toBeNull();
  });

  it('refuses a card of a size no card has, with a reason', async () => {
    const m = build();
    const r = await m.services.media.mount(new Uint8Array(1234), 'odd.card');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('1234');
    expect(m.memory.card).toBeNull();
  });
});

describe('the memory card as a drive', () => {
  const card = (m: Nc100Machine) => m.services.disks.drives.find(d => d.id === 'card')!;
  /** Write one byte to the card, as a program does through the second window. */
  const poke = (m: Nc100Machine, value: number) => { m.cpu.portOut(0x11, 0x80); m.memory.writeByte(0x4000, value); };
  const settle = (m: Nc100Machine) => { for (let i = 0; i <= NV_FLUSH_FRAMES; i++) m.tick(); };

  it.each(['nc100', 'nc200'] as const)('comes after any floppy on the %s, and is there with the slot empty', (model) => {
    const m = new Nc100Machine(model);
    expect(m.services.disks.drives.map(d => d.id)).toEqual(model === 'nc200' ? ['a', 'card'] : ['card']);
    expect(card(m)).toMatchObject({ loaded: false, mediaName: '', writeProtected: false });
    expect(m.services.disks.save('card')).toBeNull();
    expect(m.descriptor.ui.cardDrive).toBeDefined();
  });

  it('goes in, is protected, and comes out through the drive service', async () => {
    const { m, store } = await buildWithHost();
    const { disks } = m.services;
    disks.insert('card', new Uint8Array(0x8000).fill(0x42), 'work.crd');
    expect(card(m)).toMatchObject({ loaded: true, mediaName: 'work.crd', capacity: 0x8000, writeProtected: false });
    expect(store.get(NV_CARD)!.name).toBe('work.crd');

    disks.setWriteProtect('card', true);
    poke(m, 0x99);
    expect(m.memory.readByte(0x4000)).toBe(0x42);
    expect(card(m).writeProtected).toBe(true);

    disks.eject('card');
    expect(card(m).loaded).toBe(false);
    expect(store.has(NV_CARD)).toBe(false);
  });

  it('has unsaved changes once written to, until it is saved to a file', async () => {
    const { m } = await buildWithHost();
    m.services.disks.insert('card', new Uint8Array(0x4000), 'work.crd');
    settle(m);
    expect(card(m).dirty).toBe(false);
    poke(m, 0x99);
    settle(m);
    expect(card(m).dirty).toBe(true);

    poke(m, 0x9A);                                     // since the last look for changes
    const saved = m.services.disks.save('card')!;
    expect(saved.name).toBe('work.card');
    expect(saved.data[0]).toBe(0x9A);
    settle(m);
    expect(card(m).dirty).toBe(false);
  });

  it('is not unsaved just for having come back with the page', async () => {
    const { m } = await buildWithHost({ [NV_CARD]: { data: new Uint8Array(0x4000).fill(1), name: 'kept.card' } });
    settle(m);
    expect(card(m)).toMatchObject({ loaded: true, mediaName: 'kept.card', dirty: false });
  });

  it('can be made blank in every size the pane offers', () => {
    const m = build();
    for (const size of m.descriptor.ui.cardDrive!.sizes) {
      m.services.disks.insert('card', new Uint8Array(size), 'blank.card');
      expect(card(m).capacity).toBe(size);
    }
  });
});

describe('NC100 battery-backed RAM', () => {
  it('restores saved RAM before the machine runs, and a reset keeps it', async () => {
    const ram = new Uint8Array(NC100_RAM_SIZE);
    ram[0x1234] = 0xC3;
    ram[0xFFFF] = 0x5A;
    const { m } = await buildWithHost({ [NV_RAM]: { data: ram, name: 'battery-ram' } });
    expect(m.memory.ram[0x1234]).toBe(0xC3);
    expect(m.memory.ram[0xFFFF]).toBe(0x5A);
    m.reset();
    expect(m.memory.ram[0x1234]).toBe(0xC3);
  });

  it('ignores a stored RAM image of the wrong size', async () => {
    const { m } = await buildWithHost({ [NV_RAM]: { data: new Uint8Array(1000).fill(0xEE), name: 'x' } });
    expect(m.memory.ram.every(b => b === 0)).toBe(true);
  });

  it('starts empty when nothing is stored', async () => {
    const { m, saves } = await buildWithHost();
    expect(m.memory.ram.every(b => b === 0)).toBe(true);
    expect(saves).toEqual([]);
  });

  it('does not rewrite what it has just loaded', async () => {
    const ram = new Uint8Array(NC100_RAM_SIZE).fill(0x42);
    const { m, saves } = await buildWithHost({ [NV_RAM]: { data: ram, name: 'battery-ram' } });
    m.flushNonVolatile();
    expect(saves).toEqual([]);
  });

  it('saves RAM once it changes, as a copy that later writes do not alter', async () => {
    const { m, saves } = await buildWithHost();
    m.memory.ram[0x8000] = 0x77;
    m.flushNonVolatile();
    expect(ramSaves(saves)).toHaveLength(1);
    const saved = ramSaves(saves)[0];
    expect(saved.data!.length).toBe(NC100_RAM_SIZE);
    expect(saved.data![0x8000]).toBe(0x77);
    m.memory.ram[0x8000] = 0x78;
    expect(saved.data![0x8000]).toBe(0x77);
    m.flushNonVolatile();                              // changed again → saved again
    expect(ramSaves(saves)).toHaveLength(2);
    m.flushNonVolatile();                              // unchanged → not again
    expect(ramSaves(saves)).toHaveLength(2);
  });

  it('never saves before the stored state has been read back', () => {
    // Otherwise a machine built but not yet restored would overwrite the
    // user's RAM with its own empty one.
    const m = build();
    const fake = fakeHost();
    m.attachHost(fake.host);
    m.memory.ram[0] = 1;
    m.flushNonVolatile();
    m.stop();
    m.destroy();
    expect(fake.saves).toEqual([]);
  });

  it('never saves through a host that cannot give state back', async () => {
    const { m, saves } = await buildWithHost({}, false);
    m.memory.ram[0] = 1;
    m.flushNonVolatile();
    m.stop();
    expect(saves).toEqual([]);
  });

  it('works with no host at all', async () => {
    const m = build();
    await m.restorePersisted();
    m.memory.ram[0] = 1;
    expect(() => { m.flushNonVolatile(); m.stop(); m.destroy(); }).not.toThrow();
  });

  it('flushes changed RAM every NV_FLUSH_FRAMES frames while running', async () => {
    const { m, saves } = await buildWithHost();
    m.memory.ram[5] = 9;
    for (let i = 0; i < NV_FLUSH_FRAMES - 1; i++) m.tick();
    expect(ramSaves(saves)).toHaveLength(0);
    m.tick();
    expect(ramSaves(saves)).toHaveLength(1);
  });

  it('flushes on stop and on destroy', async () => {
    const a = await buildWithHost();
    a.m.memory.ram[1] = 1;
    a.m.stop();
    expect(ramSaves(a.saves)).toHaveLength(1);

    const b = await buildWithHost();
    b.m.memory.ram[1] = 1;
    b.m.destroy();
    expect(ramSaves(b.saves)).toHaveLength(1);
  });

  it('wipes and saves the empty RAM on a cold start, with the paging back on ROM', async () => {
    const ram = new Uint8Array(NC100_RAM_SIZE).fill(0x42);
    const { m, saves } = await buildWithHost({ [NV_RAM]: { data: ram, name: 'battery-ram' } });
    m.cpu.portOut(0x11, 0x41);
    m.clearBatteryRam();
    expect(m.memory.ram.every(b => b === 0)).toBe(true);
    expect(m.memory.ports[1]).toBe(0);
    const last = ramSaves(saves).at(-1)!;
    expect(last.data!.every(b => b === 0)).toBe(true);
  });

  it('survives a round trip through the host: one machine saves, the next restores', async () => {
    const first = await buildWithHost();
    first.m.memory.ram[0x2222] = 0xAB;
    first.m.insertCard(new Uint8Array(0x4000).fill(0x0F), 'disk.card');
    first.m.destroy();

    const second = await buildWithHost(Object.fromEntries(first.store));
    expect(second.m.memory.ram[0x2222]).toBe(0xAB);
    expect(second.m.cardName).toBe('disk.card');
    expect(second.m.memory.card![0]).toBe(0x0F);
  });
});

describe('NC100 card persistence', () => {
  it('saves a card as soon as it goes in, under its name', async () => {
    const { m, saves } = await buildWithHost();
    m.insertCard(new Uint8Array(0x4000).fill(0x21), 'prog.card');
    const s = cardSaves(saves);
    expect(s).toHaveLength(1);
    expect(s[0].name).toBe('prog.card');
    expect(s[0].data![0]).toBe(0x21);
  });

  it('forgets the card when it is taken out', async () => {
    const { m, saves, store } = await buildWithHost();
    m.insertCard(new Uint8Array(0x4000), 'prog.card');
    m.ejectCard();
    expect(cardSaves(saves).at(-1)).toEqual({ kind: NV_CARD, data: null, name: '' });
    expect(store.has(NV_CARD)).toBe(false);
  });

  it('saves what the Notepad writes to the card', async () => {
    const { m, saves } = await buildWithHost();
    m.insertCard(new Uint8Array(0x4000), 'prog.card');
    m.cpu.portOut(0x11, 0x80);
    m.memory.writeByte(0x4000, 0xD4);
    m.flushNonVolatile();
    expect(cardSaves(saves).at(-1)!.data![0]).toBe(0xD4);
  });

  it('restores the card the batteries held, as writable', async () => {
    const card = new Uint8Array(0x8000).fill(0x66);
    const { m, saves } = await buildWithHost({ [NV_CARD]: { data: card, name: 'kept.card' } });
    expect(m.cardName).toBe('kept.card');
    expect(m.memory.card!.length).toBe(0x8000);
    expect(m.memory.cardWriteProtected).toBe(false);
    m.flushNonVolatile();
    expect(cardSaves(saves)).toEqual([]);              // just loaded: nothing new to save
  });
});

describe('nvChecksum', () => {
  it('is equal for equal contents and differs on a single changed byte anywhere', () => {
    const a = new Uint8Array(0x10003);                 // not a multiple of 4: a byte tail
    const b = a.slice();
    expect(nvChecksum(a)).toBe(nvChecksum(b));
    for (const at of [0, 1, 4, 0x8000, 0x10000, 0x10002]) {
      const c = a.slice();
      c[at] = 1;
      expect(nvChecksum(c), `byte ${at}`).not.toBe(nvChecksum(a));
    }
  });

  it('treats an unaligned view the same as an aligned copy of it', () => {
    const backing = new Uint8Array(0x100);
    for (let i = 0; i < backing.length; i++) backing[i] = (i * 7) & 0xff;
    const view = backing.subarray(3, 3 + 64);
    expect(nvChecksum(view)).toBe(nvChecksum(view.slice()));
  });

  it('notices a swap of two bytes', () => {
    const a = new Uint8Array(64); a[10] = 1; a[11] = 2;
    const b = new Uint8Array(64); b[10] = 2; b[11] = 1;
    expect(nvChecksum(a)).not.toBe(nvChecksum(b));
  });
});
