/**
 * Colecovision media and snapshots: which cartridge files are taken, and that
 * a `.cvstate` brings back the machine it was saved from.
 */
import { describe, it, expect } from 'vitest';
import { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';
import { cartridgeHeader } from '@/machines/colecovision/cartridge.ts';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';

/** A BIOS that starts the cartridge: LD SP,7400; JP 8004. */
function bios(): Uint8Array {
  const rom = new Uint8Array(0x2000);
  rom.set([0x31, 0x00, 0x74, 0xC3, 0x04, 0x80]);
  return rom;
}

/** A cartridge that counts in HL, storing it at 0x7000, for ever. */
function countingCart(): Uint8Array {
  const cart = new Uint8Array(0x2000);
  cart.set([
    0xAA, 0x55, 0x00, 0x00,
    0x23,             // 8004 INC HL
    0x22, 0x00, 0x70, // 8005 LD (0x7000),HL
    0x18, 0xFA,       // 8008 JR 0x8004
  ]);
  return cart;
}

function machine(model: 'colecovision' | 'colecovision-pal' = 'colecovision'): ColecovisionMachine {
  const m = new ColecovisionMachine(model);
  // start() would run it against the wall clock; the tests step it themselves.
  m.start = async () => {};
  m.loadROM(bios());
  m.reset();
  return m;
}

const counter = (m: ColecovisionMachine): number => m.memory.readByte(0x7000) | (m.memory.readByte(0x7001) << 8);

describe('Colecovision cartridges', () => {
  it('mounts .col, .rom and .bin in the cartridge slot', async () => {
    for (const ext of ['col', 'rom', 'BIN']) {
      const m = machine();
      const r = await m.services.media.mount(countingCart(), `game.${ext}`);
      expect(r).toMatchObject({ ok: true, target: 'cartridge' });
      expect(m.services.roms.cartridge.name).toBe(`game.${ext}`);
      expect(m.memory.readByte(0x8000)).toBe(0xAA);
    }
  });

  it('refuses an empty file and one that needs bank switching, and keeps the mounted cartridge', async () => {
    const m = machine();
    await m.services.media.mount(countingCart(), 'game.col');
    expect((await m.services.media.mount(new Uint8Array(0), 'none.col')).ok).toBe(false);
    // A header at the start does not make a whole extra 16K bank stray bytes.
    const banked = new Uint8Array(0xC000);
    banked.set([0xAA, 0x55]);
    for (const image of [banked, new Uint8Array(0x20000), new Uint8Array(0x8004)]) {
      const big = await m.services.media.mount(image, 'mega.col');
      expect(big.ok).toBe(false);
      expect(big.message).toContain('32K');
    }
    expect(m.cartridgeName).toBe('game.col');
    expect((await m.services.media.mount(new Uint8Array(0x8000), 'full.col')).ok).toBe(true);
  });

  it('drops a few stray bytes past the end of a 32K cartridge', async () => {
    const m = machine();
    const dump = new Uint8Array(0x8004).fill(0xEE, 0x8000);
    dump.set(countingCart());
    dump[0x7FFF] = 0x5A;
    expect((await m.services.media.mount(dump, 'overdump.bin')).ok).toBe(true);
    expect(m.memory.cartSize).toBe(0x8000);
    expect(m.memory.readByte(0xFFFF)).toBe(0x5A);
  });

  it('knows both cartridge headers, and says when there is none', async () => {
    expect(cartridgeHeader(Uint8Array.from([0xAA, 0x55]))).toBe('title');
    expect(cartridgeHeader(Uint8Array.from([0x55, 0xAA]))).toBe('direct');
    expect(cartridgeHeader(Uint8Array.from([0xAA]))).toBeNull();
    const r = await machine().services.media.mount(new Uint8Array(0x2000), 'odd.col');
    expect(r.message).toContain('no cartridge header');
  });
});

describe('Colecovision 24K RAM', () => {
  const settings = (fitted: boolean): SettingsView => ({
    get: <T>(key: string, fallback: T): T => (key === 'colecovision-24k-ram' ? fitted : fallback) as T,
  });

  it('restarts the console with its cartridge in when fitted, and only then', async () => {
    const m = machine();
    await m.services.media.mount(countingCart(), 'count.col');
    m.runUntil(3);
    m.applySettings(settings(true));
    expect(m.cpu.pc).toBe(0);
    expect(counter(m)).toBe(0);
    expect(m.cartridgeName).toBe('count.col');
    m.runUntil(3);
    const before = counter(m);
    expect(before).toBeGreaterThan(0);
    // Every edit of any setting pushes them all again.
    m.applySettings(settings(true));
    expect(counter(m)).toBe(before);
  });

  it('is not fitted unless asked for', () => {
    const m = machine();
    m.applySettings({ get: <T>(_key: string, fallback: T): T => fallback });
    expect(m.memory.readByte(0x2000)).toBe(0xFF);
    expect(m.ramExportBytes()).toMatchObject({ filename: 'ram-1k.bin', data: { length: 0x400 } });
  });

  it('exports all 24K', () => {
    const m = machine();
    m.setRamExpansion(true);
    m.memory.writeByte(0x7FFF, 0x5A);
    const { data, filename } = m.ramExportBytes();
    expect(filename).toBe('ram-24k.bin');
    expect(data.length).toBe(0x6000);
    expect(data[0x5FFF]).toBe(0x5A);
  });

  it.each([true, false])('comes back with a snapshot (fitted: %s) and tells the host', async (fitted) => {
    const a = machine();
    a.setRamExpansion(fitted);
    await a.services.media.mount(countingCart(), 'count.col');
    a.runUntil(2);
    a.memory.writeByte(0x2345, 0xA5);
    const state = await a.services.snapshots.save('.cvstate');

    const b = machine();
    b.setRamExpansion(!fitted);
    const told: [string, boolean][] = [];
    // The shell pushes every setting back while the state is going in.
    b.attachHost({
      setFlagSetting: (key: string, on: boolean) => { told.push([key, on]); b.applySettings(settings(on)); },
    } as unknown as MachineHost);
    expect((await b.services.media.mount(state, 'count.cvstate')).ok).toBe(true);
    expect(told).toEqual([['colecovision-24k-ram', fitted]]);
    expect(b.memory.readByte(0x2345)).toBe(fitted ? 0xA5 : 0xFF);
    expect(b.cpu.pc).toBe(a.cpu.pc);
    expect(counter(b)).toBeGreaterThan(0);
    a.runUntil(4); b.runUntil(4);
    expect(counter(b)).toBe(counter(a));
  });
});

describe('Colecovision snapshots', () => {
  it('carries on exactly where it was saved, cartridge included', async () => {
    const a = machine();
    await a.services.media.mount(countingCart(), 'count.col');
    a.runUntil(5);
    a.cpu.portOut(0xC0, 0);              // joystick half selected
    a.cpu.portOut(0xFF, 0x95);           // tone 0 attenuation 5
    const state = await a.services.snapshots.save('.cvstate');
    a.runUntil(7);

    const b = machine();
    const r = await b.services.media.mount(state, 'count.cvstate');
    expect(r).toMatchObject({ ok: true, target: 'snapshot', mediaChanged: true });
    expect(b.cartridgeName).toBe('count.col');
    expect(b.psg.attenuation[0]).toBe(5);
    expect(b.controllers.joystickMode).toBe(true);
    b.runUntil(7);
    expect(counter(b)).toBeGreaterThan(0);
    expect(counter(b)).toBe(counter(a));
    expect(b.cpu.tStates).toBe(a.cpu.tStates);
    expect(b.memory.cartSize).toBe(0x2000);
  });

  // The NMI is the edge of the VDP's interrupt line. A state saved while a
  // game has left it asserted must not make a second edge when it comes back.
  it('does not take an NMI again for an interrupt still waiting', async () => {
    const a = machine();
    a.cpu.portOut(0xBF, 0x60); a.cpu.portOut(0xBF, 0x81);   // display and interrupt on
    a.runUntil(2);
    expect(a.vdp.interruptPending()).toBe(true);
    const state = await a.services.snapshots.save('.cvstate');
    const b = machine();
    expect((await b.services.snapshots.apply(state, 'x.cvstate')).ok).toBe(true);
    let nmis = 0;
    b.cpu.onInterrupt = () => { nmis++; };
    b.runUntil(3);
    expect(nmis).toBe(0);
  });

  it('refuses the other region\'s snapshot without a host to switch models', async () => {
    const state = await machine('colecovision-pal').services.snapshots.save('.cvstate');
    const r = await machine().services.snapshots.apply(state, 'pal.cvstate');
    expect(r.ok).toBe(false);
    expect(r.message).toContain('PAL');
  });

  it('refuses a damaged file and leaves the machine alone', async () => {
    const m = machine();
    await m.services.media.mount(countingCart(), 'count.col');
    m.runUntil(3);
    const state = await m.services.snapshots.save('.cvstate');
    state[state.length - 6] ^= 0xFF;
    const before = m.cpu.tStates;
    expect((await m.services.media.mount(state, 'bad.cvstate')).ok).toBe(false);
    expect(m.cpu.tStates).toBe(before);
    expect(m.cartridgeName).toBe('count.col');
  });
});
