/**
 * The BBC Master Compact: what it leaves out of the Master 128, the EEPROM that
 * keeps its configuration, its digital joystick, its 64K ROM and its drives.
 *
 * Expected results come from Acorn's "Master Compact Service Manual" (October
 * 1986: the ROM and socket numbers, System VIA PB4 and PB5 for the EEPROM, the
 * joystick's pins), "Master Compact Configuration Status" (May 1987) and the
 * Compact's appendix in the "Master Advanced Reference" (the date a machine with
 * no clock gives, OSBYTE 161's sizes, ADVAL's directions, @ over the 0). The
 * *HELP list is off a photograph of a machine. The last block runs the real MOS
 * 5.10 when it is cached under mcp/.cache/bbc.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BbcMachine } from '@/machines/bbc/bbc-machine.ts';
import { bbcDescriptor, bbcEntry } from '@/machines/bbc/descriptor.ts';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';
import { StateReader, StateWriter } from '@/machines/shared/state-io.ts';
import { blankAdfs, serializeAdfs } from '@/media/floppy/adfs.ts';
import { blankSsd, serializeSsd } from '@/media/floppy/ssd.ts';

const DEFAULTS = { get: (_key: string, fallback: unknown) => fallback } as unknown as SettingsView;
const KEY = (code: string, key = code) => ({ code, key, shift: false, ctrl: false, alt: false });

/** A machine whose ROM holds only a reset vector (to &C000), and in each bank
 *  its own number. */
function board(host?: MachineHost): BbcMachine {
  const rom = new Uint8Array(0x10000);
  for (let n = 13; n < 16; n++) rom.fill(n, (n - 12) * 0x4000, (n - 11) * 0x4000);
  rom[0x3FFD] = 0xC0;
  const m = new BbcMachine('bbc-compact', null);
  if (host) m.host = host;
  m.prepare(DEFAULTS);
  m.loadROM(rom);
  m.reset();
  return m;
}

const poke = (m: BbcMachine, addr: number, value: number): void => m.memory.writeByte(addr, value);
const peek = (m: BbcMachine, addr: number): number => m.memory.readByte(addr);

/** Read an EEPROM byte as a program would: SDA is PB4 and SCL PB5. `byDirection`
 *  leaves the port's data low and works the lines with DDRB alone. */
function readEeprom(m: BbcMachine, at: number, byDirection = false): number {
  const lines = (scl: boolean, sda: boolean): void => {
    const high = (scl ? 0x20 : 0) | (sda ? 0x10 : 0);
    if (byDirection) poke(m, 0xFE42, 0x3F & ~high); else poke(m, 0xFE40, high);
  };
  poke(m, 0xFE40, byDirection ? 0 : 0x30);
  poke(m, 0xFE42, byDirection ? 0x0F : 0x3F);
  const start = (): void => { lines(false, true); lines(true, true); lines(true, false); lines(false, false); };
  const clock = (sda: boolean): void => { lines(false, sda); lines(true, sda); lines(false, sda); };
  const send = (byte: number): void => { for (let n = 7; n >= 0; n--) clock(((byte >> n) & 1) !== 0); clock(true); };
  start(); send(0xA0); send(at); start(); send(0xA1);
  if (!byDirection) poke(m, 0xFE42, 0x2F);          // let go of SDA
  let value = 0;
  for (let n = 0; n < 8; n++) {
    lines(true, true);
    value = (value << 1) | ((peek(m, 0xFE40) >> 4) & 1);
    lines(false, true);
  }
  if (!byDirection) poke(m, 0xFE42, 0x3F);
  clock(true); lines(false, false); lines(true, false); lines(true, true);
  return value;
}

describe('the Master Compact\'s board', () => {
  it('is a model with one ROM, two 3.5" drives, a joystick and no tape', async () => {
    expect(bbcEntry.models).toContain('bbc-compact');
    expect(bbcEntry.romSources('bbc-compact')).toEqual(['bbc/mos510.rom']);
    const { ui } = bbcDescriptor('bbc-compact');
    expect([ui.tape, ui.tapeExtensions, ui.joystick, ui.joystickPlayers]).toEqual([undefined, [], true, 1]);
    expect(ui.hiddenPanes).toContain('tape-panel');
    const m = board();
    expect(m.services.tape).toBeNull();
    expect(m.services.disks.drives.length).toBe(2);
    expect((await m.services.media.mount(new Uint8Array(64), 'game.uef')).ok).toBe(false);
    m.destroy();
  });

  it('has its ROM in banks 13 to 15 and RAM in 4 to 7', () => {
    const m = board();
    const bank = (n: number): number => { poke(m, 0xFE30, n); return peek(m, 0x8000); };
    expect([12, 13, 14, 15].map(bank)).toEqual([0, 13, 14, 15]);
    for (let n = 0; n < 16; n++) { poke(m, 0xFE30, n); poke(m, 0x9000, 0x5A); }
    const writable = Array.from({ length: 16 }, (_, n) => n).filter(n => { poke(m, 0xFE30, n); return peek(m, 0x9000) === 0x5A; });
    expect(writable).toEqual([4, 5, 6, 7]);
    m.destroy();
  });

  it('names the free sockets of its board, and the two banks on the connector', () => {
    const m = board();
    const free = m.services.roms.sidewaysSlots.filter(s => s.size === 0).map(s => s.index);
    expect(free).toEqual([2, 3, 8, 0, 1]);
    m.destroy();
  });

  it('pages its memory as the Master does', () => {
    const m = board();
    poke(m, 0xFE30, 0x8D);
    poke(m, 0x8000, 0x12);
    poke(m, 0xFE34, 0x08);
    poke(m, 0xC000, 0x34);
    expect([peek(m, 0xFE30), peek(m, 0xFE34)]).toEqual([0x8D, 0x08]);
    expect([peek(m, 0x8000), peek(m, 0xC000)]).toEqual([0x12, 0x34]);
    m.destroy();
  });

  it('has nothing at the ACIA, the serial ULA and the ADC', () => {
    const m = board();
    poke(m, 0xFE10, 0x85);                          // the Master's cassette motor
    expect(m.cassette.motor).toBe(false);
    for (const addr of [0xFE08, 0xFE09, 0xFE10, 0xFE18, 0xFE19]) expect(peek(m, addr), addr.toString(16)).toBe(0xFF);
    m.destroy();
  });

  it('refuses a DFS disc, saying why, and takes an ADFS one', async () => {
    const m = board();
    const dfs = await m.services.media.mount(serializeSsd(blankSsd(80, false), false), 'game.ssd');
    expect(dfs.ok).toBe(false);
    expect(dfs.message).toMatch(/DFS disc/);
    expect((await m.services.media.mount(serializeAdfs(blankAdfs(80, true)), 'work.adl')).ok).toBe(true);
    m.destroy();
  });
});

describe('the Compact\'s joystick', () => {
  it('pulls User VIA PB0 to PB4 low: fire, left, down, up, right', () => {
    const m = board();
    const press = m.services.input.joystick;
    const seen = ['fire', 'left', 'down', 'up', 'right'].map(dir => {
      press.press(dir, true, '', 0);
      const pins = peek(m, 0xFE60);
      press.press(dir, false, '', 0);
      return ~pins & 0xFF;
    });
    expect(seen).toEqual([0x01, 0x02, 0x04, 0x08, 0x10]);
    expect(peek(m, 0xFE60)).toBe(0xFF);
    m.destroy();
  });

  it('is one stick, all or nothing', () => {
    const m = board();
    const { joystick } = m.services.input;
    expect(joystick.analog).toBeUndefined();
    joystick.press('left', true, '', 1);
    expect(peek(m, 0xFE60)).toBe(0xFF);
    m.destroy();
  });

  it('stays held through BREAK, and is let go with everything else', () => {
    const m = board();
    m.services.input.joystick.press('up', true, '', 0);
    m.reset();
    expect(peek(m, 0xFE60)).toBe(0xF7);
    m.services.input.releaseAll();
    expect(peek(m, 0xFE60)).toBe(0xFF);
    m.destroy();
  });
});

describe('the Compact\'s EEPROM', () => {
  function store(): MachineHost & { saved: Map<string, Uint8Array> } {
    const saved = new Map<string, Uint8Array>();
    return {
      saved,
      persistMedia(kind: string, data: Uint8Array | null) { if (data) saved.set(kind, data); else saved.delete(kind); },
      async restoreMedia(kind: string) { const data = saved.get(kind); return data ? { data, name: '' } : null; },
    } as unknown as MachineHost & { saved: Map<string, Uint8Array> };
  }

  it('is read over System VIA PB4 and PB5, by the port\'s data or its direction', () => {
    const m = board();
    m.eeprom!.data[0x21] = 0xA6;
    expect(readEeprom(m, 0x21)).toBe(0xA6);
    expect(readEeprom(m, 0x21, true)).toBe(0xA6);
    m.destroy();
  });

  it('starts as BASIC in ROM 14 with the ADFS in 13', () => {
    const m = board();
    expect(readEeprom(m, 5)).toBe(0xED);
    m.destroy();
  });

  it('comes back in the next session, saved soon after it changes', async () => {
    const host = store();
    const a = board(host);
    await a.restorePersisted();
    for (let i = 0; i < 100; i++) a.tick();
    expect(host.saved.size).toBe(0);
    a.eeprom!.data[0x20] = 0x77;
    for (let i = 0; i < 100; i++) a.tick();
    expect(host.saved.size).toBe(1);
    const b = board(host);
    await b.restorePersisted();
    expect(b.eeprom!.data[0x20]).toBe(0x77);
    b.restoreConfiguration();
    expect(b.eeprom!.data[0x20]).toBe(0);
    a.destroy();
    b.destroy();
  });

  it('is left alone by a snapshot, which carries the paging and the RAM', () => {
    const a = board();
    a.memory.aux[0] = 0x12;
    poke(a, 0xFE30, 0x85); poke(a, 0xFE34, 0x0D);
    a.eeprom!.data[0x20] = 0x77;
    const w = new StateWriter();
    a.saveState(w, false);
    const b = board();
    b.loadState(new StateReader(w.finish()));
    expect([peek(b, 0xFE30), peek(b, 0xFE34), peek(b, 0x8000)]).toEqual([0x85, 0x0D, 0x12]);
    expect(b.eeprom!.data[0x20]).toBe(0);
    a.destroy();
    b.destroy();
  });
});

describe('the # key', () => {
  it.each(['bbc-b', 'bbc-master', 'bbc-compact'] as const)('is SHIFT+3 on the %s', (model) => {
    const m = new BbcMachine(model, null);
    m.prepare(DEFAULTS);
    m.services.input.charDown('#');
    expect([m.keyboard.isPressed(0, 0), m.keyboard.isPressed(1, 1)]).toEqual([true, true]);
    m.services.input.charUp('#');
    expect([m.keyboard.isPressed(0, 0), m.keyboard.isPressed(1, 1)]).toEqual([false, false]);
    m.destroy();
  });
});

const ROM = resolve(import.meta.dirname, '../mcp/.cache/bbc/mos510.rom');

describe.skipIf(!existsSync(ROM))('through the real MOS 5.10', { timeout: 60_000 }, () => {
  const frames = (m: BbcMachine, n: number): void => { for (let i = 0; i < n; i++) m.tick(); };
  const screen = (m: BbcMachine): string => m.ocrScreenForMcp();
  function machine(): BbcMachine {
    const m = new BbcMachine('bbc-compact', null);
    m.prepare(DEFAULTS);
    m.loadROM(new Uint8Array(readFileSync(ROM)));
    m.reset();
    return m;
  }
  function type(m: BbcMachine, text: string): void {
    for (const ch of text) {
      if (ch === '\n') m.services.input.keyDown(KEY('Enter')); else m.services.input.charDown(ch);
      frames(m, 3);
      if (ch === '\n') m.services.input.keyUp(KEY('Enter')); else m.services.input.charUp(ch);
      frames(m, 3);
    }
    frames(m, 30);
  }

  it('starts in BASIC with the ADFS, and has the ROMs a real one lists', () => {
    const m = machine();
    frames(m, 150);
    expect(screen(m)).toMatch(/Acorn MOS\s+Acorn ADFS\s+BASIC\s+>/);
    type(m, '*HELP\n');
    expect(screen(m)).toMatch(/MOS 5\.10\s+MOS\s+UTILS 1\.10\s+Advanced DFS 2\.10\s+ADFS/);
    m.destroy();
  });

  it('has no clock, and finds 128 bytes of EEPROM', () => {
    const m = machine();
    frames(m, 150);
    type(m, 'PRINT TIME$\n');
    expect(screen(m)).toContain('Fri,31 Dec 1999.23:59:59');
    // OSBYTE 161 with X=255 gives the size in Y, the third byte of USR's four.
    type(m, 'A%=161:X%=255\nPRINT (USR(&FFF4) AND &FF0000) DIV 65536\n');
    expect(screen(m)).toMatch(/^\s+127$/m);
    m.destroy();
  });

  it('keeps what *CONFIGURE sets over a reset', () => {
    const m = machine();
    frames(m, 150);
    type(m, '*CONFIGURE MODE 128\n');
    m.reset();
    frames(m, 150);
    type(m, 'PRINT~HIMEM\n');
    expect(screen(m)).toMatch(/\b8000\b/);
    m.destroy();
  });

  it('sets up an EEPROM that is blank, as itself the configuration it came with', () => {
    const m = machine();
    const mine = m.eeprom!.data.slice();
    m.eeprom!.data.fill(0);
    frames(m, 300);
    expect(screen(m)).toContain('Options reset');
    expect(m.eeprom!.data).toEqual(mine);
    m.destroy();
  });

  it('gives the joystick to ADVAL as an analogue one', () => {
    const m = machine();
    frames(m, 150);
    const read = (dir: string, channel: number): string => {
      m.joystickPress(dir, true, 0);
      frames(m, 40);
      type(m, `CLS\nPRINT ADVAL(${channel})\n`);
      m.joystickPress(dir, false, 0);
      return /^\s+(\d+)$/m.exec(screen(m))?.[1] ?? '';
    };
    expect([read('left', 1), read('right', 1), read('up', 2), read('down', 2)]).toEqual(['65535', '0', '65535', '0']);
    m.destroy();
  });

  it('has @ over the 0', () => {
    const m = machine();
    frames(m, 150);
    type(m, 'PRINT ASC"@",ASC"#"\n');
    expect(screen(m)).toMatch(/64\s+35/);
    m.destroy();
  });

  it('saves to an ADFS disc and loads it back', async () => {
    const m = machine();
    await m.services.media.mount(serializeAdfs(blankAdfs(80, true)), 'blank.adl');
    frames(m, 200);
    type(m, '*MOUNT\n10PRINT 6*7\nSAVE "ANSWER"\n');
    frames(m, 300);
    type(m, 'NEW\n');
    type(m, 'CHAIN "ANSWER"\n');
    frames(m, 300);
    expect(screen(m)).toMatch(/^\s+42$/m);
    m.destroy();
  });
});
