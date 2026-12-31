/**
 * Colecovision media and snapshots: which cartridge files are taken, and that
 * a `.cvstate` brings back the machine it was saved from.
 */
import { describe, it, expect } from 'vitest';
import { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';
import { autoControllers, autoExpansion, cartridgeHeader } from '@/machines/colecovision/cartridge.ts';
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

  it('refuses an empty file and a board it does not know, and keeps the mounted cartridge', async () => {
    const m = machine();
    await m.services.media.mount(countingCart(), 'game.col');
    expect((await m.services.media.mount(new Uint8Array(0), 'none.col')).ok).toBe(false);
    // A header at the start does not make a whole extra 16K bank stray bytes.
    const banked = new Uint8Array(0xC000);
    banked.set([0xAA, 0x55]);
    // A MegaCart's size, but with its header in the first bank, not the last.
    const wrongEnd = new Uint8Array(0x20000);
    wrongEnd.set([0xAA, 0x55]);
    const tooBig = new Uint8Array(0x200000);
    tooBig.set([0xAA, 0x55], 0x1FC000);
    for (const image of [banked, wrongEnd, tooBig, new Uint8Array(0x20000), new Uint8Array(0x8004)]) {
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

describe('Colecovision memory expansion', () => {
  const settings = (choice: string): SettingsView => ({
    get: <T>(key: string, fallback: T): T => (key === 'colecovision-expansion' ? choice : fallback) as T,
  });

  it('restarts the console with its cartridge in when changed, and only then', async () => {
    const m = machine();
    await m.services.media.mount(countingCart(), 'count.col');
    m.runUntil(3);
    m.applySettings(settings('ram24k'));
    expect(m.cpu.pc).toBe(0);
    expect(counter(m)).toBe(0);
    expect(m.cartridgeName).toBe('count.col');
    m.runUntil(3);
    const before = counter(m);
    expect(before).toBeGreaterThan(0);
    // Every edit of any setting pushes them all again.
    m.applySettings(settings('ram24k'));
    expect(counter(m)).toBe(before);
  });

  it('left to itself, fits the Super Game Module with its RAM switched out', async () => {
    const m = machine();
    m.applySettings({ get: <T>(_key: string, fallback: T): T => fallback });
    await m.services.media.mount(countingCart(), 'count.col');
    expect(m.memory.expansion).toBe('sgm');
    expect(m.memory.readByte(0x2000)).toBe(0xFF);
    expect(m.ramExportBytes()).toMatchObject({ filename: 'ram-1k.bin', data: { length: 0x400 } });
  });

  // The CRC-32s are the TOSEC images'. A CRC can be forged by four bytes, so
  // the list is checked by number and the choice through the machine's own.
  it('knows the programs that need the 24K RAM, and the one that needs nothing there', () => {
    for (const crc of [0xDA521D6D, 0xB42F4E5B, 0x4280E9F1, 0x54F7F145, 0xD849705B, 0x529FBBAF, 0xB1215C7A]) {
      expect(autoExpansion(crc)).toBe('ram24k');
    }
    expect(autoExpansion(0xEF25AF90)).toBe('none');
    expect(autoExpansion(0)).toBe('sgm');
  });

  // The boxes of these say which controller they are for; the CRC-32s are TOSEC's.
  it('knows the games made for the wheel, the ball and the Super Action Controllers', () => {
    expect([0x6CA80B63, 0x56C358A6, 0x4025AC94].map(autoControllers)).toEqual(['wheel', 'wheel', 'wheel']);
    expect([0x53D2651C, 0x5F20BF49].map(autoControllers)).toEqual(['roller', 'roller']);
    expect([0x9C551386, 0x046F4B70, 0x43F03C6F, 0x62619DC0, 0xACAC69DD].map(autoControllers)).toEqual(Array(5).fill('super-action'));
    expect(autoControllers(0x002B22D4), "Bump 'n' Jump asks which").toBe('hand');
  });

  it('keeps the controllers the user chose when a cartridge goes in, and goes by the cartridge on Auto', async () => {
    const m = machine();
    m.setControllers('roller');
    await m.services.media.mount(countingCart(), 'count.col');
    expect(m.controllers.kind).toBe('roller');
    m.setControllers('auto');
    expect(m.controllers.kind).toBe('hand');
  });

  it('exports all 24K', () => {
    const m = machine();
    m.setExpansion('ram24k');
    m.memory.writeByte(0x7FFF, 0x5A);
    const { data, filename } = m.ramExportBytes();
    expect(filename).toBe('ram-24k.bin');
    expect(data.length).toBe(0x6000);
    expect(data[0x5FFF]).toBe(0x5A);
  });

  it.each(['none', 'ram24k', 'sgm'] as const)('%s comes back with a snapshot, and the host is told', async (kind) => {
    const a = machine();
    a.setExpansion(kind);
    await a.services.media.mount(countingCart(), 'count.col');
    a.runUntil(2);
    a.cpu.portOut(0x53, 1);
    a.memory.writeByte(0x2345, 0xA5);
    a.cpu.portOut(0x50, 8); a.cpu.portOut(0x51, 0x0C);
    const state = await a.services.snapshots.save('.cvstate');

    const b = machine();
    const other = kind === 'none' ? 'ram24k' : 'none';
    b.setExpansion(other);
    const told: [string, string][] = [];
    // The shell pushes every setting back while the state is going in.
    b.attachHost({
      setTextSetting: (key: string, value: string) => { told.push([key, value]); b.applySettings(settings(value)); },
    } as unknown as MachineHost);
    expect((await b.services.media.mount(state, 'count.cvstate')).ok).toBe(true);
    expect(told).toEqual([['colecovision-expansion', kind]]);
    expect(b.memory.expansion).toBe(kind);
    expect(b.memory.readByte(0x2345)).toBe(kind === 'none' ? 0xFF : 0xA5);
    expect(b.cpu.portIn(0x52)).toBe(kind === 'sgm' ? 0x0C : 0xFF);
    expect(b.cpu.pc).toBe(a.cpu.pc);
    a.runUntil(4); b.runUntil(4);
    expect(b.memory.ramSnapshot()).toEqual(a.memory.ramSnapshot());
  });

  it('a snapshot of what Auto fits leaves the setting on Auto', async () => {
    const state = await machine().services.snapshots.save('.cvstate');
    const b = machine();
    const told: string[] = [];
    b.attachHost({ setTextSetting: (key: string) => { told.push(key); } } as unknown as MachineHost);
    expect((await b.services.media.mount(state, 'x.cvstate')).ok).toBe(true);
    expect(told).toEqual([]);
  });
});

describe('Colecovision MegaCart', () => {
  /** Eight banks. The last, at 0x8000, copies the first byte of banks 5, 2 and
   *  0 to 0x7000 on, and stops. */
  function megaCart(): Uint8Array {
    const image = new Uint8Array(0x20000);
    for (let b = 0; b < 8; b++) image.fill(0x10 + b, b * 0x4000, (b + 1) * 0x4000);
    image.set([
      0xAA, 0x55, 0, 0,
      0x3A, 0xFD, 0xFF, 0x3A, 0x00, 0xC0, 0x32, 0x00, 0x70, // LD A,(FFFD) / (C000) / (7000)
      0x3A, 0xFA, 0xFF, 0x3A, 0x00, 0xC0, 0x32, 0x01, 0x70, // LD A,(FFFA)
      0x3A, 0xF8, 0xFF, 0x3A, 0x00, 0xC0, 0x32, 0x02, 0x70, // LD A,(FFF8)
      0x3A, 0xFB, 0xFF,                                     // LD A,(FFFB)
      0x18, 0xFE,
    ], 7 * 0x4000);
    return image;
  }

  it('boots from its last bank and switches the others', async () => {
    const m = machine();
    expect((await m.services.media.mount(megaCart(), 'mega.col')).ok).toBe(true);
    m.runUntil(1);
    expect([...m.memory.readBlock(0x7000, 3)]).toEqual([0x15, 0x12, 0x10]);
    expect(m.memory.cartBank).toBe(3);
  });

  it('comes back from a snapshot with the same bank in', async () => {
    const a = machine();
    await a.services.media.mount(megaCart(), 'mega.col');
    a.runUntil(1);
    const b = machine();
    expect((await b.services.media.mount(await a.services.snapshots.save('.cvstate'), 'm.cvstate')).ok).toBe(true);
    expect(b.memory.readByte(0xC000)).toBe(0x13);
    expect(b.memory.cartSize).toBe(0x20000);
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
