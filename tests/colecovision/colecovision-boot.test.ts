/**
 * The real Colecovision BIOSes, run headless with a cartridge written here.
 *
 * They are not redistributable. The suite runs when `ntsc-bios.rom` and
 * `pal-bios.rom` are in mcp/.cache/colecovision (or in the `colecovision`
 * folder of ZX84_ROM_DIR), where the MCP server caches them, and is skipped
 * otherwise. Expectations: the BIOS's own screens; the length of its title
 * pause, published as 12.7 seconds on NTSC consoles and 3.3 on PAL ones, which
 * holds only with one wait in every opcode fetch; and the values its POLLER
 * routine is documented to return (0-9, 0x0A for `*`, 0x0B for `#`; stick
 * up 1, right 2, down 4, left 8; left fire 0x40).
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ColecovisionMachine } from '@/machines/colecovision/colecovision-machine.ts';
import type { KeypadKey } from '@/machines/colecovision/colecovision-input.ts';

const DIR = resolve(process.env.ZX84_ROM_DIR ?? resolve(__dirname, '../../mcp/.cache'), 'colecovision');
const MODELS = [
  { model: 'colecovision', rom: 'ntsc-bios.rom', pause: 12.7 },
  { model: 'colecovision-pal', rom: 'pal-bios.rom', pause: 3.3 },
] as const;
const haveRoms = MODELS.every(m => existsSync(resolve(DIR, m.rom)));

/** Where the cartridge asks the BIOS to keep its reading of the controllers. */
const MAP = 0x7200;

/** Shows the title, then the BIOS's skill menu, then polls the controllers. */
function cartridge(): Uint8Array {
  const cart = new Uint8Array(0x2000).fill(0xFF);
  cart.set([0xAA, 0x55, 0, 0, 0, 0, 0, 0, MAP & 0xFF, MAP >> 8, 0x40, 0x80]);
  cart.fill(0xC9, 0x0C, 0x21);              // RST and INT vectors: RET
  cart.set([0xED, 0x45], 0x21);             // NMI: RETN
  cart.set([...'NAME/MAKER/1982'].map(c => c.charCodeAt(0)), 0x24);
  cart.set([
    0xCD, 0x7C, 0x1F,                       // CALL GAME_OPT
    0x3E, 0x9F, 0x32, 0x00, 0x72, 0x32, 0x01, 0x72, // enable both controllers
    0xCD, 0xEB, 0x1F, 0x18, 0xFB,           // loop: CALL POLLER
  ], 0x40);
  return cart;
}

describe.skipIf(!haveRoms)('Colecovision with its real BIOS', () => {
  for (const { model, rom, pause } of MODELS) {
    const make = (): ColecovisionMachine => {
      const m = new ColecovisionMachine(model);
      m.loadROM(new Uint8Array(readFileSync(resolve(DIR, rom))));
      return m;
    };

    // The interrupt vector at 0x801E leads to a handler that calls the BIOS's
    // UPDATE_SPINNER (0x1F88), which keeps the two counts at 0x73EB and 0x73EC.
    it(`${model}: the BIOS counts every step of the roller`, () => {
      const cart = new Uint8Array(0x2000).fill(0xC9);
      cart.set([0x55, 0xAA, 0, 0, 0, 0, 0, 0, MAP & 0xFF, MAP >> 8, 0x40, 0x80]);
      cart.set([0xC3, 0x60, 0x80, 0xED, 0x45], 0x1E);          // INT: JP 8060; NMI: RETN
      cart.set([
        0xCD, 0x85, 0x1F,                                      // CALL MODE_1
        0xAF, 0x32, 0xEB, 0x73, 0x32, 0xEC, 0x73,              // both counts to zero
        0xED, 0x56, 0xFB, 0xCD, 0xEB, 0x1F, 0x18, 0xFB,        // IM 1; EI; CALL POLLER for ever
      ], 0x40);
      cart.set([0xF5, 0xE5, 0xCD, 0x88, 0x1F, 0xE1, 0xF1, 0xFB, 0xED, 0x4D], 0x60);
      const m = make();
      m.insertCartridge(cart);
      m.controllers.setKind('roller');
      m.reset();
      m.runUntil(30);
      m.controllers.turn(-7, 12);
      m.runUntil(5);
      expect([m.memory.readByte(0x73EB), m.memory.readByte(0x73EC)]).toEqual([7, 12]);
      m.controllers.turn(10, 0);
      m.runUntil(5);
      expect(m.memory.readByte(0x73EB)).toBe(0xFD);            // 7 - 10
    });

    it(`${model}: asks for a cartridge when there is none`, () => {
      const m = make();
      m.reset();
      m.runUntil(60);
      const text = m.ocrScreenForMcp();
      expect(text).toContain('TURN GAME OFF');
      expect(text).toContain('BEFORE INSERTING CARTRIDGE');
    });

    it(`${model}: holds the title for ${pause} seconds, then takes the controllers`, () => {
      const m = make();
      m.insertCartridge(cartridge(), 'test.col');
      m.reset();

      // The pause is the longest time the picture stands still.
      let still = 0, longest = 0, prev = '', frames = 0;
      while (!m.ocrScreenForMcp().includes('TO SELECT GAME OPTION')) {
        expect(++frames).toBeLessThan(1200);
        m.runUntil(1);
        const now = Buffer.from(m.vdp.vram).toString('latin1') + Buffer.from(m.vdp.regs).toString('latin1');
        still = now === prev ? still + 1 : 0;
        longest = Math.max(longest, still);
        prev = now;
      }
      expect(Math.abs(longest / m.timing.frameHz - pause)).toBeLessThan(0.15);

      m.runUntil(20);
      const keys: Record<KeypadKey, number> = {
        '0': 0, '1': 1, '2': 2, '3': 3, '4': 4, '5': 5, '6': 6, '7': 7, '8': 8, '9': 9, '*': 0x0A, '#': 0x0B,
      };
      for (const player of [0, 1]) {
        for (const [key, value] of Object.entries(keys) as [KeypadKey, number][]) {
          m.controllers.setKeypad(key, true, player);
          m.runUntil(4);
          expect(m.memory.readByte(MAP + 2 + player * 5 + 4), `controller ${player + 1} key ${key}`).toBe(value);
          m.controllers.setKeypad(key, false, player);
          m.runUntil(4);
        }
      }
      for (const [dir, value] of [['up', 1], ['right', 2], ['down', 4], ['left', 8]] as const) {
        m.controllers.setJoystick(dir, true, 0);
        m.runUntil(4);
        expect(m.memory.readByte(MAP + 3), dir).toBe(value);
        m.controllers.setJoystick(dir, false, 0);
        m.runUntil(4);
      }
      m.controllers.setJoystick('fire', true, 0);
      m.runUntil(4);
      expect(m.memory.readByte(MAP + 2)).toBe(0x40);
    });
  }
});
