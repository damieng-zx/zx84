/** Working out a cartridge's board and TV standard, with programs made for each. */

import { describe, expect, it } from 'vitest';
import { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';
import type { BoardId } from '@/machines/atari2600/boards.ts';
import { chooseBoard, chosenBoard } from '@/machines/atari2600/detect.ts';
import { COLUBK, jmp, lda, lines, ORG, sta, VSYNC, WSYNC } from './program.ts';

const K = 1024;
const JAM = 0x02;

/** Frames of `total` lines with two colours in them, for ever, at `at`. */
function picture(at: number, total = 262): number[] {
  return [
    ...sta(WSYNC), ...lda(2), ...sta(VSYNC), ...lines(3), ...lda(0), ...sta(VSYNC), ...lines(100),
    ...lda(0x46), ...sta(COLUBK), ...lines(50), ...lda(0), ...sta(COLUBK), ...lines(total - 154), ...jmp(at),
  ];
}

/** An image of jams, with `parts` in it and a reset vector to $F000 or `start`
 *  in each of its 4K banks. */
function image(size: number, parts: readonly (readonly [number, readonly number[]])[], start = ORG): Uint8Array {
  const rom = new Uint8Array(size).fill(JAM);
  for (let end = Math.min(size, 4 * K); end <= size; end += 4 * K) rom.set([start & 0xFF, start >> 8], end - 4);
  for (const [at, bytes] of parts) rom.set(bytes, at);
  return rom;
}

const absolute = (op: number, addr: number): number[] => [op, addr & 0xFF, addr >> 8];
const LDA = 0xAD, STA = 0x8D, CMP_IMM = 0xC9, BEQ = 0xF0;

function fit(rom: Uint8Array): Atari2600Machine {
  const m = new Atari2600Machine('atari2600');
  m.fitCartridge(rom, 'test');
  m.stop();
  return m;
}

/** An F8 program: whichever bank it comes up in, the picture is in bank 0. */
const f8 = (): Uint8Array => image(8 * K, [
  [0, [...absolute(LDA, 0xFFF8), ...picture(ORG + 3)]], [4 * K, absolute(LDA, 0xFFF8)],
]);

describe('boards', () => {
  const RAM_CHECK = (write: number, read: number, next: number[]): number[] =>
    [...lda(0x5A), ...absolute(STA, write), ...lda(0), ...absolute(LDA, read), CMP_IMM, 0x5A, BEQ, 1, JAM, ...next];

  it.each<[BoardId, string, Uint8Array]>([
    ['plain', '4K', image(4 * K, [[0, picture(ORG)]])],
    ['plain', '2K', image(2 * K, [[0, picture(ORG)]])],
    ['f8', '8K that names F8 addresses', f8()],
    ['f8sc', '8K that keeps data in the first 128 bytes',
      image(8 * K, [[0x1100, RAM_CHECK(0xF000, 0xF080, picture(0xF10F))]], 0xF100)],
    ['cv', '2K that keeps data at $1000', image(2 * K, [[0, RAM_CHECK(0xF400, 0xF000, picture(0xF80F))]], 0xF800)],
    // The last 2K stays put, and looks for a byte in the bank it brings in. (All its
    // stores to the TIA switch the other 2K, so the picture has to be made here.)
    ['3f', '8K that stores to $3F', image(8 * K, [
      [6 * K, [...lda(1), ...sta(0x3F), ...absolute(LDA, ORG), CMP_IMM, 0x5A, BEQ, 1, JAM, ...picture(0xF80C)]],
      [2 * K, [0x5A]],
    ], 0xF800)],
    // The last 1K stays put, and it picks a bank for the first quarter.
    ['e0', '8K that names E0 addresses', image(8 * K, [
      [7 * K, [...absolute(LDA, 0xFFE2), ...absolute(LDA, 0xFFE9), ...jmp(ORG)]], [2 * K, picture(ORG)],
    ], 0xFC00)],
  ])('%s: %s', (board, _what, rom) => {
    const m = fit(rom);
    expect(m.memory.cart.board).toBe(board);
    for (let i = 0; i < 5; i++) m.tick();
    expect([m.cpu.jammed, m.linesPerFrame]).toEqual([false, 262]);
  });

  it('starts from the first bank a program that cannot start from the last', () => {
    const m = fit(image(8 * K, [[0, picture(ORG)]]));
    expect([m.memory.cart.board, m.memory.cart.startBank]).toEqual(['f8', 0]);
  });

  it('refuses a size no board has', () => {
    const slot = new Atari2600Machine('atari2600').services.roms.cartridge!;
    expect(() => slot.insert(new Uint8Array(3 * K), 'odd')).toThrow('3072');
  });
});

describe('TV standard', () => {
  it.each([[262, 'ntsc'], [312, 'pal']])('takes a %i-line program to be %s', (total, standard) => {
    expect(fit(image(4 * K, [[0, picture(ORG, total)]])).timing.standard).toBe(standard);
  });

  it('is what the user says, if they say, and the program again on auto', () => {
    const m = fit(image(4 * K, [[0, picture(ORG, 312)]]));
    m.applySettings(settings({ 'atari2600-tv': 'ntsc' }));
    expect([m.timing.standard, Math.round(m.refreshHz)]).toEqual(['ntsc', 60]);
    m.applySettings(settings({}));
    expect([m.timing.standard, Math.round(m.refreshHz)]).toEqual(['pal', 50]);
    expect(m.pixels.length).toBe(m.frameWidth * m.frameHeight * 4);
  });
});

function settings(values: Record<string, unknown>) {
  return { get: <T>(key: string, fallback: T): T => (key in values ? values[key] as T : fallback) };
}

describe('a board chosen by hand', () => {
  it('is used for that image, and given up when the choice is', () => {
    const m = fit(f8());
    const { checksum } = m.cartridgeInfo!;
    m.applySettings(settings({ 'atari2600-boards': chooseBoard('', checksum, 'ua') }));
    m.stop();
    expect(m.cartridgeInfo).toMatchObject({ detected: 'f8', board: 'ua' });
    m.applySettings(settings({}));
    m.stop();
    expect(m.cartridgeInfo!.board).toBe('f8');
  });

  it('is passed over when the image could not be on that board', () => {
    const m = fit(f8());
    m.applySettings(settings({ 'atari2600-boards': `${m.cartridgeInfo!.checksum}:f4` }));
    expect(m.cartridgeInfo!.board).toBe('f8');
  });

  it('does not switch the console off for any other setting', () => {
    const m = fit(f8());
    for (let i = 0; i < 5; i++) m.tick();
    const { tStates } = m.cpu;
    m.applySettings(settings({ 'atari2600-left-a': true }));
    expect(m.cpu.tStates).toBe(tStates);
  });

  it('keeps one choice an image, and drops the oldest of too many', () => {
    let choices = chooseBoard(chooseBoard('', 'aaaaaaaa', 'f8'), 'bbbbbbbb', 'e0');
    choices = chooseBoard(choices, 'aaaaaaaa', 'fe');
    expect([chosenBoard(choices, 'aaaaaaaa'), chosenBoard(choices, 'bbbbbbbb'), chosenBoard(choices, 'cccccccc')])
      .toEqual(['fe', 'e0', null]);
    expect(chosenBoard(chooseBoard(choices, 'aaaaaaaa', null), 'aaaaaaaa')).toBeNull();
    for (let i = 0; i < 64; i++) choices = chooseBoard(choices, `x${i}`, 'f8');
    expect([chosenBoard(choices, 'aaaaaaaa'), chosenBoard(choices, 'x0')]).toEqual([null, 'f8']);
  });
});
