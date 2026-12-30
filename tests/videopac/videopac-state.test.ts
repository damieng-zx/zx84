/**
 * The Videopac's snapshot (`.o2state`): a restore is exact in the middle of a
 * program that uses every part of the machine, on each console, and a file that is
 * damaged or for the other console is refused.
 *
 * The program is 8048 code of our own in place of the BIOS.
 */

import { describe, expect, it } from 'vitest';
import { Mcs48Expander } from '@/cores/mcs48.ts';
import { decodeNativeState } from '@/machines/shared/native-state.ts';
import type { VideopacModel } from '@/machines/videopac/models.ts';
import { VIDEOPAC_STATE_SPEC } from '@/machines/videopac/snapshots/videopac-state.ts';
import { VideopacMachine } from '@/machines/videopac/videopac-machine.ts';
import { crc32 } from '@/utils/crc32.ts';

const EXT = '.o2state';

/** Counts scan lines, moves a sprite and a character, plays a tune, reads the
 *  cartridge from a changing bank and keeps a total in both RAMs. */
const PROGRAM = [
  0x04, 0x10,             // 00 JMP $010
  0x00, 0xD5,             // 03 SEL RB1        (vertical blank)
  0xAE,                   // 04 MOV R6,A
  0x23, 0xB7, 0x39,       // 05 MOV A,#$B7; OUTL P1,A
  0xB8, 0xA1, 0x80,       // 08 MOV R0,#$A1; MOVX A,@R0
  0x24, 0x00,             // 0B JMP $100
];
const START = [
  0x23, 0xB7, 0x39,       // 10 video chip on
  0x55, 0x05,             // 13 STRT T; EN I
  0xB8, 0xA0, 0x23, 0x28, 0x90, // 15 $A0 = grid and objects on
  0xB8, 0xA7, 0x23, 0x35, 0x90, // 1A sound pattern
  0xB8, 0xAA, 0x23, 0xBC, 0x90, // 1F noise, fast, on
  0x1B, 0x42, 0x6B, 0xAB, // 24 INC R3; MOV A,T; ADD A,R3; MOV R3,A
  0x04, 0x24,             // 28 JMP $024
];
/** At $100. */
const BLANK = [
  0xB8, 0xA0, 0x27, 0x90,             // objects off, which unlocks their registers
  0xB8, 0x00, 0x1F, 0xFF, 0x90,       // INC R7; sprite 0's Y = R7
  0xB8, 0x80, 0xFF, 0x90,             // and its shape
  0xB8, 0x10, 0xFF, 0x90,             // a character's Y
  0xB8, 0xA9, 0xFF, 0x90,             // the sound pattern
  0xB8, 0xA0, 0x23, 0x28, 0x90,       // objects on
  0x23, 0xAF, 0x39,                   // the RAM chip on
  0xB8, 0x20, 0xFF, 0x90,             // R7 into it
  0xFF, 0x53, 0x03, 0x43, 0xAC, 0x39, // P10, P11 = R7
  0xFE, 0x93,                         // MOV A,R6; RETR
];

function machine(model: VideopacModel = 'g7000'): VideopacMachine {
  const m = new VideopacMachine(model, null);
  const rom = new Uint8Array(0x400);
  rom.set(PROGRAM, 0);
  rom.set(START, 0x10);
  rom.set(BLANK, 0x100);
  m.loadROM(rom);
  m.memory.setCartridge(Uint8Array.from({ length: 0x2000 }, (_, i) => (i * 7) ^ (i >> 8)), 'game.bin');
  m.reset();
  m.setSpeedMultiplier(0);
  return m;
}

const print = (m: VideopacMachine): string =>
  `t=${m.cpu.tStates} state=${crc32(m.services.snapshots.saveSync())} picture=${crc32(m.pixels)}`;

function run(m: VideopacMachine, frames: number): string[] {
  return Array.from({ length: frames }, () => { m.tick(); return print(m); });
}

describe('Videopac snapshots', () => {
  it.each(['g7000', 'odyssey2', 'g7400'] as const)('%s carries on exactly from where it was', async (model) => {
    const m = machine(model);
    try {
      run(m, 9);
      // The program is running: its frame counter, and it in the RAM chip.
      expect(m.cpu.ram[31]).toBeGreaterThan(5); // R7 of bank 1
      expect(m.memory.external[0x20]).toBe(m.cpu.ram[31]);
      if (m.mix) {
        // The page on, the mixer set, and a cell still on its way to the memory.
        const now = m.cpu.tStates * m.timing.halfDotsPerCycle;
        m.mix.expander.transfer(Mcs48Expander.Write, 6, 0x0E);
        m.mix.page.write(true, false, 0xC9, now - 400);
        m.mix.page.write(true, true, 0xA0, now - 400);
        m.mix.page.write(false, false, 0x87, now);
        m.mix.page.write(false, true, 0x41, now);
        expect(m.mix.page.busy).toBe(true);
      }
      const file = await m.services.snapshots.save(EXT);
      const at = print(m);
      const original = run(m, 12);
      expect(new Set(original.map(line => line.split('picture=')[1])).size).toBeGreaterThan(6);

      // A machine that has been doing something else, with nothing in its slot.
      const fresh = new VideopacMachine(model, null);
      fresh.loadROM(new Uint8Array(0x400));
      fresh.reset();
      fresh.setSpeedMultiplier(0);
      try {
        // The BIOS is not in the file.
        fresh.memory.loadBios(m.memory.program);
        const r = await fresh.services.media.mount(file, `saved${EXT}`);
        expect(r).toMatchObject({ ok: true, target: 'snapshot' });
        fresh.stop();
        expect(print(fresh)).toBe(at);
        expect(fresh.services.roms.cartridge!.name).toBe('game.bin');
        expect(run(fresh, 12)).toEqual(original);
      } finally { fresh.destroy(); }
    } finally { m.destroy(); }
  });

  it('finishes the frame a breakpoint stopped in', async () => {
    const m = machine();
    try {
      run(m, 3);
      m.breakpoints.add(0x100);
      m.tick();
      const stoppedAt = m.cpu.tStates;
      const { info } = await decodeNativeState(VIDEOPAC_STATE_SPEC, await m.services.snapshots.save(EXT));
      expect(info).toMatchObject({ model: 'g7000', media: true });
      // Blanking starts 243 lines into the 313, so 70 lines were still to run.
      const lines = (m.cpu.tStates - stoppedAt) * 18 / 456;
      expect(lines).toBeGreaterThan(68);
      expect(lines).toBeLessThan(71);
    } finally { m.destroy(); }
  });

  it('refuses a damaged file and one for the other console, and carries on', async () => {
    const m = machine();
    try {
      run(m, 2);
      const before = print(m);
      const file = await m.services.snapshots.save(EXT);
      const altered = file.slice();
      altered[altered.length >> 1] ^= 0x10;
      const other = machine('odyssey2');
      const theirs = await other.services.snapshots.save(EXT);
      other.destroy();
      for (const data of [file.subarray(0, file.length - 5), altered, theirs, new Uint8Array(0)]) {
        const r = await m.services.snapshots.apply(data, `x${EXT}`);
        expect(r.ok).toBe(false);
        expect(print(m)).toBe(before);
      }
    } finally { m.destroy(); }
  });
});
