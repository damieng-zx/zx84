/**
 * The Thomson add-ons on both boards, with no Thomson ROM: the game extension
 * (two joysticks and a DAC), the 64K RAM extension and the light pen. Expected
 * values come from the facts in docs/plans/thomson.md, worked out here by hand.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MachineHost, SettingsView } from '@/machines/machine.ts';
import { Mo5Machine } from '@/machines/thomson/mo5-machine.ts';
import { To770Machine } from '@/machines/thomson/to770-machine.ts';

type Settings = Record<string, unknown>;
const viewOf = (settings: Settings): SettingsView => ({
  get: <T,>(key: string, def: T): T => (key in settings ? settings[key] as T : def),
});
const GAME = 'thomson-game-extension', RAM = 'thomson-ram-64k';

const LINE = 64;
/** The first picture line, from the start of the frame. */
const TOP = 64;
const WIDTH = 416, HEIGHT = 287, LEFT_BORDER = 44, TOP_BORDER = 41;

interface Board {
  name: string;
  create: () => Mo5Machine | To770Machine;
  io: number;
  romBase: number;
  /** The system PIA's control register for the light pen. */
  penControl: number;
  /** Which edge the monitor uses, with the interrupt on and the port selected. */
  penEnabled: number;
  penPort: number;
  button: readonly [number, number];
  delay: number;
}
const BOARDS: Board[] = [
  { name: 'MO5', create: () => new Mo5Machine(), io: 0xA7C0, romBase: 0xC000,
    penControl: 0xA7C2, penEnabled: 0x07, penPort: 0xA7C0, button: [0xA7C0, 0x20], delay: 12 },
  { name: 'TO7/70', create: () => new To770Machine(), io: 0xE7C0, romBase: 0xE800,
    penControl: 0xE7CB, penEnabled: 0x05, penPort: 0xE7C9, button: [0xE7C3, 0x02], delay: 17 },
];

describe.each(BOARDS)('$name add-ons', ({ create, io, romBase, penControl, penEnabled, penPort, button, delay }) => {
  let m: Mo5Machine | To770Machine;
  const poke = (a: number, v: number) => m.memory.writeByte(a, v);
  const peek = (a: number) => m.memory.readByte(a);
  const DATA_A = io + 0x0C, DATA_B = io + 0x0D, CTRL_A = io + 0x0E, CTRL_B = io + 0x0F;
  const joy = (dir: string, down: boolean, player = 0, source?: string) =>
    m.services.input.joystick!.press(dir, down, '', player, source);
  const IRQ = 0x6200, FIRQ = 0x6300;

  /** LDS #9F00; ANDCC #AF; spin, with IRQ and FIRQ handlers that spin too. */
  function start(): void {
    const rom = new Uint8Array(m.memory.rom.length).fill(0x12);
    const vector = (addr: number, to: number) => rom.set([to >> 8, to & 0xFF], addr - romBase);
    vector(0xFFFE, 0x6100); vector(0xFFF8, IRQ); vector(0xFFF6, FIRQ);
    m.loadROM(rom);
    m.reset();
    [0x10, 0xCE, 0x9F, 0x00, 0x1C, 0xAF, 0x20, 0xFE].forEach((b, i) => poke(0x6100 + i, b));
    for (const at of [IRQ, FIRQ]) { poke(at, 0x20); poke(at + 1, 0xFE); }
  }
  /** Point both game registers at their data. */
  const selectData = () => { poke(CTRL_A, 0x04); poke(CTRL_B, 0x04); };

  beforeEach(() => { m = create(); start(); });
  afterEach(() => m.destroy());

  describe('joysticks', () => {
    it('give a 0 for each direction, the first in the low half', () => {
      selectData();
      expect(peek(DATA_A)).toBe(0xFF);
      const seen: number[] = [];
      for (const player of [0, 1]) {
        for (const dir of ['up', 'down', 'left', 'right']) {
          joy(dir, true, player); seen.push(peek(DATA_A)); joy(dir, false, player);
        }
      }
      expect(seen).toEqual([0xFE, 0xFD, 0xFB, 0xF7, 0xEF, 0xDF, 0xBF, 0x7F]);
    });

    it('cannot be pushed two opposite ways at once', () => {
      selectData();
      joy('left', true); joy('right', true); joy('up', true);
      expect(peek(DATA_A)).toBe(0xFE);
      joy('left', false);
      expect(peek(DATA_A)).toBe(0xF6);
      joy('down', true);
      expect(peek(DATA_A)).toBe(0xF7);
    });

    it('stay pushed until every source lets go', () => {
      selectData();
      joy('up', true, 0, 'key'); joy('up', true, 0, 'pad'); joy('up', false, 0, 'key');
      expect(peek(DATA_A)).toBe(0xFE);
      joy('up', false, 0, 'pad');
      expect(peek(DATA_A)).toBe(0xFF);
    });

    it('have their buttons on port B: 6 and 7 the main ones, 2 and 3 the second', () => {
      selectData();
      const seen = [peek(DATA_B)];
      for (const [dir, player] of [['fire', 0], ['fire', 1], ['fire2', 0], ['fire2', 1]] as const) {
        joy(dir, true, player); seen.push(peek(DATA_B)); joy(dir, false, player);
      }
      expect(seen).toEqual([0xCC, 0x8C, 0x4C, 0xC8, 0xC4]);
    });

    it('press a button into its control line: flag 6 for the main one, 7 for the second', () => {
      selectData();
      const pressed = (dir: string, player: number, ctrl: number, data: number) => {
        peek(data);
        const before = peek(ctrl);
        joy(dir, true, player); joy(dir, false, player);
        return [before, peek(ctrl)];
      };
      expect(pressed('fire', 0, CTRL_A, DATA_A)).toEqual([0x04, 0x44]);
      expect(pressed('fire2', 0, CTRL_A, DATA_A)).toEqual([0x04, 0x84]);
      expect(pressed('fire', 1, CTRL_B, DATA_B)).toEqual([0x04, 0x44]);
      expect(pressed('fire2', 1, CTRL_B, DATA_B)).toEqual([0x04, 0x84]);
    });

    it('interrupt on IRQ, not FIRQ', () => {
      m.runUntil(1);
      poke(CTRL_A, 0x05);
      joy('fire2', true);
      peek(CTRL_A);
      m.runUntil(1);
      expect(m.cpu.pc).toBe(IRQ);
    });

    it('are let go with the keyboard', () => {
      selectData();
      joy('up', true); joy('fire', true);
      m.services.input.releaseAll();
      expect([peek(DATA_A), peek(DATA_B)]).toEqual([0xFF, 0xCC]);
    });
  });

  it('turns the six low bits of port B into sound, once they are outputs', () => {
    poke(CTRL_B, 0x04); poke(DATA_B, 0xFF);
    expect(m.game.soundLevel).toBe(0);
    poke(CTRL_B, 0); poke(DATA_B, 0x3F); poke(CTRL_B, 0x04);
    const levels = [0xFF, 0x20, 0x01, 0xC0].map((v) => { poke(DATA_B, v); return m.game.soundLevel; });
    expect(levels).toEqual([63 / 32, 1, 1 / 32, 0]);
    // The buttons still read beside the bits put out.
    poke(DATA_B, 0x15); joy('fire', true);
    expect(peek(DATA_B)).toBe(0x95);
  });

  it('has nothing at the game registers with the extension out, and it comes back reset', () => {
    selectData();
    m.applySettings(viewOf({ [GAME]: false }));
    joy('up', true);
    poke(CTRL_A, 0x05);
    expect([DATA_A, DATA_B, CTRL_A, CTRL_B].map(peek)).toEqual([0xFF, 0xFF, 0xFF, 0xFF]);
    m.applySettings(viewOf({}));
    expect([CTRL_A, CTRL_B].map(peek)).toEqual([0, 0]);
    selectData();
    expect(peek(DATA_A)).toBe(0xFE);
  });

  it('gives the buzzer and the DAC their volumes, and the buzzer all of it alone', () => {
    const volumes = { 'beeper-volume': 50, 'dac-volume': 150 };
    m.applySettings(viewOf({ ...volumes, [GAME]: true }));
    expect([m.mixer.beeperGain, m.mixer.auxGain]).toEqual([0.5, 1.5]);
    m.applySettings(viewOf({ ...volumes, [GAME]: false }));
    expect(m.mixer.beeperGain).toBe(1);
  });

  describe('RAM extension', () => {
    it('is out unless asked for, adds four banks, and starts the machine blank', () => {
      const own = m.memory.ramBankCount;
      m.memory.ram[0x7000] = 0x55;
      m.applySettings(viewOf({ [RAM]: true }));
      expect(m.memory.ramBankCount).toBe(own + 4);
      expect(m.memory.ram[0x7000]).toBe(0);
      expect(m.ramExportBytes().data.length).toBe((own + 4) * 0x4000);
      const banks = Array.from({ length: own + 4 }, (_, n) => m.memory.getRamBank(n));
      banks.forEach((bank, n) => { bank[7] = n + 1; });
      expect(banks.map((bank) => bank[7])).toEqual(banks.map((_, n) => n + 1));
    });

    it('keeps its contents when another setting changes', () => {
      m.applySettings(viewOf({ [RAM]: true }));
      m.memory.getRamBank(m.memory.ramBankCount - 1)[9] = 0x77;
      m.applySettings(viewOf({ [RAM]: true, volume: 10 }));
      expect(m.memory.getRamBank(m.memory.ramBankCount - 1)[9]).toBe(0x77);
    });

    it.each([[true, false], [false, true]])(
      'stays as a snapshot had it (joysticks %s, RAM %s)', async (game, ram) => {
        m.applySettings(viewOf({ [GAME]: game, [RAM]: ram }));
        const last = m.memory.ramBankCount - 1;
        m.memory.getRamBank(last)[0x123] = 0x5A;
        m.memory.writeByte(0x7123, 0xA5);
        const saved = await m.services.snapshots.save('.thomsonstate');

        const settings: Settings = { [GAME]: !game, [RAM]: !ram };
        const copy = create();
        copy.loadROM(m.memory.rom);
        copy.applySettings(viewOf(settings));
        // Like the shell, store a setting and push the whole set back at once.
        const store = (key: string, value: unknown) => { settings[key] = value; copy.applySettings(viewOf(settings)); };
        copy.attachHost({ setStatus: () => {}, setFlagSetting: store } as unknown as MachineHost);
        expect((await copy.services.snapshots.apply(saved, 'a.thomsonstate')).ok).toBe(true);
        copy.stop();
        copy.applySettings(viewOf({ ...settings, volume: 5 }));

        expect(settings).toEqual({ [GAME]: game, [RAM]: ram });
        expect([copy.gameFitted, copy.memory.extension.fitted]).toEqual([game, ram]);
        expect(copy.memory.getRamBank(last)[0x123]).toBe(0x5A);
        expect(copy.memory.readByte(0x7123)).toBe(0xA5);
        copy.destroy();
      });
  });

  describe('light pen', () => {
    /** Hold the tip over a pixel counted from the top left of the picture. */
    const point = (x: number, y: number) => m.services.input.lightSensor!.aim({
      x: (LEFT_BORDER + x + 0.5) / WIDTH, y: (TOP_BORDER + y + 0.5) / HEIGHT });
    const position = () => peek(io + 0x24) << 8 | peek(io + 0x25);

    /** Run to the `n`th detection of a frame with the tip at (x, y): the cycle of
     *  the frame at which the CPU is in the FIRQ handler, and the position. */
    function detect(x: number, y: number, n = 1): { t: number; position: number } {
      m.runUntil(1);
      point(x, y);
      m.breakpoints.add(FIRQ);
      for (let i = 1; ; i++) {
        poke(penControl, penEnabled); peek(penPort);
        m.tick();
        expect(m.breakpointHit).toBe(FIRQ);
        if (i === n) return { t: m.beam().t, position: position() };
        // Back to the main program, as RTI would.
        m.cpu.pc = 0x6100;
      }
    }

    it.each([[0, 0], [100, 50], [319, 100], [200, 197]])(
      'interrupts by FIRQ as the beam passes (%i, %i), first on the line above', (x, y) => {
        const { t, position } = detect(x, y);
        const beam = (TOP + y - 1) * LINE + Math.floor((x + delay) / 8);
        // The spin loop is 3 cycles and FIRQ takes 10 to enter.
        expect(t).toBeGreaterThanOrEqual(beam + 9);
        expect(t).toBeLessThanOrEqual(beam + 14);
        expect(position).toBe(((y - 1) * 320 + x + delay) & 0xFFFF);
      });

    it('latches 320 more on each line, for four lines', () => {
      const first = (49 * 320) + 100 + delay;
      expect([1, 2, 3, 4].map((n) => { const p = detect(100, 50, n).position; m.breakpoints.clear(); m.reset(); start(); return p; }))
        .toEqual([first, first + 320, first + 640, first + 960]);
      point(100, 50);
      m.runUntil(2);
      expect(position()).toBe(first + 960);
    });

    it('holds the line status it latched while bit 0 of the first register is set', () => {
      // The detector fires in cell 10 of the picture: bit 3 of the cycle, and inside.
      detect(80 - delay, 50);
      const { gate } = m;
      poke(io + 0x24, 1);
      expect([0, 20, 45, 60].map((t) => gate.read(2, t))).toEqual([0xC0, 0xC0, 0xC0, 0xC0]);
      poke(io + 0x24, 0);
      expect([0, 10, 45, 60].map((t) => gate.read(2, t))).toEqual([0x40, 0xC0, 0x80, 0x80]);
    });

    it('sees nothing off the screen, and nothing where the monitor takes the border for the picture', () => {
      poke(io + 0x24, 0);
      point(100, 50); m.runUntil(2);
      const last = position();
      m.services.input.lightSensor!.aim(null); m.runUntil(2);
      point(383 - delay, 80); m.runUntil(2);
      expect(position()).toBe(last);
      point(382 - delay, 80); m.runUntil(2);
      expect(position()).not.toBe(last);
    });

    it('is aimed by the part of the frame that is shown', () => {
      const aim = (x: number, y: number) => { m.services.input.lightSensor!.aim({ x, y }); return m.pen.at; };
      m.setBorderSize(2);
      expect(aim(0, 0)).toEqual({ x: -44, y: -41 });
      m.setBorderSize(0);
      expect([aim(0, 0), aim(0.5, 0.5), aim(0.9999, 0.9999)])
        .toEqual([{ x: 0, y: 0 }, { x: 160, y: 100 }, { x: 319, y: 199 }]);
      m.setBorderSize(1);
      expect(aim(0, 0)).toEqual({ x: -22, y: -20 });
    });

    it('reads its button as 1 while pressed, and a click for six frames', () => {
      const [port, bit] = button;
      const pressed = () => (peek(port) & bit) !== 0;
      const { lightSensor } = m.services.input;
      poke(penControl === 0xA7C2 ? 0xA7C2 : 0xE7C1, penControl === 0xA7C2 ? 0x04 : 0x00);
      expect(pressed()).toBe(false);
      lightSensor!.trigger(true);
      expect(pressed()).toBe(true);
      m.runUntil(20);
      expect(pressed()).toBe(true);
      lightSensor!.trigger(false);
      expect(pressed()).toBe(false);
      lightSensor!.trigger(true); lightSensor!.trigger(false);
      m.runUntil(5);
      expect(pressed()).toBe(true);
      m.runUntil(1);
      expect(pressed()).toBe(false);
    });

    it('lets go of the screen and the button when it is unplugged', () => {
      const plug = (id: string) => m.applySettings(viewOf({ 'light-sensor': id }));
      plug('thomson-pen');
      point(100, 100);
      m.services.input.lightSensor!.trigger(true);
      plug('thomson-pen');
      expect([m.pen.at, m.pen.pressed]).toEqual([{ x: 100, y: 100 }, true]);
      plug('none');
      expect([m.pen.at, m.pen.pressed]).toEqual([null, false]);
    });
  });
});

describe('gate array: the light pen beyond the picture', () => {
  // The rules both ROMs undo: past the right edge the count goes on into the next
  // line, and cells 46, 47, 62 and 63 are 64 ahead.
  it.each([
    [320, 10, 11 * 320], [367, 10, 11 * 320 + 47], [368, 10, 11 * 320 + 48 + 64],
    [-1, 10, 10 * 320 - 1 + 64], [-16, 10, 10 * 320 - 16 + 64], [-17, 10, 10 * 320 - 17], [0, 200, 64000],
  ])('latches (%i, %i) as %i', (x, row, want) => {
    const m = new Mo5Machine();
    m.gate.latchPen(x, row);
    expect(m.gate.read(0, 0) << 8 | m.gate.read(1, 0)).toBe(want);
    m.destroy();
  });
});

describe('MO5 register A7CB', () => {
  let m: Mo5Machine;
  const poke = (a: number, v: number) => m.memory.writeByte(a, v);
  const peek = (a: number) => m.memory.readByte(a);
  const fit = () => m.applySettings(viewOf({ [RAM]: true }));
  const banks = (n: number) => Uint8Array.from({ length: n * 0x4000 }, (_, i) => 0xC0 | (i >> 14));
  beforeEach(() => { m = new Mo5Machine(); m.loadROM(new Uint8Array(0x4000).fill(0x12)); });
  afterEach(() => m.destroy());

  it('puts four separate banks at B000-EFFF, over BASIC but not over the monitor', () => {
    fit();
    for (let b = 0; b < 4; b++) { poke(0xA7CB, 0x0C | b); poke(0xB000, 0x10 | b); poke(0xEFFF, 0x20 | b); poke(0xF000, 0x99); }
    for (let b = 0; b < 4; b++) {
      poke(0xA7CB, 0x04 | b);
      expect([peek(0xAFFF), peek(0xB000), peek(0xEFFF), peek(0xF000)]).toEqual([0xFF, 0x10 | b, 0x20 | b, 0x12]);
    }
    poke(0xA7CB, 0);
    expect([peek(0xB000), peek(0xEFFF)]).toEqual([0xFF, 0x12]);
  });

  it('takes writes only with bit 3', () => {
    fit();
    poke(0xA7CB, 0x0C); poke(0xC000, 0x11);
    poke(0xA7CB, 0x04); poke(0xC000, 0x22);
    expect(peek(0xC000)).toBe(0x11);
    poke(0xA7CB, 0x08); poke(0xC000, 0x33);
    poke(0xA7CB, 0x04);
    expect(peek(0xC000)).toBe(0x11);
  });

  it('does nothing without the extension, or a 64K cartridge', () => {
    poke(0xA7CB, 0x0C); poke(0xC000, 0x11);
    expect(peek(0xC000)).toBe(0x12);
  });

  it('is left alone by the reset line and cleared by the power switch', () => {
    fit();
    poke(0xA7CB, 0x0D); poke(0xB123, 0x42);
    m.reset();
    expect(peek(0xB123)).toBe(0x42);
    m.insertCartridge(banks(1), 'one');
    expect(peek(0xB123)).toBe(0xC0);
    poke(0xA7CB, 0x05);
    expect(peek(0xB123)).toBe(0);
  });

  it('picks the bank of a 64K cartridge, which then ignores its own switch', () => {
    fit();
    m.insertCartridge(banks(4), 'four');
    peek(0xBFFE);
    expect(peek(0xB000)).toBe(0xC2);
    const seen = [0x0C, 0x05, 0x0E, 0x07].map((v) => { poke(0xA7CB, v); return peek(0xB000); });
    expect(seen).toEqual([0xC0, 0xC1, 0xC2, 0xC3]);
    peek(0xBFFD); poke(0xB000, 0x55);
    expect(peek(0xB000)).toBe(0xC3);
    // Off again, the cartridge is back where its own switch left it.
    poke(0xA7CB, 0);
    expect(peek(0xB000)).toBe(0xC2);
  });

  it('shows the RAM over a smaller cartridge', () => {
    fit();
    m.insertCartridge(banks(2), 'two');
    poke(0xA7CB, 0x0C); poke(0xB000, 0x66);
    expect(peek(0xB000)).toBe(0x66);
    poke(0xA7CB, 0);
    expect(peek(0xB000)).toBe(0xC0);
  });

  it('survives a snapshot', async () => {
    fit();
    poke(0xA7CB, 0x0E); poke(0xD000, 0x77);
    const saved = await m.services.snapshots.save('.thomsonstate');
    const copy = new Mo5Machine();
    copy.loadROM(m.memory.rom);
    expect((await copy.services.snapshots.apply(saved, 'a.thomsonstate')).ok).toBe(true);
    copy.stop();
    expect(copy.memory.peekByte(0xD000)).toBe(0x77);
    copy.destroy();
  });
});

describe('TO7/70 RAM banks', () => {
  let m: To770Machine;
  /** The manual's bank routine writes these directions over a latch of 0 to 7. */
  const select = (direction: number) => {
    m.memory.writeByte(0xE7CB, 0); m.memory.writeByte(0xE7C9, direction); m.memory.writeByte(0xE7CB, 0x04);
    m.memory.writeByte(0xE7C9, 0);
  };
  /** Directions that pull the select lines the codes 18, 98, 58 and D8 have low. */
  const EXTENSION = [0x18, 0x98, 0x58, 0xD8].map((code) => ~code & 0xF8 | 7);
  beforeEach(() => { m = new To770Machine(); m.loadROM(new Uint8Array(0x1800).fill(0x12)); });
  afterEach(() => m.destroy());

  it('has nothing in the extension\'s four without it', () => {
    for (const code of EXTENSION) { select(code); expect([m.memory.bank, m.memory.peekByte(0xA000)], code.toString(16)).toEqual([-1, 0xFF]); }
  });

  it('numbers the extension\'s 2 to 5 by codes 18, 98, 58 and D8', () => {
    m.applySettings(viewOf({ [RAM]: true }));
    EXTENSION.forEach((code, i) => { select(code); m.memory.writeByte(0xA000, 0x40 + i); m.memory.writeByte(0xDFFF, 0x50 + i); });
    EXTENSION.forEach((code, i) => {
      select(code);
      expect([m.memory.bank, m.memory.readByte(0xA000), m.memory.readByte(0xDFFF)]).toEqual([2 + i, 0x40 + i, 0x50 + i]);
    });
    select(0x0F);
    expect([m.memory.bank, m.memory.readByte(0xA000)]).toEqual([0, 0]);
  });
});
