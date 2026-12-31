/**
 * The TI-99/4A's cartridge port, 32K expansion and joysticks, on the running
 * bus: small programs in place of the console ROM. Bank addresses are the ones
 * real cartridges write: Junkman Junior >6000/>6002, Jungle Hunt >7FFC/>7FFE,
 * I'm Hiding a bank number to >6FFE.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import { packTiCartridge, Ti99Cartridge, unpackTiCartridge } from '@/machines/ti99/cartridge.ts';
import { ti99Entry } from '@/machines/ti99/descriptor.ts';
import { Ti99Joysticks } from '@/machines/ti99/ti99-joysticks.ts';
import { Ti99Keyboard } from '@/machines/ti99/ti99-keyboard.ts';
import type { Ti99Machine } from '@/machines/ti99/ti99-machine.ts';
import type { TiBoard, TiCartridge } from '@/media/cartridge/ti-cartridge.ts';

const createTi99 = await ti99Entry.load();

const K = 1024;
/** ROM whose every byte is the number of its bank. */
const banked = (banks: number, size: number): Uint8Array => Uint8Array.from({ length: banks * size }, (_, i) => Math.floor(i / size));
const cart = (board: TiBoard, rom: Uint8Array, more: Partial<TiCartridge> = {}): TiCartridge =>
  ({ board, rom, grom: new Uint8Array(0), ram: null, note: '', ...more });

let c: Ti99Cartridge;
beforeEach(() => { c = new Ti99Cartridge(); });
const at = (addr: number): number => c.peekByte(addr);

describe('banks', () => {
  it('two: any write picks by bit 1 of its address, wherever it lands', () => {
    c.insert(cart('paged', banked(2, 8 * K)), 'x');
    const seen = [at(0x6000)];
    for (const w of [0x6002, 0x6000, 0x7FFE, 0x7FFC, 0x6003]) { c.writeWord(w, 0); seen.push(at(0x7FFF)); }
    expect(seen).toEqual([0, 1, 0, 1, 0, 1]);
  });

  it('three: made up to four, the last of them empty', () => {
    c.insert(cart('paged', new Uint8Array(24 * K).fill(7)), 'x');
    c.writeWord(0x6004, 0);
    expect(at(0x6000)).toBe(7);
    c.writeWord(0x6006, 0);
    expect(at(0x6000)).toBe(0);
  });

  it('inverted: bank 0 is the last in the file', () => {
    c.insert(cart('inverted', banked(4, 8 * K)), 'x');
    const seen = [at(0x6000)];
    for (const w of [0x6002, 0x6006]) { c.writeWord(w, 0); seen.push(at(0x6000)); }
    expect(seen).toEqual([3, 2, 0]);
  });

  it('go back to the first at power on', () => {
    c.insert(cart('paged', banked(2, 8 * K)), 'x');
    c.writeWord(0x6002, 0);
    c.reset();
    expect(at(0x6000)).toBe(0);
  });
});

describe('MBX', () => {
  beforeEach(() => { c.insert(cart('mbx', banked(4, 4 * K)), 'x'); });

  it('the value written to >6FFE picks what is at >7000; >6000 never moves', () => {
    c.writeWord(0x6FFE, 0x0200);
    expect([at(0x6000), at(0x7000), at(0x7FFF)]).toEqual([0, 2, 2]);
    c.writeWord(0x6FFC, 0x0300);
    c.writeWord(0x7FFE, 0x0100);
    expect(at(0x7000)).toBe(2);
  });

  it('has 1K of RAM from >6C00, the register included', () => {
    c.writeWord(0x6C00, 0x1234);
    c.writeWord(0x6FFE, 0x0356);
    expect([at(0x6BFF), at(0x6C00), at(0x6C01), at(0x6FFE), at(0x6FFF)]).toEqual([0, 0x12, 0x34, 0x03, 0x56]);
  });
});

describe('Mini Memory', () => {
  it('has RAM at >7000 that outlives the power, and ROM below it that no write changes', () => {
    c.insert(cart('minimem', new Uint8Array(4 * K).fill(5)), 'x');
    c.writeWord(0x7000, 0xBEEF);
    c.writeWord(0x6000, 0xBEEF);
    c.reset();
    expect([at(0x7000), at(0x7001), at(0x6000)]).toEqual([0xBE, 0xEF, 5]);
  });
});

describe('one file for the shell to keep', () => {
  it('gives back the same cartridge, and takes nothing else for one', () => {
    const whole = cart('mbx', banked(4, 4 * K), { grom: new Uint8Array([1, 2, 3]) });
    expect(unpackTiCartridge(packTiCartridge(whole))).toEqual(whole);
    expect(unpackTiCartridge(new Uint8Array(8 * K).fill(0xAA))).toBeNull();
    expect(unpackTiCartridge(new Uint8Array(2))).toBeNull();
  });
});

// ── On the machine ─────────────────────────────────────────────────────────

const START = 0x0100;
const MOVB = (from: number, to: number): number[] => [0xD820, from, to];
/** 14 clocks, 8 for each fixed address. */
const MOVB_CLOCKS = 14 + 8 + 8;

function boot(program: number[]): Ti99Machine {
  const image = new Uint8Array(0x8000);
  const put = (addr: number, words: number[]): void => words.forEach((w, i) => { image[addr + i * 2] = w >> 8; image[addr + i * 2 + 1] = w; });
  put(0, [0x83E0, START]);
  put(START, [...program, 0x10FF]);
  const m = createTi99('ti99-4a', null, 'uk') as Ti99Machine;
  m.loadROM(image);
  m.reset();
  return m;
}
function step(m: Ti99Machine): number {
  const from = m.cpu.tStates;
  m.stepInstruction();
  return m.cpu.tStates - from;
}

describe('on the bus', () => {
  it('a write reads the old bank first, and so changes nothing until it is over', () => {
    const m = boot([...MOVB(0x6000, 0x6002), ...MOVB(0x6000, 0x8300)]);
    m.insertCartridge(cart('paged', banked(2, 8 * K)), 'x');
    // A cartridge access costs 4 clocks; the first has a read, a read and a write.
    expect([step(m), m.memory.cartridge.bank, step(m), m.memory.pad[0]]).toEqual([MOVB_CLOCKS + 12, 1, MOVB_CLOCKS + 4, 1]);
  });

  it('a cartridge\'s GROMs answer above the console\'s, and leave with it', () => {
    const m = boot([]);
    const read = (): number => {
      m.memory.grom.writeAddressByte(0x60);
      m.memory.grom.writeAddressByte(0x01);
      return m.memory.grom.readData();
    };
    m.insertCartridge(cart('standard', new Uint8Array(0), { grom: new Uint8Array([1, 0x42]) }), 'x');
    expect(read()).toBe(0x42);
    m.ejectCartridge();
    expect([read(), m.memory.cartridge.fitted]).toEqual([0, false]);
  });

  it.each([0x2000, 0x3FFE, 0xA000, 0xFFFE])('the 32K holds a byte at %i, at 4 clocks an access', addr => {
    const m = boot([...MOVB(0x0000, addr), ...MOVB(addr, 0x8300)]);
    m.setExpansion(true);
    expect([step(m), step(m), m.memory.pad[0]]).toEqual([MOVB_CLOCKS + 8, MOVB_CLOCKS + 4, 0x83]);
  });

  it('without the 32K nothing is kept there', () => {
    const m = boot([...MOVB(0x0000, 0xA000), ...MOVB(0xA000, 0x8300)]);
    m.setExpansion(false);
    step(m);
    step(m);
    expect(m.memory.pad[0]).toBe(0);
  });

  it('the 32K\'s two parts do not overlap', () => {
    const m = boot([]);
    m.setExpansion(true);
    m.memory.writeByte(0x3FFF, 1);
    m.memory.writeByte(0xA000, 2);
    m.memory.writeByte(0xFFFF, 3);
    expect([0x2000, 0x3FFF, 0xA000, 0xFFFF].map(a => m.memory.snapshot()[a])).toEqual([0, 1, 2, 3]);
  });
});

describe('files', () => {
  const part = (n: number, ext: string): string => `Game (1982)(TI)(Part ${n} of 2).${ext}`;
  const dump = (program: number[]): Uint8Array => {
    const d = new Uint8Array(8 * K);
    d.set([0xAA, 1, 0, 0, 0, 0, 0x60, 0x10], 0);
    d.set([0, 0, 0x60, 0x20, 1, 0x41], 0x10);
    d.set(program, 0x20);
    return d;
  };
  const g = dump([0x07, 0x20]), r = dump([0x02, 0xE0, 0x83, 0x00]);

  it('a second part joins the first, and the shell is given both to keep', async () => {
    const m = boot([]);
    const media = m.services.media;
    const first = await media.mount(g, part(1, 'g'));
    expect(first.ok && first.message).toContain('load part 2 of 2');
    const both = await media.mount(r, part(2, 'c'));
    expect([m.memory.cartridge.rom[0x20], m.memory.cartridge.grom[0x20]]).toEqual([0x02, 0x07]);
    const kept = both.ok && !both.replay ? both.cartridge : undefined;
    expect(kept?.name).toBe('Game (1982)(TI)');

    const next = boot([]);
    next.services.roms.cartridge!.insert(kept!.data, kept!.name);
    expect([next.memory.cartridge.rom[0x20], next.memory.cartridge.grom[0x20], next.services.roms.cartridge!.name]).toEqual([0x02, 0x07, kept!.name]);
  });

  it('so do files that differ in their last letter, until the cartridge is taken out', async () => {
    const m = boot([]);
    await m.services.media.mount(r, 'GAMEC.bin');
    await m.services.media.mount(g, 'GAMEG.bin');
    expect([m.memory.cartridge.rom[0x20], m.memory.cartridge.grom[0x20]]).toEqual([0x02, 0x07]);
    m.ejectCartridge();
    await m.services.media.mount(g, 'GAMEG.bin');
    expect(m.memory.cartridge.rom[0x20]).toBe(0);
  });

  it('nor does a file join one that a snapshot has since replaced', async () => {
    const other = boot([]);
    other.insertCartridge(cart('standard', new Uint8Array(8 * K).fill(1)), 'Other');
    const m = boot([]);
    await m.services.media.mount(r, 'GAMEC.bin');
    expect(await m.services.snapshots!.restoreSync!(other.services.snapshots!.saveSync!()!)).toBe(true);
    await m.services.media.mount(g, 'GAMEG.bin');
    expect(m.memory.cartridge.rom[0x20]).not.toBe(0x02);
  });

  it('a part of another cartridge does not', async () => {
    const m = boot([]);
    await m.services.media.mount(g, part(1, 'g'));
    await m.services.media.mount(r, 'Other (Part 2 of 2).c');
    expect(m.memory.cartridge.grom.length).toBe(0);
  });

  it('from an archive of several cartridges, the one picked brings its other half', async () => {
    const m = boot([]);
    const files = [{ name: 'AC.bin', data: r }, { name: 'AG.bin', data: g }, { name: 'B.bin', data: r }];
    expect(await m.services.media.mountArchive!(files, 'all.zip')).toBeNull();
    await m.services.media.mount(r, 'AC.bin');
    expect([m.memory.cartridge.rom.length, m.memory.cartridge.grom.length]).toEqual([8 * K, 8 * K]);
    await m.services.media.mount(r, 'B.bin');
    expect(m.memory.cartridge.grom.length).toBe(0);
  });

  it('a bad file leaves the cartridge that was there', async () => {
    const m = boot([]);
    await m.services.media.mount(r, 'Good.c');
    for (const name of ['Bad.c', 'Bad.rpk', 'Bad.dsk']) expect((await m.services.media.mount(new Uint8Array(0), name)).ok).toBe(false);
    expect(m.memory.cartridge.name).toBe('Good');
  });
});

describe('Mini Memory\'s battery', () => {
  it('keeps the RAM through taking the cartridge out, and hands it to the host', () => {
    const m = boot([]);
    const kept: Uint8Array[] = [];
    m.attachHost({ setStatus: () => {}, persistMedia: (_k: string, d: Uint8Array) => { kept.push(d.slice()); } } as never);
    const mini = cart('minimem', new Uint8Array(4 * K));
    m.insertCartridge(mini, 'Mini');
    m.memory.writeByte(0x7123, 0x99);
    m.ejectCartridge();
    expect(kept.at(-1)?.[0x123]).toBe(0x99);
    m.insertCartridge(mini, 'Mini');
    expect(m.memory.peekByte(0x7123)).toBe(0x99);
  });
});

describe('joysticks', () => {
  it('are columns 6 and 7, rows fire, left, right, down, up', () => {
    const j = new Ti99Joysticks();
    ['fire', 'left', 'right', 'down', 'up'].forEach((d, row) => {
      j.press(d, true, 0);
      expect([j.lowRows(6), j.lowRows(7), j.lowRows(5)]).toEqual([1 << row, 0, 0]);
      j.press(d, false, 0);
    });
    j.press('fire', true, 1);
    expect([j.lowRows(6), j.lowRows(7)]).toEqual([0, 1]);
  });

  it('a contact held by a key and a gamepad opens when both let go', () => {
    const j = new Ti99Joysticks();
    j.press('fire', true, 0, 'key');
    j.press('fire', true, 0, 'pad');
    j.press('fire', false, 0, 'key');
    expect(j.lowRows(6)).toBe(1);
    j.press('fire', false, 0, 'pad');
    expect(j.lowRows(6)).toBe(0);
  });

  it('cannot go up with ALPHA LOCK down, as on the real machine', () => {
    const kb = new Ti99Keyboard();
    kb.joysticks.press('up', true, 0);
    kb.joysticks.press('fire', true, 0);
    kb.alphaLock = true;
    expect(kb.lowRows(6, false)).toBe(0b00001);
    kb.alphaLock = false;
    expect(kb.lowRows(6, false)).toBe(0b10001);
  });
});
