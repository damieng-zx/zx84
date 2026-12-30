/** Small 2600 programs for the tests, written here byte by byte. */

import { Atari2600Machine } from '@/machines/atari2600/atari2600-machine.ts';
import { CYCLES_PER_LINE, PICTURE_WIDTH, TV_TIMING } from '@/machines/atari2600/constants.ts';
import { TIA_NTSC_COLORS } from '@/machines/atari2600/palette.ts';

export const VSYNC = 0x00, VBLANK = 0x01, WSYNC = 0x02, RSYNC = 0x03;
export const COLUP0 = 0x06, COLUP1 = 0x07, COLUPF = 0x08, COLUBK = 0x09, CTRLPF = 0x0A;
export const PF0 = 0x0D, PF1 = 0x0E, PF2 = 0x0F;

export const ORG = 0xF000;

/** LDA #value: 2 cycles. */
export const lda = (value: number): number[] => [0xA9, value];
/** STA in the zero page: 3 cycles, the store on the last. */
export const sta = (reg: number): number[] => [0x85, reg];
export const jmp = (addr: number): number[] => [0x4C, addr & 0xFF, addr >> 8];

/** Instructions that take `cycles` cycles and touch no hardware (0, or 2 up). */
export function wait(cycles: number): number[] {
  if (cycles === 1 || cycles < 0) throw new Error(`cannot wait ${cycles} cycles`);
  const out: number[] = [];
  if (cycles % 2 === 1) { out.push(0x24, 0x80); cycles -= 3; }   // BIT $80
  for (; cycles > 0; cycles -= 2) out.push(0xEA);                 // NOP
  return out;
}

/** WSYNC `lines` times (1 to 510), so that many lines end. */
export function lines(count: number): number[] {
  const loop = (n: number): number[] => (n > 0 ? [0xA2, n, ...sta(WSYNC), 0xCA, 0xD0, 0xFB] : []);
  const first = Math.min(count, 255);
  return [...loop(first), ...loop(count - first)];
}

/** One frame of `total` lines: the sync on for three, then nothing. */
export function frame(total: number): number[] {
  return [...sta(WSYNC), ...lda(2), ...sta(VSYNC), ...lines(3), ...lda(0), ...sta(VSYNC), ...lines(total - 4)];
}

/** A console with this program in a 4K cartridge, just switched on. */
export function boot(program: readonly number[]): Atari2600Machine {
  const rom = new Uint8Array(0x1000);
  rom.set(program);
  rom[0xFFC] = ORG & 0xFF;
  rom[0xFFD] = ORG >> 8;
  const m = new Atari2600Machine('atari2600', null);
  m.memory.cart.insert(rom, 'test', 'plain');
  m.reset();
  return m;
}

/** `body` once a line, for ever. It starts on cycle 3 of the line and must end
 *  by cycle 73. */
export function everyLine(setup: readonly number[], body: readonly number[]): number[] {
  const start = ORG + setup.length;
  return [...setup, ...body, ...sta(WSYNC), ...jmp(start)];
}

/** The colours along frame line `line`, as the numbers in the colour registers. */
export function row(m: Atari2600Machine, line: number): number[] {
  const at = (line - TV_TIMING.ntsc.firstLine) * PICTURE_WIDTH;
  return Array.from(m.tia.picture.subarray(at, at + PICTURE_WIDTH), c => TIA_NTSC_COLORS.indexOf(c) * 2);
}

/** The first pixel of `line` in `color`, or -1. */
export const firstPixel = (m: Atari2600Machine, line: number, color: number): number => row(m, line).indexOf(color);

export { CYCLES_PER_LINE };
