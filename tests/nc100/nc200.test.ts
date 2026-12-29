/**
 * NC200: what it does differently from the NC100, driven through its ports.
 * Expected values are from Amstrad's published I/O description for the machine
 * and what its v2.01 firmware and CP/Mish's drivers write to the same ports.
 */

import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { Nc100Machine } from '@/machines/nc100/nc100-machine.ts';
import { nc100Entry } from '@/machines/nc100/descriptor.ts';
import { NC100_KEYS, NC200_KEYS } from '@/machines/nc100/nc100-keyboard.ts';
import { NC200_KEY_ROWS_DRAWN } from '@/machines/nc100/ui/keyboard/layout.ts';
import { NV_FLUSH_FRAMES, nvKeys } from '@/machines/nc100/nonvolatile.ts';
import { blankFatImage, parseFatFloppy, serializeFatImage } from '@/media/floppy/fat-image.ts';
import type { MachineHost } from '@/machines/machine.ts';
import { expectDamagedRefused, expectExactResume } from '../machines/native-state-harness.ts';

const ROM_SIZE = 512 * 1024;
const RAM_SIZE = 128 * 1024;
const NOON = Date.UTC(2026, 0, 1, 12, 0, 0);
/** Port 20h: the firmware's drive-running and drive-idle values. */
const DRIVE_ON = 0x82, DRIVE_IDLE = 0x86;

/** A machine whose ROM is DI, then JR to itself, so only the test touches the ports. */
function build(program: number[] = [0xf3, 0x18, 0xfe]): Nc100Machine {
  const rom = new Uint8Array(ROM_SIZE);
  rom.set(program);
  const m = new Nc100Machine('nc200');
  m.wallClock = () => NOON;
  m.loadROM(rom);
  m.clearBatteryRam();
  return m;
}

const out = (m: Nc100Machine, port: number, value: number) => m.cpu.portOut(port, value);
const inp = (m: Nc100Machine, port: number) => m.cpu.portIn(port);

describe('NC200 memory and display', () => {
  it('pages 128K of RAM and 512K of ROM', () => {
    const m = build();
    m.memory.rom[31 * 0x4000] = 0x5a;
    out(m, 0x11, 31);
    expect(m.memory.readByte(0x4000)).toBe(0x5a);
    out(m, 0x12, 0x47);
    m.memory.writeByte(0x8000, 0xa5);
    expect(m.memory.ram).toHaveLength(RAM_SIZE);
    expect(m.memory.ram[7 * 0x4000]).toBe(0xa5);
  });

  it('shows 480 by 128 dots from an 8K boundary', () => {
    const m = build();
    out(m, 0x00, 0xf0);                                // A12 is not one of its lines
    m.memory.ram[0xe000] = 0x80;
    m.memory.ram[0xe000 + 127 * 64 + 59] = 0x01;       // the last dot
    m.memory.ram[0xe000 + 60] = 0xff;                  // past the end of a line: unseen
    m.drawScreen();
    const px = m.video.pixels;
    expect([m.frameWidth, m.frameHeight, px.length]).toEqual([480, 128, 480 * 128]);
    expect(m.descriptor.screen.height).toBe(128);
    const lit = [...px.keys()].filter(i => px[i] === m.video.on);
    expect(lit).toEqual([0, 480 * 128 - 1]);
  });

  it('lights the panel while bit 2 of port 70h is 0', () => {
    const m = build();
    out(m, 0x70, 0x01);
    m.drawScreen();
    const lit = m.video.pixels[0];
    out(m, 0x70, 0x05);
    m.drawScreen();
    expect(m.asic.poweredOff).toBe(false);
    expect(m.video.pixels[0]).not.toBe(lit);
  });
});

describe('NC200 status ports', () => {
  it('has the card and battery bits where its firmware looks', () => {
    const m = build();
    expect(inp(m, 0xa0)).toBe(0x90);                   // no card; card battery good
    m.insertCard(new Uint8Array(0x4000), 'a.card', true);
    expect(inp(m, 0xa0)).toBe(0x50);
  });

  it('reads a printer that is ready at port 80h', () => {
    expect(inp(build(), 0x80) & 1).toBe(0);
  });

  it('reads the clock through an address and a data port', () => {
    const m = build();
    const read = (reg: number) => { out(m, 0xd0, reg); return inp(m, 0xd1); };
    out(m, 0xd0, 0x20); out(m, 0xd1, 0x77);
    expect(read(0x20)).toBe(0x77);
    expect(read(0x0b) & 0x06).toBe(0x06);              // binary, 24-hour
    expect(read(0x0d)).toBe(0x80);
  });
});

describe('NC200 interrupts', () => {
  it('reports the key scan on bit 3, which reading the keys does not clear', () => {
    const m = build();
    m.asic.scan(m.asic.nextScanT);
    expect(inp(m, 0x90)).toBe(0xf7);
    inp(m, 0xb9);
    expect(inp(m, 0x90)).toBe(0xf7);
    out(m, 0x90, 0xf7);
    expect(inp(m, 0x90)).toBe(0xff);
  });

  it('makes the On/Off button an interrupt while on and a restart while off', () => {
    const m = build();
    out(m, 0x60, 0x10);
    m.pressPower();
    expect(inp(m, 0x90)).toBe(0xef);
    expect(m.asic.irqLine).toBe(true);
    out(m, 0x70, 0x00);
    expect(m.asic.poweredOff).toBe(true);
    m.pressPower();
    expect(m.asic.poweredOff).toBe(false);
    expect(m.cpu.pc).toBe(0);
  });
});

describe('NC200 keyboard', () => {
  it('has a cell for each key and no two alike', () => {
    const cells = Object.values(NC200_KEYS).map(([row, bit]) => row * 8 + bit);
    expect(new Set(cells).size).toBe(64);
    expect(Math.min(...cells)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...cells)).toBeLessThan(80);
  });

  it('differs from the NC100 in eight keys of the top row', () => {
    const moved = Object.keys(NC100_KEYS).filter((k) => {
      const id = k as keyof typeof NC100_KEYS;
      return NC100_KEYS[id].join() !== NC200_KEYS[id].join();
    });
    expect(moved.sort()).toEqual(['0', '4', '5', '6', '7', '8', '9', '='].sort());
  });

  it.each([['4', 0, 0x04], ['9', 1, 0x80], ['5', 2, 0x10], ['6', 2, 0x40], ['8', 4, 0x01], ['7', 4, 0x02], ['=', 7, 0x02], ['0', 9, 0x02]])(
    'types %s at row %i', (key, row, bit) => {
      const m = build();
      m.keyboard.handleEvent({ code: 'Unidentified', key, repeat: false } as never, true);
      m.keyboard.matrixRead();
      expect(inp(m, 0xb0 + row)).toBe(bit);
    });

  it('holds the key bytes still between scans, for a program that reads them twice', () => {
    const m = build();
    const pass = () => Array.from({ length: 10 }, (_, i) => inp(m, 0xb0 + i));
    m.keyboard.charDown('E');
    const shift = [0x01, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    expect(pass()).toEqual(shift);
    expect(pass()).toEqual(shift);
    m.keyboard.scan();
    const shiftE = [0x01, 0, 0, 0x10, 0, 0, 0, 0, 0, 0];
    expect(pass()).toEqual(shiftE);
    expect(pass()).toEqual(shiftE);
  });

  it('draws its caps over the same cells, Up in white for the spreadsheet', () => {
    const drawn = NC200_KEY_ROWS_DRAWN.flat();
    expect(drawn).toHaveLength(64);
    for (const k of drawn) expect(k.cell, String(k.id)).toEqual(NC200_KEYS[k.id]);
    expect(drawn.find(k => k.id === 'Up')).toMatchObject({ colour: 'white', legends: ['Spread'] });
  });
});

describe('NC200 floppy', () => {
  const command = (m: Nc100Machine, ...bytes: number[]) => {
    for (const b of bytes) {
      expect(inp(m, 0xe0) & 0xc0, 'ready for a command byte').toBe(0x80);
      out(m, 0xe1, b);
    }
  };
  /** A disk whose every sector starts with its track, side and number. */
  function dosDisk(): Uint8Array {
    const data = serializeFatImage(blankFatImage());
    for (let lba = 14; lba < 1440; lba++) {
      data.set([Math.floor(lba / 18), Math.floor(lba / 9) % 2, lba % 9 + 1], lba * 512);
    }
    return data;
  }
  async function withDisk(): Promise<Nc100Machine> {
    const m = build();
    const result = await m.services.media.mount(dosDisk(), 'work.img');
    expect(result).toMatchObject({ ok: true, target: 'a' });
    out(m, 0x20, DRIVE_ON);
    out(m, 0x30, 0x00);
    return m;
  }

  it('turns the motor with both ports, and stops it with either', () => {
    const m = build();
    out(m, 0x20, DRIVE_ON);
    expect(m.fdc.motorOn).toBe(false);                 // port 30h is FFh after a reset
    out(m, 0x30, 0x10);
    expect(m.fdc.motorOn).toBe(true);
    out(m, 0x20, DRIVE_IDLE);
    expect(m.fdc.motorOn).toBe(false);
    out(m, 0x20, DRIVE_ON);
    out(m, 0x30, 0xff);
    expect(m.fdc.motorOn).toBe(false);
  });

  it('reads a PC sector, ended by the terminal count at port 20h', async () => {
    const m = await withDisk();
    command(m, 0x0f, 0x00, 40);                        // SEEK
    command(m, 0x08);                                  // SENSE INTERRUPT STATUS
    expect([inp(m, 0xe1), inp(m, 0xe1)]).toEqual([0x20, 40]);
    command(m, 0x66, 0x04, 40, 1, 5, 2, 9, 0x1b, 0xff);  // READ DATA, side 1, sector 5
    const got = Array.from({ length: 512 }, () => inp(m, 0xe1));
    expect(got.slice(0, 3)).toEqual([40, 1, 5]);
    out(m, 0x20, DRIVE_ON | 1);
    out(m, 0x20, DRIVE_ON);
    expect(inp(m, 0xe0) & 0xf0).toBe(0xd0);            // results waiting
    expect(Array.from({ length: 7 }, () => inp(m, 0xe1))[0] & 0xc0).toBe(0);
    expect(inp(m, 0xe0) & 0xd0).toBe(0x80);
  });

  it('interrupts on bit 5 a tenth of a millisecond after the controller does', async () => {
    const m = await withDisk();
    command(m, 0x07, 0x00);                            // RECALIBRATE
    const due = m.asic.fdcIrqAt;
    expect((due - m.cpu.tStates) / 4.606).toBeCloseTo(100, 0);
    m.asic.tickFdc(due - 1);
    expect(inp(m, 0x90) & 0x20).toBe(0x20);
    m.asic.tickFdc(due);
    expect(inp(m, 0x90) & 0x20).toBe(0);
    out(m, 0x90, 0xdf);
    expect(inp(m, 0x90) & 0x20).toBe(0x20);
  });

  it('saves a PC disk as a PC image, and a program disk as DSK', async () => {
    const m = await withDisk();
    const saved = m.services.disks.save('a')!;
    expect(saved.name).toBe('work.img');
    expect(saved.data).toEqual(dosDisk());

    // The firmware numbers a program disk's sectors 2 to 10.
    const image = parseFatFloppy(dosDisk())!;
    for (const side of image.tracks[0]) {
      for (const s of side!.sectors) s.r++;
      side!.sectorMap = new Map(side!.sectors.map((s, i) => [s.r, i]));
    }
    m.services.disks!.insert('a', image, 'prog.dsk');
    const program = m.services.disks!.save('a')!;
    expect(program.name).toBe('prog.dsk');
    const back = parseFatFloppy(program.data)!;
    expect(back.tracks[0][0]!.sectors.map(s => s.r).sort((a, b) => a - b)).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('is not on an NC100', async () => {
    const m = new Nc100Machine('nc100');
    expect(m.services.disks.drives.map(d => d.id)).toEqual(['card']);
    expect(() => m.services.disks.insert('a', parseFatFloppy(dosDisk())!, 'work.img')).toThrow();
    expect(await m.services.media.mount(dosDisk(), 'work.img')).toMatchObject({ ok: false });
    expect(m.cpu.portIn(0xe0)).toBe(0xff);
  });
});

describe('NC200 battery-backed memory', () => {
  it('is kept apart from an NC100\'s', () => {
    const a = Object.values(nvKeys('nc100')), b = Object.values(nvKeys('nc200'));
    expect(a.filter(k => b.includes(k))).toEqual([]);
  });

  it('is saved as the switch-off leaves it, without disturbing the machine or the disk', async () => {
    // At 0: page RAM, IM 1, enable the On/Off interrupt, then count at C000h.
    // At 38h: sign C100h, and switch off.
    const m = build([
      0x3e, 0x43, 0xd3, 0x13, 0x31, 0x00, 0xf0, 0x3e, 0x10, 0xd3, 0x60, 0xed, 0x56, 0xfb,
      0x21, 0x00, 0xc0, 0x34, 0x18, 0xfd,
    ]);
    m.memory.rom.set([0x3e, 0xa5, 0x32, 0x00, 0xc1, 0xaf, 0xd3, 0x70, 0x76], 0x38);
    const saves = new Map<string, Uint8Array | null>();
    const host: MachineHost = {
      setStatus() {}, async requestModel() { return false; },
      persistMedia(kind, data) { saves.set(kind, data); },
      restoreMedia: async () => null,
    };
    m.attachHost(host);
    await m.restorePersisted();
    for (let i = 0; i < 3; i++) m.tick();
    const { pc, tStates } = m.cpu;
    m.flushNonVolatile(true);
    expect(saves.get(nvKeys('nc200').ram)![0xc100]).toBe(0xa5);
    expect(m.memory.ram[0xc100]).toBe(0);
    expect([m.cpu.pc, m.cpu.tStates, m.asic.poweredOff]).toEqual([pc, tStates, false]);
    expect(inp(m, 0x90) & 0x10).toBe(0x10);
  });
});

describe('NC200 battery-backed memory with the drive running', () => {
  function hosted(m: Nc100Machine) {
    const saves = new Map<string, Uint8Array | null>();
    m.attachHost({
      setStatus() {}, async requestModel() { return false; },
      persistMedia(kind, data) { saves.set(kind, data); },
      restoreMedia: async () => null,
    });
    return saves;
  }

  it('waits for a program that ignores the button until it is done with the disk', () => {
    // At 0: page RAM, start the motor, count for 6.8 million T-states, and only
    // then enable the On/Off interrupt. At 38h: sign C100h, and switch off.
    const m = build([
      0x3e, 0x43, 0xd3, 0x13, 0x31, 0x00, 0xf0, 0x3e, 0x82, 0xd3, 0x20, 0x3e, 0x10, 0xd3, 0x30,
      0x06, 0x04, 0x11, 0x00, 0x00, 0x1b, 0x7a, 0xb3, 0x20, 0xfb, 0x10, 0xf6,
      0x3e, 0x10, 0xd3, 0x60, 0xed, 0x56, 0xfb, 0x18, 0xfe,
    ]);
    m.memory.rom.set([0x3e, 0xa5, 0x32, 0x00, 0xc1, 0xaf, 0xd3, 0x70, 0x76], 0x38);
    m.tick();
    expect(m.asic.motorOn).toBe(true);
    m.reset();
    expect(m.memory.ram[0xc100]).toBe(0xa5);
  });

  it('puts off a routine save until the drive stops', async () => {
    const m = build();
    const saves = hosted(m);
    await m.restorePersisted();
    m.memory.ram[0x200] = 1;
    out(m, 0x20, DRIVE_ON);
    out(m, 0x30, 0x10);
    for (let i = 0; i < 2 * NV_FLUSH_FRAMES; i++) m.tick();
    expect(saves.size).toBe(0);
    out(m, 0x30, 0xff);
    m.tick();
    expect(saves.get(nvKeys('nc200').ram)![0x200]).toBe(1);
  });
});

describe('NC200 snapshots', () => {
  const make = () => {
    // Pages RAM in, then counts through the display.
    const m = build([
      0x3e, 0x43, 0xd3, 0x13, 0x3e, 0xc0, 0xd3, 0x00, 0x21, 0x00, 0xc0,
      0x34, 0x23, 0x7c, 0xe6, 0x1f, 0xf6, 0xc0, 0x67, 0x18, 0xf6,
    ]);
    return m;
  };

  it('resume exactly', async () => {
    await expectExactResume({
      make, ext: '.nc100state', before: 10, after: 10,
      prepare: (m) => { out(m, 0x70, 0x05); out(m, 0x20, DRIVE_ON); },
      scramble: (m) => { m.memory.ram.fill(0x5a); out(m, 0x70, 0x01); out(m, 0x20, DRIVE_IDLE); },
    });
  });

  it('refuse a damaged file', async () => { await expectDamagedRefused(make, '.nc100state'); });

  it('carry the disk', async () => {
    const a = make();
    await a.services.media.mount(serializeFatImage(blankFatImage()), 'work.img');
    const saved = await a.services.snapshots!.save('.nc100state');
    const b = make();
    await b.services.media.mount(saved!, 'x.nc100state');
    expect(b.services.disks!.drives[0]).toMatchObject({ loaded: true, mediaName: 'work.img' });
  });
});

describe('NC200 ROM', () => {
  it('is known from another 512K image by the name inside it', () => {
    const rom = new Uint8Array(ROM_SIZE);
    expect(nc100Entry.detectModelForRom(rom)).toBeNull();
    rom.set(new TextEncoder().encode('   Amstrad NC200          '), 0x4010);
    expect(nc100Entry.detectModelForRom(rom)).toBe('nc200');
  });
});

const ROM = 'mcp/.cache/nc100/nc200.rom';

describe.skipIf(!existsSync(ROM))('NC200 real firmware', () => {
  type Key = keyof typeof NC200_KEYS;
  const frames = (m: Nc100Machine, n: number) => { for (let i = 0; i < n; i++) m.tick(); };

  function start(): Nc100Machine {
    const m = build();
    const rom = new Uint8Array(readFileSync(ROM));
    expect(nc100Entry.detectModelForRom(rom)).toBe('nc200');
    m.loadROM(rom);
    m.clearBatteryRam();
    frames(m, 80);
    return m;
  }

  /** Hold the keys down together, first to last, then let go and wait. */
  function chord(m: Nc100Machine, keys: Key[], wait = 80): void {
    for (const k of keys) { m.keyboard.setCell(NC200_KEYS[k], true); frames(m, 3); }
    for (const k of keys) m.keyboard.setCell(NC200_KEYS[k], false);
    frames(m, wait);
  }

  function type(m: Nc100Machine, text: string): void {
    for (const ch of text) {
      m.keyboard.charDown(ch); frames(m, 4);
      m.keyboard.charUp(ch); frames(m, 4);
    }
  }

  const TEXT = 'Hello World 1234567890 -=!"#\'@;:/?$%^&*()_+[]{}~<>|\\';

  /** Yellow and red for the word processor, red for a new document, and its name. */
  function writeDocument(m: Nc100Machine): void {
    chord(m, ['Function', 'Left']);
    chord(m, ['Left']);
    type(m, 'NOTE');
    chord(m, ['Return']);
    type(m, TEXT);
  }

  it('starts at its menu', () => {
    const text = start().ocrScreenForMcp();
    for (const word of ['WORD PROCESSOR', 'SPREADSHEET', 'CALCULATOR', 'YELLOW & WHITE']) expect(text).toContain(word);
  }, 20_000);

  it('gets every character that is typed', () => {
    const m = start();
    writeDocument(m);
    const text = m.ocrScreenForMcp()!;
    expect(text).toContain('Document NOTE');
    expect(text).toContain(TEXT);
  }, 20_000);

  it('writes a document to a PC disk, and keeps it through a reset part-way', async () => {
    const m = start();
    await m.services.media.mount(serializeFatImage(blankFatImage()), 'work.img');
    writeDocument(m);
    chord(m, ['Stop']);
    chord(m, ['Function', 'L']);                       // list the documents
    chord(m, ['Space']);                               // mark it
    chord(m, ['Menu']);
    chord(m, ['C']);                                   // copy marked files to disk
    chord(m, ['Y'], 300);
    const disk = Buffer.from(m.services.disks!.save('a')!.data);
    expect(disk.includes('NOTEBOOK   ')).toBe(true);   // its own directory
    expect(disk.includes('NOTE       ')).toBe(true);
    expect(disk.includes(TEXT)).toBe(true);

    chord(m, ['Menu']);
    chord(m, ['L'], 20);                               // list disk files
    expect(m.asic.motorOn).toBe(true);
    m.reset();
    frames(m, 80);
    chord(m, ['Function', 'L']);
    expect(m.ocrScreenForMcp()).toMatch(/^\s*NOTE\s*$/m);
  }, 20_000);
});
