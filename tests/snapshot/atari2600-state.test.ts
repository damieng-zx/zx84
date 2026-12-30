/**
 * zx84's native Atari 2600 snapshot (`.a26state`): the container's checks, and
 * that a restore into a console with nothing in it is exact, with objects moving,
 * sound playing, the timer running and data in the cartridge's own RAM.
 */

import { describe, expect, it } from 'vitest';
import { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';
import type { BoardId } from '@/machines/atari2600/boards.ts';
import { expectExactFromFile, expectRefusedUntouched, fingerprint } from './native-state-helpers.ts';
import { jmp, lda, lines, sta, VSYNC, WSYNC } from '../atari2600/program.ts';

const EXT = '.a26state';
const INC = 0xE6, LDA_ZP = 0xA5, STA_ABS = 0x8D, LDA_ABS = 0xAD;
const inc = (at: number): number[] => [INC, at];
/** Copy page zero to a register. */
const show = (from: number, reg: number): number[] => [LDA_ZP, from, ...sta(reg)];

/** Each frame moves every object by its own amount, changes the shapes, sizes,
 *  colours and notes from a counter, and keeps that in the cartridge's RAM. */
const PROGRAM = [
  ...sta(WSYNC), ...lda(2), ...sta(VSYNC), ...lines(3), ...lda(0), ...sta(VSYNC),
  ...lda(0x9C), STA_ABS, 0x96, 0x02,                              // TIM64T
  ...inc(0x80), ...show(0x80, 0x1B), ...show(0x80, 0x1C),          // GRP0, GRP1
  ...show(0x80, 0x06), ...show(0x80, 0x07), ...show(0x80, 0x09), ...show(0x80, 0x0E),
  ...show(0x80, 0x04), ...show(0x80, 0x05), ...show(0x80, 0x25),   // NUSIZ0, NUSIZ1, VDELP0
  ...lda(2), ...sta(0x1D), ...sta(0x1E), ...sta(0x1F),            // the missiles and ball on
  ...lda(0x10), ...sta(0x20), ...lda(0xF0), ...sta(0x21), ...lda(0x30), ...sta(0x24),
  ...sta(WSYNC), ...sta(0x2A),                                    // HMOVE
  ...show(0x80, 0x15), ...show(0x80, 0x17), ...lda(9), ...sta(0x19),
  LDA_ZP, 0x80, STA_ABS, 0x05, 0xF0, LDA_ABS, 0x85, 0xF0, ...sta(0x81),
  ...lines(100), LDA_ABS, 0x84, 0x02, ...sta(0x82),               // INTIM
  ...lines(150), ...jmp(0xF100),
];

function playing(frames = 20): Atari2600Machine {
  const m = new Atari2600Machine('atari2600');
  const rom = new Uint8Array(0x2000).fill(0x02);
  rom.set(PROGRAM, 0x1100);
  rom.set([0x00, 0xF1], 0x1FFC);
  m.fitCartridge(rom, 'Mover');
  m.stop();
  for (let i = 0; i < frames; i++) m.tick();
  return m;
}

describe('Atari 2600 snapshot', () => {
  it('is exact in a console with an empty slot', async () => {
    const m = playing();
    expect(m.riot.ram[1], 'the cartridge RAM is in use').toBe(m.riot.ram[0]);
    await expectExactFromFile(m, new Atari2600Machine('atari2600'), EXT, 40);
  });

  it('brings its cartridge, on the board it was on', async () => {
    const m = playing();
    const file = await m.services.snapshots!.save(EXT);
    const other = new Atari2600Machine('atari2600');
    const result = await other.services.media.mount(file, `mover${EXT}`);
    expect(result).toMatchObject({ ok: true, target: 'snapshot', mediaChanged: true });
    expect(other.memory.cart.name).toBe('Mover');
    expect(other.cartridgeInfo).toEqual(m.cartridgeInfo);
    expect(other.cartridgeInfo!.board).toBe('f8sc' satisfies BoardId);
    other.reset();
    m.reset();
    expect(fingerprint(other), 'and switches on with it').toBe(fingerprint(m));
  });

  it('carries on from the middle of a frame', async () => {
    const m = playing();
    m.beamTarget = { frame: m.frameNumber, t: 120 * 76 };
    m.tick();
    expect(m.tia.line, 'stopped part way').toBeLessThan(200);
    const file = await m.services.snapshots!.save(EXT);
    const other = new Atari2600Machine('atari2600');
    await other.services.snapshots!.apply(file, `a${EXT}`);
    m.tick(); other.tick();
    expect(fingerprint(other)).toBe(fingerprint(m));
  });

  it('empties the slot, if it was empty', async () => {
    const file = await new Atari2600Machine('atari2600').services.snapshots!.save(EXT);
    const m = playing();
    expect((await m.services.snapshots!.apply(file, `a${EXT}`)).ok).toBe(true);
    expect([m.memory.cart.fitted, m.cartridgeInfo]).toEqual([false, null]);
  });

  it('refuses a damaged file and leaves the console alone', async () => {
    const m = playing();
    await expectRefusedUntouched(m, await m.services.snapshots!.save(EXT), EXT);
  });
});
